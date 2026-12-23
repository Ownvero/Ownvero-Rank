import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestDatabase, decryptSecret, encryptedSecrets, and, eq, sql, type DatabaseHandle } from '@ownvero-rank/db';
import { buildApiServer } from './app.js';

describe('V2.1 Search Intelligence: cannibalisation, multi-dimensional ranks, durable GA4/GBP series & OAuth renewal', () => {
  let handle: DatabaseHandle;
  let app: FastifyInstance;
  let cookie: string;
  let tenantId: string;
  let projectId: string;
  let oauthCalls = 0;
  const masterKey = crypto.randomBytes(32).toString('hex');

  const hdr = () => ({ cookie, 'x-ownvero-rank-tenant': tenantId, 'x-requested-with': 'ownvero-rank' });

  beforeAll(async () => {
    handle = await createTestDatabase();
    app = await buildApiServer({
      db: handle.db,
      masterKey,
      fetchImpl: (async (url: string | URL) => {
        if (String(url).includes('oauth2.googleapis.com/token')) {
          oauthCalls += 1;
          return new Response(
            JSON.stringify({
              access_token: `fresh_access_${oauthCalls}`,
              refresh_token: `rotated_refresh_${oauthCalls}`,
              expires_in: 3600,
              token_type: 'Bearer',
              scope: 'https://www.googleapis.com/auth/webmasters.readonly',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('Not Found', { status: 404 });
      }) as typeof fetch,
    });

    const boot = await app.inject({
      method: 'POST',
      url: '/api/auth/bootstrap',
      payload: { email: 'seo@v21.test', name: 'SEO Lead', password: 'Strong-Password-2026!', workspaceName: 'V21 Search' },
    });
    cookie = String(boot.headers['set-cookie']).split(';')[0]!;
    tenantId = boot.json().memberships[0].tenantId;

    const proj = await app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: hdr(),
      payload: { name: 'Harbourline', primaryDomain: 'harbourline.example' },
    });
    projectId = proj.json().project.id;
  });

  afterAll(async () => {
    await app?.close();
    await handle?.close();
  });

  it('detects true keyword cannibalisation while ignoring canonical aliases and creates review tasks', async () => {
    const urlA = 'https://harbourline.example/drain-relining-cost';
    const urlB = 'https://harbourline.example/blog/drain-relining-pricing';
    const urlAliasMain = 'https://harbourline.example/cctv-survey';
    const urlAliasParam = 'https://harbourline.example/cctv-survey?ref=nav';

    // Audit canonical aliases pointing to the same canonical URL
    for (const [u, canon] of [
      [urlAliasMain, urlAliasMain],
      [urlAliasParam, urlAliasMain],
    ]) {
      await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/audits`,
        headers: hdr(),
        payload: {
          url: u,
          html: `<html><head><title>CCTV Survey</title><link rel="canonical" href="${canon}"></head><body><main><h1>CCTV</h1></main></body></html>`,
        },
      });
    }

    // Insert search performance rows for both a genuine cannibalised query and a canonical alias query
    await handle.db.execute(sql`
      INSERT INTO search_performance (tenant_id, project_id, source, day, pair_key, query, page, clicks, impressions, position)
      VALUES
        (${tenantId}, ${projectId}, 'gsc_csv', '2026-03-01', 'p1', 'drain relining cost', ${urlA}, 40, 200, 3.2),
        (${tenantId}, ${projectId}, 'gsc_csv', '2026-03-01', 'p2', 'drain relining cost', ${urlB}, 20, 150, 5.4),
        (${tenantId}, ${projectId}, 'gsc_csv', '2026-03-01', 'p3', 'cctv drain survey', ${urlAliasMain}, 30, 120, 2.1),
        (${tenantId}, ${projectId}, 'gsc_csv', '2026-03-01', 'p4', 'cctv drain survey', ${urlAliasParam}, 10, 80, 2.5)
    `);

    const res = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/research/cannibalisation`,
      headers: hdr(),
    });
    expect(res.statusCode).toBe(200);
    const data = res.json();
    expect(data.totalFindings).toBe(1);
    expect(data.findings[0].query).toBe('drain relining cost');
    expect(data.findings[0].journeyStage).toBe('decision');
    expect(data.findings[0].severity).toBe('high');
    expect(data.findings[0].urls).toHaveLength(2);

    // Open review task for the cannibalised query
    const rev = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/research/cannibalisation/review`,
      headers: hdr(),
      payload: { query: 'drain relining cost', competingUrls: [urlA, urlB], preferredUrl: urlA },
    });
    expect(rev.statusCode).toBe(201);
    expect(rev.json().targetUrl).toBe(urlA);
  });

  it('keeps multi-dimensional rank snapshots distinct by device, language, market, and location', async () => {
    const post = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/research/rank-snapshots`,
      headers: hdr(),
      payload: {
        snapshots: [
          { term: 'drain relining', device: 'mobile', market: 'UK', language: 'en-GB', location: 'London', rank: 4, serpFeatures: ['local_pack', 'ai_overview'], aiOverviewPresent: true, observedUrl: 'https://harbourline.example/drain-relining' },
          { term: 'drain relining', device: 'desktop', market: 'UK', language: 'en-GB', location: 'London', rank: 11, serpFeatures: ['people_also_ask'], aiOverviewPresent: false, observedUrl: 'https://harbourline.example/drain-relining' },
        ],
      },
    });
    expect(post.statusCode).toBe(201);
    expect(post.json().inserted).toBe(2);

    const get = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/research/rank-snapshots?term=drain+relining`,
      headers: hdr(),
    });
    expect(get.statusCode).toBe(200);
    expect(get.json().series).toHaveLength(2);
    const mobile = get.json().series.find((s: { device: string }) => s.device === 'mobile');
    const desktop = get.json().series.find((s: { device: string }) => s.device === 'desktop');
    expect(mobile.points[0].rank).toBe(4);
    expect(mobile.points[0].serpFeatures).toEqual(['local_pack', 'ai_overview']);
    expect(desktop.points[0].rank).toBe(11);
  });

  it('persists durable GA4 and GBP daily series idempotently while distinguishing null from measured zero', async () => {
    const payload = {
      provider: 'ga4',
      dataOrigin: 'imported',
      rows: [
        { day: '2026-03-01', dimensionLabel: '/services/relining', metrics: { sessions: 120, conversions: 0, revenueCents: null } },
        { day: '2026-03-02', dimensionLabel: '/services/relining', metrics: { sessions: 145, conversions: 3, revenueCents: 45000 } },
      ],
    };
    const r1 = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/integrations/first-party/daily`, headers: hdr(), payload });
    expect(r1.statusCode).toBe(201);
    // Replay identical batch — must remain 2 rows
    const r2 = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/integrations/first-party/daily`, headers: hdr(), payload });
    expect(r2.statusCode).toBe(201);

    const list = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/integrations/first-party/daily?provider=ga4`,
      headers: hdr(),
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().total).toBe(2);
    const day1 = list.json().rows.find((r: { day: string }) => r.day === '2026-03-01');
    expect(day1.metrics.conversions).toBe(0);
    expect(day1.metrics.revenueCents).toBeNull();
  });

  it('refreshes encrypted OAuth tokens, persists rotated secrets and skips unnecessary refresh when unexpired', async () => {
    for (const [keyName, value] of [
      ['refresh_token', 'orig_refresh'],
      ['client_id', 'cid_123'],
      ['client_secret', 'csec_456'],
    ]) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/secrets',
        headers: hdr(),
        payload: { provider: 'google_gsc', keyName, value, projectId },
      });
      expect(res.statusCode).toBe(201);
    }

    const first = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/integrations/google_gsc/refresh-oauth`,
      headers: hdr(),
      payload: {},
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().refreshed).toBe(true);
    expect(first.json().rotatedRefreshToken).toBe(true);
    expect(oauthCalls).toBe(1);

    // Verify encrypted vault holds rotated access_token
    const [sec] = await handle.db
      .select()
      .from(encryptedSecrets)
      .where(and(eq(encryptedSecrets.tenantId, tenantId), eq(encryptedSecrets.projectId, projectId), eq(encryptedSecrets.provider, 'google_gsc'), eq(encryptedSecrets.keyName, 'access_token')));
    expect(sec).toBeDefined();
    expect(decryptSecret(sec!, masterKey)).toBe('fresh_access_1');

    // Second call without force skips network refresh because token expires in 60 min
    const second = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/integrations/google_gsc/refresh-oauth`,
      headers: hdr(),
      payload: {},
    });
    expect(second.statusCode).toBe(200);
    expect(second.json().refreshed).toBe(false);
    expect(oauthCalls).toBe(1);
  });
});
