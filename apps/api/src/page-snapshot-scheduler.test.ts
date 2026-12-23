import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, pageAudits, projects, sql, tenants, upsertMembership, type DatabaseHandle } from '@ownvero-rank/db';
import { buildApiServer } from './app.js';
import { PageSnapshotScheduler, type SnapshotSchedulerOptions } from './page-intelligence.js';

/**
 * A long rebuild is simulated deterministically by holding the per-key advisory lock in another
 * pooled connection, which is exactly what a concurrent builder in another API process does.
 * Needs real PostgreSQL (a held lock on PGlite's single connection would block every query).
 */
describe.skipIf(!process.env.OWNVERO_RANK_TEST_PG_ADMIN_URL)('page inventory snapshots never block a request on a full rebuild', () => {
  let handle: DatabaseHandle;
  let app: Awaited<ReturnType<typeof buildApiServer>>;
  let cookie = '';
  let tenantA = '';
  const tenantB = 't_sched_b';
  const projectA = 'p_sched_a';
  const projectB = 'p_sched_b';
  const now = () => new Date().toISOString();
  const opts = (o: Partial<SnapshotSchedulerOptions> = {}): SnapshotSchedulerOptions => ({
    waitMs: 150, maxStaleSeconds: 600, refreshMs: 0, recentMs: 3_600_000, maxBackground: 1, ...o,
  });
  const quiet = { error: () => undefined };
  const sel = (tenant: string, project: string) => ({
    tenant, project, source: 'live_observed' as const, range: '30d' as const, query: '', segment: 'all' as const,
    sort: 'attention' as const, page: 1, end: now(), from: new Date(Date.now() - 30 * 86400000).toISOString(),
  });
  let auditSeq = 0;
  const addAudit = (tenantId: string, projectId: string, host: string) => {
    auditSeq += 1;
    const url = `https://${host}/page-${auditSeq}`;
    return handle.db.insert(pageAudits).values({
      id: `aud_sched_${auditSeq}`, tenantId, projectId, url, finalUrl: url, statusCode: 200, contentHash: `h${auditSeq}`,
      responseTimeMs: 20, title: `Page ${auditSeq}`, wordCount: 300, readinessScore: 80, structuredDataTypes: [],
      defects: [], dataOrigin: 'live_observed',
    });
  };
  /** Holds the builder lock for one key until the returned release function is called. */
  const holdLock = async (tenant: string, project: string) => {
    let release!: () => void;
    let held!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const ready = new Promise<void>((r) => { held = r; });
    const done = handle.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${tenant}:${project}:live_observed:30d`}, 0))`);
      held();
      await gate;
    });
    await ready;
    return async () => { release(); await done; };
  };
  const rowCount = async (tenant: string, project: string) => {
    const r = await handle.db.execute(sql`select count(*)::int as n from page_inventory_rows
      where tenant_id = ${tenant} and project_id = ${project} and source = 'live_observed' and range_key = '30d'`);
    return Number((r.rows[0] as { n: number }).n);
  };

  beforeAll(async () => {
    handle = await createTestDatabase();
    app = await buildApiServer({ db: handle.db, masterKey: 'test-master-key-snapshot-scheduler-32!!' });
    await app.ready();
    const boot = await app.inject({
      method: 'POST', url: '/api/auth/bootstrap', headers: { 'x-requested-with': 'ownvero-rank' },
      payload: { email: 'sched-owner@ownvero-rank.test', password: 'ownvero-rank-sched-password-2026', name: 'Sched Owner', workspaceName: 'Sched A' },
    });
    expect(boot.statusCode).toBe(201);
    const body = boot.json() as { user: { id: string }; memberships: Array<{ tenantId: string }> };
    tenantA = body.memberships[0]!.tenantId;
    cookie = String(boot.headers['set-cookie']).split(';')[0]!;
    await handle.db.insert(tenants).values({ id: tenantB, name: 'Sched B', slug: 'sched-b', licenseKey: 'SIG-SCHED-B' });
    await upsertMembership(handle.db, tenantB, body.user.id, 'owner');
    await handle.db.insert(projects).values([
      { id: projectA, tenantId: tenantA, slug: 'sa', name: 'Sched A', primaryDomain: 'a.example', dataOrigin: 'live_observed' },
      { id: projectB, tenantId: tenantB, slug: 'sb', name: 'Sched B', primaryDomain: 'b.example', dataOrigin: 'live_observed' },
    ]);
  });

  afterAll(async () => {
    await app?.close();
    await handle?.close();
  });

  it('reports building, then serves exact counts, then serves the bounded previous snapshot while rebuilding', async () => {
    const scheduler = new PageSnapshotScheduler(handle.db, opts(), quiet);
    await addAudit(tenantA, projectA, 'a.example');

    // Cold: a concurrent builder holds the key, so the request returns after the wait budget.
    let release = await holdLock(tenantA, projectA);
    const t0 = Date.now();
    const cold = await scheduler.ensure(sel(tenantA, projectA));
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(cold.state).toBe('building');
    await release();
    await scheduler.build({ tenant: tenantA, project: projectA, source: 'live_observed', range: '30d' });
    const warm = await scheduler.ensure(sel(tenantA, projectA));
    expect(warm).toMatchObject({ state: 'fresh', counts: { all: 1 } });
    const firstBuilt = warm.builtAt;
    expect(firstBuilt).not.toBeNull();

    // New evidence bumps the epoch. While the rebuild is held, the request gets the previous
    // committed snapshot labelled stale, never a mixture.
    await addAudit(tenantA, projectA, 'a.example');
    release = await holdLock(tenantA, projectA);
    const stale = await scheduler.ensure(sel(tenantA, projectA));
    expect(stale).toMatchObject({ state: 'stale', builtAt: firstBuilt, counts: { all: 1 } });
    expect(await rowCount(tenantA, projectA)).toBe(1);
    // With that rebuild still running, further readers get the previous snapshot without waiting.
    const t1 = Date.now();
    expect(await scheduler.ensure(sel(tenantA, projectA))).toMatchObject({ state: 'stale', counts: { all: 1 } });
    expect(Date.now() - t1).toBeLessThan(100);

    // A scheduler with a zero staleness bound refuses to serve that snapshot.
    const strict = new PageSnapshotScheduler(handle.db, opts({ maxStaleSeconds: 0 }), quiet);
    expect((await strict.ensure(sel(tenantA, projectA))).state).toBe('building');

    await release();
    await scheduler.build({ tenant: tenantA, project: projectA, source: 'live_observed', range: '30d' });
    await strict.stop();
    const fresh = await scheduler.ensure(sel(tenantA, projectA));
    expect(fresh).toMatchObject({ state: 'fresh', counts: { all: 2 } });
    expect(await rowCount(tenantA, projectA)).toBe(2);
    await scheduler.stop();
  });

  it('deduplicates rebuilds per key and finishes within the wait budget when the build is quick', async () => {
    const scheduler = new PageSnapshotScheduler(handle.db, opts({ waitMs: 10_000 }), quiet);
    await addAudit(tenantA, projectA, 'a.example');
    const key = { tenant: tenantA, project: projectA, source: 'live_observed' as const, range: '30d' as const };
    const a = scheduler.build(key);
    const b = scheduler.build(key);
    expect(a).toBe(b);
    await a;
    expect(await scheduler.ensure(sel(tenantA, projectA))).toMatchObject({ state: 'fresh', counts: { all: 3 } });

    // Evidence change with a generous budget: the request waits for the quick rebuild and is exact.
    await addAudit(tenantA, projectA, 'a.example');
    expect(await scheduler.ensure(sel(tenantA, projectA))).toMatchObject({ state: 'fresh', counts: { all: 4 } });
    await scheduler.stop();
  });

  it('keeps recently viewed inventories current in the background without touching other tenants', async () => {
    const scheduler = new PageSnapshotScheduler(handle.db, opts(), quiet);
    await addAudit(tenantB, projectB, 'b.example');
    expect(await scheduler.ensure(sel(tenantB, projectB))).toMatchObject({ state: 'fresh', counts: { all: 1 } });
    const before = await scheduler.ensure(sel(tenantA, projectA));
    expect(before.state).toBe('fresh');

    await addAudit(tenantB, projectB, 'b.example');
    // Tenant B's write does not invalidate tenant A (epochs are tenant-scoped).
    expect((await scheduler.ensure(sel(tenantA, projectA))).state).toBe('fresh');
    expect(await scheduler.sweep()).toBe(1);
    await scheduler.stop();
    const after = await scheduler.ensure(sel(tenantB, projectB));
    expect(after).toMatchObject({ state: 'fresh', counts: { all: 2 } });
    expect(await rowCount(tenantA, projectA)).toBe(4);
  });

  it('answers 202 with Retry-After over HTTP while no snapshot exists, then the exact inventory', async () => {
    const headers = { cookie, 'x-ownvero-rank-tenant': tenantA, 'x-requested-with': 'ownvero-rank' };
    const release = await holdLock(tenantA, projectA);
    // Range 30d is held; first make the key stale so the request cannot be served fresh.
    await addAudit(tenantA, projectA, 'a.example');
    await handle.db.execute(sql`delete from page_inventory_snapshots where tenant_id = ${tenantA} and project_id = ${projectA}`);
    const pending = await app.inject({ method: 'GET', url: `/api/projects/${projectA}/pages?source=live_observed&range=30d`, headers });
    expect(pending.statusCode).toBe(202);
    expect(pending.headers['retry-after']).toBe('2');
    expect(pending.json()).toMatchObject({ rows: [], total: 0, freshness: { state: 'building', builtAt: null } });
    await release();
    let ready = await app.inject({ method: 'GET', url: `/api/projects/${projectA}/pages?source=live_observed&range=30d`, headers });
    for (let i = 0; i < 20 && ready.statusCode === 202; i += 1) {
      await new Promise((r) => setTimeout(r, 100));
      ready = await app.inject({ method: 'GET', url: `/api/projects/${projectA}/pages?source=live_observed&range=30d`, headers });
    }
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toMatchObject({ total: 5, freshness: { state: 'fresh' } });
    // Another tenant's project is not visible through this tenant's cache key.
    const cross = await app.inject({ method: 'GET', url: `/api/projects/${projectB}/pages?source=live_observed&range=30d`, headers });
    expect(cross.statusCode).toBe(404);
  });
});
