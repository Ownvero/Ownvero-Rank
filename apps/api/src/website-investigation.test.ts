import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTestDatabase, crawlRuns, DEMO_TENANT_ID, eq, pageAudits, seedDemoWorkspace,
  upsertMembership, type DatabaseHandle,
} from '@ownvero-rank/db';
import { buildApiServer } from './app.js';
import { legacyCrawlDiff } from './website-investigation.js';

describe('Website investigation', () => {
  let handle: DatabaseHandle;
  let app: FastifyInstance;
  let cookie: string;
  let other: string;
  const projectId = 'proj_demo_drainage';
  const base = '/api/projects/' + projectId;
  const investigate = base + '/website/investigation';
  const seedUrl = 'https://www.example.org/';
  const scope = { tenantId: DEMO_TENANT_ID, projectId };
  const headers = (tenant = DEMO_TENANT_ID) => ({ cookie, 'x-ownvero-rank-tenant': tenant, 'x-requested-with': 'ownvero-rank' });
  const get = (url: string, tenant?: string) => app.inject({ method: 'GET', url, headers: headers(tenant) });
  const at = (seconds: number) => new Date(Date.UTC(2026, 5, 1, 0, 0, seconds));
  const defect = { code: 'TITLE_MISSING', severity: 'high', message: 'Title missing', category: 'metadata',
    recommendation: 'Add a title', evidence: 'No title' };
  beforeAll(async () => {
    handle = await createTestDatabase();
    const { db } = handle;
    await seedDemoWorkspace(db);
    app = await buildApiServer({
      db, masterKey: crypto.randomBytes(32).toString('hex'),
      onBootstrap: id => upsertMembership(db, DEMO_TENANT_ID, id, 'owner'),
    });
    const session = await app.inject({ method: 'POST', url: '/api/auth/bootstrap', payload: {
      name: 'Owner', email: 'site@investigation.test', password: crypto.randomBytes(18).toString('hex'), workspaceName: 'Agency',
    } });
    cookie = String(session.headers['set-cookie']).split(';')[0]!;
    other = session.json().memberships.find((m: { tenantId: string }) => m.tenantId !== DEMO_TENANT_ID).tenantId;
    const run = (id: string, second: number) => ({
      ...scope, id, seedUrl, maxPages: 10, status: 'completed', pagesCrawled: 1,
      dataOrigin: 'live_observed', startedAt: at(second), finishedAt: at(second + 1),
    });
    await db.insert(crawlRuns).values([
      run('current', 30), { ...run('wider', 29), maxPages: 11 },
      { ...run('different', 28), seedUrl: seedUrl + 'other' },
      { ...run('overlap', 26), finishedAt: at(35) },
      { ...run('demo', 24), dataOrigin: 'demo_seed' }, { ...run('partial', 22), status: 'running' },
      { ...run('before', 20), groupedIssues: [{ ...defect, affectedUrls: [seedUrl] }] }, run('earliest', 10),
    ]);
    const page = { ...scope, url: seedUrl, finalUrl: seedUrl, statusCode: 200,
      contentHash: 'fixture', responseTimeMs: 4, readinessScore: 80 };
    await db.insert(pageAudits).values([
      { ...page, id: 'p1', crawlRunId: 'current', fetchedAt: at(30) },
      { ...page, id: 'p2', crawlRunId: 'before', fetchedAt: at(20), defects: [defect] },
      { ...page, id: 'p3', crawlRunId: 'earliest', fetchedAt: at(10) },
      { ...page, id: 'p4', crawlRunId: 'current', projectId: 'proj_demo_crm' },
      { ...page, id: 'p5', crawlRunId: 'current', dataOrigin: 'imported' },
      { ...page, id: 'other', fetchedAt: at(31) },
    ]);
  });
  afterAll(async () => { await app.close(); await handle.close(); });

  it('selects only completed, non-overlapping and like-for-like history outside the overview sample', async () => {
    const res = await get(investigate);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.json()).toMatchObject({ current: { id: 'current' }, prior: { id: 'before' }, past: { id: 'earliest' } });
    expect(res.json().audits.map((a: { id: string }) => a.id)).toEqual(['p1', 'p2', 'p3']);
    expect(res.json().audits[0]).not.toHaveProperty('contentHash');
    expect((await get(investigate + '?baseline=earliest')).json()).toMatchObject({ prior: { id: 'earliest' }, past: null });
    for (const baseline of ['wider', 'different', 'overlap', 'partial', 'demo', 'current']) {
      expect((await get(investigate + '?baseline=' + baseline)).statusCode).toBe(409);
    }
  });

  it('requires membership, denies out-of-project records and returns an empty run list for new projects', async () => {
    expect((await app.inject({ method: 'GET', url: investigate })).statusCode).toBe(401);
    expect((await get(investigate, other)).statusCode).toBe(404);
    expect((await get(base + '/audits/p1/evidence', other)).statusCode).toBe(404);
    expect((await get(base + '/audits/p4/evidence')).statusCode).toBe(404);
    const empty = investigate.replace(projectId, 'proj_demo_crm');
    expect((await get(empty)).json()).toMatchObject({ history: [], current: null });
    expect((await get(empty + '?crawl=current')).statusCode).toBe(404);
    expect((await get(investigate + '?crawl=partial')).statusCode).toBe(404);
  });

  it('paginates on the union of requested URLs so missing pages and paired history stay together', async () => {
    for (const [id, second] of [['big-now', 12], ['big-before', 8], ['big-past', 4]] as const) {
      await handle.db.insert(crawlRuns).values({
        ...scope, id, seedUrl, maxPages: 1000, status: 'completed', pagesCrawled: 100,
        dataOrigin: 'live_observed', startedAt: at(second), finishedAt: at(second + 1),
      });
      await handle.db.insert(pageAudits).values(Array.from({ length: 100 }, (_, i) => {
        const url = seedUrl + String(i + (id === 'big-now' ? 1 : 0)).padStart(3, '0');
        return { ...scope, id: id + i, url, finalUrl: url, statusCode: 200, crawlRunId: id, fetchedAt: at(second),
          contentHash: 'fixture', responseTimeMs: 4, readinessScore: 80 };
      }));
    }
    const first = await get(investigate + '?crawl=big-now');
    expect(first.statusCode).toBe(200);
    expect(first.json().window).toMatchObject({ page: 1, hasNext: true, size: 50 });
    expect(first.json().audits).toHaveLength(149);
    const second = await get(investigate + '?crawl=big-now&page=2');
    expect(second.json().audits).toHaveLength(150);
    const last = await get(investigate + '?crawl=big-now&page=3');
    expect(last.json().window).toMatchObject({ page: 3, hasNext: false, size: 1 });
    expect(last.json().audits).toEqual([expect.objectContaining({ id: 'big-now99', url: seedUrl + '100' })]);
    expect((await get(investigate + '?crawl=big-now&page=-1')).statusCode).toBe(400);
    const matched = await get(investigate + '?crawl=big-now&url=095');
    expect(matched.json().audits).toHaveLength(3);
    expect((await get(investigate + '?crawl=big-now&url=%25')).json().audits).toHaveLength(0);
  });

  it('previews scoped URL changes without copying private URLs, replacing policy or publishing', async () => {
    const target = seedUrl + 'café&tea';
    const scopeUrl = new URL(target).href;
    const title = 'Editorial </script><script>sample';
    const basePage = { ...scope, url: target, finalUrl: target, statusCode: 200,
      contentHash: 'fixture', responseTimeMs: 4, readinessScore: 80, title, canonicalUrl: scopeUrl };
    await handle.db.insert(pageAudits).values([
      { ...basePage, id: 'preview-ok' },
      { ...basePage, id: 'preview-redirect', url: seedUrl + 'old', defects: [{ code: 'REDIRECT_CHAIN' }] },
      { ...basePage, id: 'preview-noindex', metaRobots: 'noindex, follow' },
      { ...basePage, id: 'preview-private', url: seedUrl + '?token=private' },
      { ...basePage, id: 'preview-external', finalUrl: 'https://different.example/' },
      { ...basePage, id: 'preview-wrong', canonicalUrl: seedUrl + 'different' },
      { ...basePage, id: 'preview-failed', statusCode: 404 },
      { ...basePage, id: 'preview-schema', structuredDataTypes: ['WebPage'] },
    ]);
    const previews = async (id: string) => (await get(base + '/audits/preview-' + id + '/evidence')).json().previews;
    const ok = await previews('ok');
    expect(ok.sitemap).toContain('<loc>https://www.example.org/caf%C3%A9&amp;tea</loc>');
    expect(ok.robots).toBe('Sitemap: https://www.example.org/sitemap.xml');
    expect(ok.schema).not.toContain('<');
    expect(JSON.parse(ok.schema)).toMatchObject({ '@type': 'WebPage', url: scopeUrl, name: title });
    expect(ok.redirect).toBeUndefined();
    expect((await previews('schema')).schema).toBeUndefined();
    expect(JSON.parse((await previews('redirect')).redirect)).toEqual({ from: seedUrl + 'old', to: scopeUrl, status: 301 });
    for (const id of ['private', 'noindex', 'wrong', 'external', 'failed']) expect(await previews(id)).toBeNull();
    expect((await get(base + '/audits/preview-ok/evidence', other)).statusCode).toBe(404);
  });

  it('compares pasted HTML only with previous independent snapshots of the same URL', async () => {
    const snapshot = async (html: string) => {
      const res = await app.inject({ method: 'POST', url: base + '/audits', headers: headers(), payload: { url: seedUrl, html } });
      expect(res.statusCode).toBe(201);
      return res.json().audit.id as string;
    };
    const first = await snapshot('<main>Survey guide</main>');
    const second = await snapshot('<title>Survey guide</title><main>Survey guide</main>');
    const detail = await get(base + '/audits/' + second + '/evidence');
    expect(detail.json()).toMatchObject({ audit: { dataOrigin: 'imported' }, prior: [{ id: first }] });
    expect((await get(base + '/audits/p1/evidence')).json().prior).toEqual([]);
  });

  it('withholds aggregate legacy deltas when prior page coverage is lost', async () => {
    const runs = await handle.db.select().from(crawlRuns).where(eq(crawlRuns.projectId, projectId));
    const current = runs.find(r => r.id === 'current')!;
    const previous = runs.find(r => r.id === 'before')!;
    const diff = (before = previous) => legacyCrawlDiff(handle.db, [current, before]);
    expect(await diff()).toMatchObject({ resolvedIssueCodes: [defect.code] });
    expect(await diff({ ...previous, maxPages: 11 })).toBeNull();
    expect(await diff({ ...previous, pagesCrawled: 2 })).toBeNull();
    expect(await diff({ ...previous, groupedIssues: [{ code: 'ORPHAN_PAGE' }] })).toBeNull();
    expect(await diff({ ...previous, id: 'missing-pages' })).toBeNull();
  });
});
