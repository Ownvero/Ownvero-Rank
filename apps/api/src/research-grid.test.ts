import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { auditLogs, createTestDatabase, createUser, DEMO_TENANT_ID, eq, keywords, rankSnapshots,
  seedDemoWorkspace, upsertMembership, type DatabaseHandle } from '@ownvero-rank/db';
import { importKeywordsFromCsv, parseCsvRows } from '@ownvero-rank/search-infra';
import { buildApiServer } from './app.js';

describe('Research workbench', () => {
  let handle: DatabaseHandle;
  let app: FastifyInstance;
  let viewer: string;
  let owner: string;
  let other: string;
  const projectId = 'proj_demo_drainage';
  const prefix = '/api/projects/' + projectId + '/research/';
  const headers = (cookie = owner, tenant = DEMO_TENANT_ID) =>
    ({ cookie, 'x-ownvero-rank-tenant': tenant, 'x-requested-with': 'ownvero-rank' });
  const grid = (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: prefix + 'grid', headers: headers(), payload });
  const move = (ids: string[], cookie = owner) => app.inject({
    method: 'PATCH', url: prefix + 'cluster', headers: headers(cookie), payload: { ids, cluster: 'Updated' },
  });

  beforeAll(async () => {
    handle = await createTestDatabase();
    const { db } = handle;
    await seedDemoWorkspace(db);
    app = await buildApiServer({ db, masterKey: crypto.randomBytes(32).toString('hex'),
      onBootstrap: (userId) => upsertMembership(db, DEMO_TENANT_ID, userId, 'owner'),
      fetchImpl: async (input) => Response.json({ status_code: 20000, cost: 0.01, tasks: [{ result: [{
        total_count: 42, metrics: { organic: { etv: 105.2 } },
        items: String(input).includes('/ranked_keywords/') ? ['a', 'b'].map(term => ({
          keyword_data: { keyword: term }, ranked_serp_element: { serp_item: { url: 'https://example.org/services/' } },
        })) : [],
      }] }] }),
    });
    const password = crypto.randomBytes(18).toString('hex');
    const boot = await app.inject({ method: 'POST', url: '/api/auth/bootstrap', payload: {
      name: 'Owner', email: 'owner@grid.test', password, workspaceName: 'Empty workspace',
    } });
    owner = String(boot.headers['set-cookie']).split(';')[0]!;
    other = boot.json().memberships.find((m: { tenantId: string }) => m.tenantId !== DEMO_TENANT_ID).tenantId;
    const user = await createUser(db, { email: 'viewer@grid.test', name: 'Viewer', password });
    await upsertMembership(db, DEMO_TENANT_ID, user.id, 'viewer');
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'viewer@grid.test', password } });
    viewer = String(login.headers['set-cookie']).split(';')[0]!;
    await db.insert(keywords).values(Array.from({ length: 502 }, (_, i) => ({
      id: 'research_' + i, tenantId: DEMO_TENANT_ID, projectId, cluster: 'Batch', intent: 'commercial',
      dataOrigin: 'imported', term: i === 0 ? '=SUM(1,2) "x"' : 'Term ' + i, monthlyVolume: i === 501 ? null : i,
      currentRank: i === 13 ? 14 : i === 5 ? 5 : null, previousRank: i === 13 ? 12 : null,
      targetUrl: i === 5 ? 'https://example.org/5%_offer' : null,
    })));
    await db.insert(rankSnapshots).values({
      id: 'rs_test', tenantId: DEMO_TENANT_ID, projectId, term: 'TERM 13', market: 'UK', rank: 14,
      topResults: [{ domain: 'citypipe.example', rank: 8 }, { domain: 'rapidflow.example', rank: 1 }],
    });
  });

  afterAll(async () => { await app.close(); await handle.close(); });

  it('pages and sorts in PostgreSQL with literal filters, clamped pages and nulls last', async () => {
    const first = await grid({ origin: 'imported', intent: 'commercial' });
    expect(first.statusCode).toBe(200);
    expect(first.json().total).toBe(502);
    expect(first.json().rows).toHaveLength(25);
    expect(first.json().rows[0].monthlyVolume).toBe(500);
    const last = (await grid({ q: 'batch', page: 300 })).json();
    expect(last.page).toBe(21);
    expect(last.rows[1].monthlyVolume).toBeNull();
    expect((await grid({ q: '%_', movement: 'quick' })).json().rows[0].id).toBe('research_5');
    expect((await grid({ origin: 'imported', movement: 'declining' })).json().total).toBe(1);
    expect((await grid({ origin: 'imported', movement: 'rising' })).json().total).toBe(0);
    for (const invalid of [{ sort: 'constructor' }, { q: 'x'.repeat(201) }, { ids: [] }, { page: -1 }]) {
      expect((await grid(invalid)).statusCode).toBe(400);
    }
  });

  it('exports all matching pages or selected IDs with safe CSV cells', async () => {
    const request = (payload: object) => app.inject({ method: 'POST', url: prefix + 'export', headers: headers(viewer), payload });
    const file = await request({ q: 'Batch', page: 2 });
    expect(file.headers['content-type']).toContain('text/csv');
    const records = parseCsvRows(file.body);
    expect(records).toHaveLength(502);
    expect(records[0]?.term).toBe(`'=SUM(1,2) "x"`);
    expect(parseCsvRows((await request({ ids: ['research_5','research_13'] })).body)).toHaveLength(2);
  });

  it('authorises each request, isolates projects and audits atomic bulk changes', async () => {
    for (const path of ['grid', 'grid/research_0', 'export']) {
      const req = path.includes('/') ? { method: 'GET' as const } : { method: 'POST' as const, payload: {} };
      expect((await app.inject({ ...req, url: prefix + path, headers: headers(owner, other) })).statusCode).toBe(404);
    }
    expect((await move(['research_1'], viewer)).statusCode).toBe(403);
    expect((await move(['research_1', 'absent'])).statusCode).toBe(404);
    expect((await grid({ ids: ['research_1'] })).json().rows[0].cluster).toBe('Batch');
    expect((await move(['kw_drain_1','kw_drain_2'])).json().updated).toBe(2);
    const history = await handle.db.select().from(auditLogs).where(eq(auditLogs.action, 'research.cluster'));
    expect(history[0]?.metadata?.before).toHaveLength(2);
  });

  it('keeps recent search snapshots separate and reconciles domain and gap response fields', async () => {
    const detail = await app.inject({ method: 'GET', url: prefix + 'grid/research_13', headers: headers(viewer) });
    expect(detail.json().snapshots[0].rank).toBe(14);
    const summary = await app.inject({ method: 'GET', url: prefix + 'summary', headers: headers() });
    expect(summary.json().contentGaps[0]).toMatchObject({ leadingCompetitor: 'rapidflow.example', competitorBestRank: 1, monthlyVolume: 13 });
    await app.inject({ method: 'POST', url: '/api/secrets', headers: headers(),
      payload: { provider: 'dataforseo', keyName: 'api_key', value: 'fictional:unit-test' } });
    const domain = await app.inject({ method: 'POST', url: prefix + 'domain', headers: headers(), payload: { domain: 'example.org' } });
    expect(domain.json().domainExplorer).toMatchObject({ organicKeywordsCount: 42, estimatedTrafficEtv: 105,
      topPages: [{ url: 'https://example.org/services/', organicKeywords: 2 }] });
  });

  it('preserves historical rank, explicit currency and unknown demand through CSV import and re-import', async () => {
    const csv = 'term,previous_rank,current_rank,cpc_gbp,impressions\nNew phrase,14,7,1.20,8100\nNEW PHRASE,15,8,2.20,5100';
    const request = () => app.inject({ method: 'POST', url: '/api/projects/' + projectId + '/import/csv',
      headers: headers(), payload: { kind: 'keywords', csv } });
    expect((await request()).json()).toMatchObject({ parsed: 1, imported: 1 });
    expect((await request()).json().imported).toBe(0);
    const result = (await grid({ q: 'new phrase', movement: 'rising' })).json();
    expect(result.rows[0]).toMatchObject({ previousRank: 14, currentRank: 7, cpcCurrency: 'GBP', cpcPence: 120,
      monthlyVolume: null, dataOrigin: 'imported' });
    expect((await grid({ q: 'new phrase', movement: 'quick' })).json().total).toBe(0);
  });

  it('keeps impressions distinct from demand and records CPC currency when explicitly stated', () => {
    const csv = 'Top queries,Impressions,Position,CPC (USD)\nTest,2000,6,2.5';
    expect(importKeywordsFromCsv(csv)[0]).toMatchObject({ monthlyVolume: null, currentRank: 6, cpcPence: 250, cpcCurrency: 'USD' });
  });
});
