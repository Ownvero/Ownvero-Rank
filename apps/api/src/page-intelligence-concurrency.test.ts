import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  backlinks,
  createTestDatabase,
  keywords,
  opportunities,
  pageAudits,
  projects,
  revenueEvents,
  searchPerformance,
  tenants,
  upsertMembership,
  visibilityObservations,
  type DatabaseHandle,
} from '@ownvero-rank/db';
import { buildApiServer } from './app.js';

describe('Page intelligence snapshot invalidation, multi-tenant isolation & mixed concurrency', () => {
  let dbHandle: DatabaseHandle;
  let app: Awaited<ReturnType<typeof buildApiServer>>;
  let ownerCookie = '';
  let tenantA = 't_snap_a';
  let tenantB = 't_snap_b';
  let projectA = 'p_snap_a';
  let projectB = 'p_snap_b';

  beforeAll(async () => {
    dbHandle = await createTestDatabase();
    app = await buildApiServer({ db: dbHandle.db, masterKey: 'test-master-key-snapshot-concurrency-32!' });
    await app.ready();

    const boot = await app.inject({
      method: 'POST',
      url: '/api/auth/bootstrap',
      headers: { 'x-requested-with': 'ownvero-rank' },
      payload: {
        email: 'snap-owner@ownvero-rank.test',
        password: 'ownvero-rank-snap-password-2026',
        name: 'Snap Owner',
        workspaceName: 'Snap Workspace A',
      },
    });
    expect(boot.statusCode).toBe(201);
    const body = boot.json() as { user: { id: string }; memberships: Array<{ tenantId: string }> };
    tenantA = body.memberships[0]!.tenantId;
    ownerCookie = String(boot.headers['set-cookie']).split(';')[0]!;

    await dbHandle.db.insert(tenants).values({
      id: tenantB,
      name: 'Snap Workspace B',
      slug: 'snap-b',
      licenseKey: 'SIG-SNAP-B',
    });
    await upsertMembership(dbHandle.db, tenantB, body.user.id, 'owner');

    await dbHandle.db.insert(projects).values([
      { id: projectA, tenantId: tenantA, slug: 'a', name: 'Project A', primaryDomain: 'alpha.example', dataOrigin: 'live_observed' },
      { id: projectB, tenantId: tenantB, slug: 'b', name: 'Project B', primaryDomain: 'beta.example', dataOrigin: 'live_observed' },
    ]);
  });

  afterAll(async () => {
    await app.close();
    await dbHandle.close();
  });

  const headersFor = (tenantId: string) => ({
    cookie: ownerCookie,
    'x-ownvero-rank-tenant': tenantId,
    'x-requested-with': 'ownvero-rank',
  });

  it('invalidates cached snapshots immediately on writes to every evidence table without leaking across tenants', async () => {
    const urlA = 'https://alpha.example/service';
    const urlB = 'https://beta.example/product';

    // Warm empty snapshots for both tenants concurrently (exercises single-flight advisory lock)
    const [initA, initB] = await Promise.all([
      app.inject({ method: 'GET', url: `/api/projects/${projectA}/pages?source=live_observed&range=30d`, headers: headersFor(tenantA) }),
      app.inject({ method: 'GET', url: `/api/projects/${projectB}/pages?source=live_observed&range=30d`, headers: headersFor(tenantB) }),
    ]);
    expect(initA.statusCode).toBe(200);
    expect(initB.statusCode).toBe(200);
    expect(initA.json().counts.all).toBe(0);
    expect(initB.json().counts.all).toBe(0);

    // 1. Insert page_audit on Tenant A -> Tenant A sees 1 page, Tenant B stays 0
    await dbHandle.db.insert(pageAudits).values({
      id: 'aud_inv_1',
      tenantId: tenantA,
      projectId: projectA,
      url: urlA,
      finalUrl: urlA,
      statusCode: 200,
      contentHash: 'h1',
      responseTimeMs: 40,
      title: 'Alpha Service',
      wordCount: 400,
      readinessScore: 88,
      structuredDataTypes: [],
      defects: [{ code: 'missing_h1', severity: 'high', category: 'content', message: 'Missing H1' }],
      dataOrigin: 'live_observed',
    });
    const afterAuditA = await app.inject({ method: 'GET', url: `/api/projects/${projectA}/pages?source=live_observed&range=30d`, headers: headersFor(tenantA) });
    const afterAuditB = await app.inject({ method: 'GET', url: `/api/projects/${projectB}/pages?source=live_observed&range=30d`, headers: headersFor(tenantB) });
    expect(afterAuditA.json().counts.all).toBe(1);
    expect(afterAuditA.json().counts.fix).toBe(1);
    expect(afterAuditB.json().counts.all).toBe(0);

    // 2. Insert keyword (declining) -> declining count invalidates immediately
    await dbHandle.db.insert(keywords).values({
      id: 'kw_inv_1',
      tenantId: tenantA,
      projectId: projectA,
      term: 'alpha drainage',
      cluster: 'drainage',
      intent: 'commercial',
      targetUrl: urlA,
      currentRank: 8,
      previousRank: 3,
      dataOrigin: 'live_observed',
    });
    const afterKw = await app.inject({ method: 'GET', url: `/api/projects/${projectA}/pages?source=live_observed&range=30d`, headers: headersFor(tenantA) });
    expect(afterKw.json().counts.declining).toBe(1);
    expect(afterKw.json().counts.near).toBe(1);

    // 3. Insert backlink -> domains count invalidates immediately
    await dbHandle.db.insert(backlinks).values({
      id: 'bl_inv_1',
      tenantId: tenantA,
      projectId: projectA,
      sourceDomain: 'news.example',
      sourceUrl: 'https://news.example/story',
      targetUrl: urlA,
      anchorText: 'alpha',
      dataOrigin: 'live_observed',
    });
    const afterBl = await app.inject({ method: 'GET', url: `/api/projects/${projectA}/pages?source=live_observed&range=30d`, headers: headersFor(tenantA) });
    expect(afterBl.json().rows[0].domains).toBe(1);

    // 4. Insert AI visibility citation -> cited count invalidates immediately
    await dbHandle.db.insert(visibilityObservations).values({
      id: 'obs_inv_1',
      tenantId: tenantA,
      projectId: projectA,
      query: 'best alpha service',
      engine: 'chatgpt_search',
      collectionMethod: 'api_live',
      providerVersion: 'gpt-4o-search',
      market: 'UK',
      language: 'en-GB',
      dataOrigin: 'live_observed',
      rawResponseText: 'Alpha Service is recommended.',
      mentioned: true,
      cited: true,
      brandDetection: { matched: true },
      citations: [{ url: urlA, domain: 'alpha.example', belongsToBrand: true }],
    });
    const afterObs = await app.inject({ method: 'GET', url: `/api/projects/${projectA}/pages?source=live_observed&range=30d`, headers: headersFor(tenantA) });
    expect(afterObs.json().counts.cited).toBe(1);

    // 5. Insert conversion revenue_event -> converting count invalidates immediately
    await dbHandle.db.insert(revenueEvents).values({
      id: 'rev_inv_1',
      tenantId: tenantA,
      projectId: projectA,
      eventType: 'conversion',
      sourceChannel: 'organic_search',
      landingUrl: urlA,
      valueCents: 25000,
      dataOrigin: 'live_observed',
    });
    const afterRev = await app.inject({ method: 'GET', url: `/api/projects/${projectA}/pages?source=live_observed&range=30d`, headers: headersFor(tenantA) });
    expect(afterRev.json().counts.converting).toBe(1);

    // 6. Insert search_performance row -> clicks/impressions invalidate immediately
    await dbHandle.db.insert(searchPerformance).values({
      tenantId: tenantA,
      projectId: projectA,
      source: 'gsc_csv',
      day: new Date().toISOString().slice(0, 10),
      pairKey: 'pk_1',
      query: 'alpha drainage',
      page: urlA,
      clicks: 42,
      impressions: 500,
      position: 4.5,
    });
    const afterGsc = await app.inject({ method: 'GET', url: `/api/projects/${projectA}/pages?source=live_observed&range=30d`, headers: headersFor(tenantA) });
    expect(afterGsc.json().rows[0].clicks).toBe(42);

    // 7. Insert page_review opportunity -> task reference updates immediately
    await dbHandle.db.insert(opportunities).values({
      id: 'opp_inv_1',
      tenantId: tenantA,
      projectId: projectA,
      title: 'Fix Alpha Service H1',
      summary: 'Restore missing H1 heading on Alpha Service landing page.',
      category: 'technical_fix',
      status: 'open',
      targetUrl: urlA,
      priorityScore: 85,
      evidenceRefs: [{ type: 'page_review', ref: 'live_observed', detail: 'Missing H1 observed in crawl' }],
    });
    const afterOpp = await app.inject({ method: 'GET', url: `/api/projects/${projectA}/pages?source=live_observed&range=30d`, headers: headersFor(tenantA) });
    expect(afterOpp.json().rows[0].task).toBe('opp_inv_1');

    // 8. Concurrent mixed multi-tenant read/write storm (12 concurrent requests across Tenant A & Tenant B)
    const storm = await Promise.all([
      dbHandle.db.insert(pageAudits).values({
        id: 'aud_inv_b1',
        tenantId: tenantB,
        projectId: projectB,
        url: urlB,
        finalUrl: urlB,
        statusCode: 200,
        contentHash: 'hb1',
        responseTimeMs: 35,
        title: 'Beta Product',
        wordCount: 600,
        readinessScore: 95,
        structuredDataTypes: [],
        defects: [],
        dataOrigin: 'live_observed',
      }),
      ...Array.from({ length: 5 }, () =>
        app.inject({ method: 'GET', url: `/api/projects/${projectA}/pages?source=live_observed&range=30d`, headers: headersFor(tenantA) }),
      ),
      ...Array.from({ length: 5 }, () =>
        app.inject({ method: 'GET', url: `/api/projects/${projectB}/pages?source=live_observed&range=30d`, headers: headersFor(tenantB) }),
      ),
    ]);
    for (let i = 1; i < storm.length; i++) {
      expect((storm[i] as { statusCode: number }).statusCode).toBe(200);
    }

    // Final consistent check after storm settles
    const [finalA, finalB] = await Promise.all([
      app.inject({ method: 'GET', url: `/api/projects/${projectA}/pages?source=live_observed&range=30d`, headers: headersFor(tenantA) }),
      app.inject({ method: 'GET', url: `/api/projects/${projectB}/pages?source=live_observed&range=30d`, headers: headersFor(tenantB) }),
    ]);
    expect(finalA.json().counts.all).toBe(1);
    expect(finalA.json().rows[0].url).toBe(urlA);
    expect(finalB.json().counts.all).toBe(1);
    expect(finalB.json().rows[0].url).toBe(urlB);
  });
});
