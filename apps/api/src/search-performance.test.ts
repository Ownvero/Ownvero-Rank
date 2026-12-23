import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLogs, createTestDatabase, createUser, DEMO_TENANT_ID as tenant, eq, exportTenantBackup,
  restoreTenantBackup, searchPerformance, seedDemoWorkspace, upsertMembership, type DatabaseHandle } from '@ownvero-rank/db';
import { buildApiServer } from './app.js';

describe('Imported Search Console evidence', () => {
  let handle: DatabaseHandle;
  let app: FastifyInstance;
  let owner: string;
  let viewer: string;
  let other: string;
  const root = '/api/projects/proj_demo_drainage/search-performance';
  const header = 'Date,Query,Page,Clicks,Impressions,Position';
  const landing = 'https://harbourline.example/service';
  const headers = (cookie = owner, id = tenant) => ({ cookie, 'x-ownvero-rank-tenant': id, 'x-requested-with': 'ownvero-rank' });
  const date = (i: number) => '2025-03-' + String(i).padStart(2, '0');
  const upload = (csv: string, cookie = owner) => app.inject({ method: 'POST', url: root + '/import', headers: headers(cookie), payload: { csv } });
  const grid = (input: object = {}) => app.inject({ method: 'POST', url: root, headers: headers(viewer), payload: { range: '7d', ...input } });
  const summary = (range = '7d') => app.inject({ url: root + '/summary?range=' + range, headers: headers(viewer) });
  const file = [header, ...Array.from({ length: 14 }, (_, index) => {
    const d = date(index + 1);
    return [`${d},"pipe, ""repair""",${landing},${index < 7 ? 10 : 2},100,4.2`,
      `${d},"pipe, ""repair""",${landing}/other,1,20,9`,
      `${d},balance,${landing},1,10,3`].join('\n');
  }), `${date(14)},sparse%_,${landing},1,20,8`].join('\r\n');

  beforeAll(async () => {
    handle = await createTestDatabase();
    const { db } = handle;
    await seedDemoWorkspace(db);
    app = await buildApiServer({ db, masterKey: crypto.randomBytes(32).toString('hex'),
      onBootstrap: id => upsertMembership(db, tenant, id, 'owner') });
    const password = crypto.randomBytes(18).toString('hex');
    const boot = await app.inject({ method: 'POST', url: '/api/auth/bootstrap', payload: {
      email: 'owner@performance.test', name: 'Owner', password, workspaceName: 'Second tenant',
    } });
    owner = String(boot.headers['set-cookie']).split(';')[0]!;
    other = boot.json().memberships.find((m: { tenantId: string }) => m.tenantId !== tenant).tenantId;
    const reader = await createUser(db, { email: 'reader@performance.test', name: 'Reader', password });
    await upsertMembership(db, tenant, reader.id, 'viewer');
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'reader@performance.test', password } });
    viewer = String(login.headers['set-cookie']).split(';')[0]!;
  });

  afterAll(async () => { await app.close(); await handle.close(); });

  it('isolates projects, denies foreign or read-only writes and leaves absent history unknown', async () => {
    expect((await summary()).json()).toMatchObject({ current: null, previous: null, trend: [], comparable: false });
    expect((await upload(file, viewer)).statusCode).toBe(403);
    for (const [path, payload] of [['/import', { csv: file }], ['', {}], ['/evidence', { dimension: 'page', label: landing, range: '7d' }]] as const) {
      expect((await app.inject({ method: 'POST', url: root + path, headers: headers(owner, other), payload })).statusCode).toBe(404);
    }
    expect((await app.inject({ url: root + '/summary', headers: headers(owner, other) })).statusCode).toBe(404);
    expect((await grid({ dimension: 'page', focus: 'overlap' })).statusCode).toBe(400);
    expect((await grid({ focus: 'constructor' })).statusCode).toBe(400);
  });

  it('rejects incorrect grains, conflicts, invalid dates, hosts, malformed quotes and oversized files atomically', async () => {
    const row = `2025-03-01,term,${landing},1,5,2`;
    for (const csv of [header, 'Date,Clicks\n2025-02-01,1', header + ',Device\n' + row + ',desktop',
      ...[row.replace('03-01', '02-30'), row.replace('term', '"term'), row.replace('example/', 'example.bad/'),
        row.replace('1,5', '6,5'), row.replace('1,5', '0,0'), row.replace('1,5', '1,7')].map(bad => [header, row, bad].join('\n'))]) {
      expect((await upload(csv)).statusCode).toBe(400);
    }
    expect((await upload('a'.repeat(524289))).statusCode).toBe(413);
    expect((await summary()).json().current).toBeNull();
  });

  it('imports once across concurrent calls, preserves row identity and audits only counts and dates', async () => {
    const replies = await Promise.all([upload(file), upload(file + '\n' + file.split('\n').at(-1))]);
    for (const r of replies) expect(r.statusCode, r.body.slice(0, 300)).toBe(201);
    expect(replies.map(r => r.json().written).sort()).toEqual([0, 43]);
    expect(replies[1]!.json().duplicates).toBe(1);
    const events = await handle.db.select().from(auditLogs).where(eq(auditLogs.action, 'search_performance.import'));
    expect(events).toHaveLength(2);
    expect(JSON.stringify(events)).not.toContain('repair');
    const isolated = await app.inject({ url: root.replace('drainage', 'crm') + '/summary', headers: headers() });
    expect(isolated.json().current).toBeNull();
  });

  it('weights by impressions, separates date windows and withholds incomplete comparisons', async () => {
    const data = (await summary()).json();
    expect(data).toMatchObject({ dataOrigin: 'imported', source: 'gsc_csv', latestDate: date(14), comparable: true,
      current: { from: date(8), to: date(14), observedDays: 7, clicks: 29, impressions: 930 },
      previous: { from: date(1), to: date(7), clicks: 84, impressions: 910 } });
    expect(data.current.position).toBeCloseTo(((420 + 180 + 30) * 7 + 160) / 930);
    expect(data.current.ctr).toBeCloseTo(29 / 930);
    expect(data.trend).toHaveLength(7);
    expect(data.trend[0]).toMatchObject({ date: date(8), prior: { date: date(1), clicks: 12, impressions: 130 } });
    expect(data.change).toMatchObject({ net: -55, fromImpressions: 1.23, fromCtr: -56.23 });
    expect(data.outlook).toMatchObject({ observedDays: 14, reason: 'incomplete', next: null });
    expect((await summary('30d')).json()).toMatchObject({ change: null, outlook: { observedDays: 14 } });
    expect((await summary('all')).json()).toMatchObject({ previous: null, comparable: false, current: { days: 14 } });
    expect((await grid({ range: '30d', focus: 'declines' })).json().rows).toEqual([]);
    expect((await grid({ term: '%_' })).json().rows).toMatchObject([{ label: 'sparse%_', prior: null }]);
  });

  it('explains click declines, stable-position CTR losses, recurring page overlap and paged source evidence', async () => {
    for (const focus of ['declines', 'ctr', 'overlap']) {
      const response = await grid({ focus });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({ total: 1, canImport: false, rows: [
        { label: 'pipe, "repair"', sharedDays: 7, clicks: 21, impressions: 840, position: 5, prior: { clicks: 77 },
          change: { net: -56, fromImpressions: 0, fromCtr: -56 } },
      ] });
    }
    expect((await grid({ dimension: 'page', term: 'service/other' })).json().rows).toMatchObject([{ clicks: 7, impressions: 140, sharedDays: null }]);
    const detail = await app.inject({ method: 'POST', url: root + '/evidence', headers: headers(viewer),
      payload: { label: 'pipe, "repair"', dimension: 'query', range: '7d', page: 2 } });
    expect(detail.json().total).toBe(28);
    expect(detail.json().rows).toHaveLength(8);
    expect(detail.json().rows.at(-1)).toMatchObject({ page: landing + '/other', date: date(1) });
  });

  it('replaces corrected rows without adding observations and round-trips JSON backups, including pre-0008 bundles', async () => {
    const correction = [header, `${date(14)},sparse%_,${landing},3,20,8`].join('\n');
    expect((await upload(correction)).json().written).toBe(1);
    expect((await summary()).json().current.clicks).toBe(31);
    const bundle = JSON.parse(JSON.stringify(await exportTenantBackup(handle.db, tenant)));
    expect(bundle.data.searchPerformance).toHaveLength(43);
    await handle.db.delete(searchPerformance);
    await restoreTenantBackup(handle.db, bundle, tenant);
    expect((await summary()).json().current.clicks).toBe(31);
    delete bundle.data.searchPerformance;
    bundle.sha256 = crypto.createHash('sha256').update(JSON.stringify(bundle.data)).digest('hex');
    await restoreTenantBackup(handle.db, bundle, tenant);
    expect((await summary()).json().current.clicks).toBe(31);
  });

  it('traces sustained page declines to three full periods and an exact project page', async () => {
    const rows = [header];
    for (let i = 0; i < 112; i++) {
      const d = new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10);
      const clicks = i < 98 ? 9 : i < 105 ? 6 : 4;
      rows.push(`${d},repairs,${landing},${clicks},100,4`);
      rows.push(`${d},growth,${landing}/new,${10 - clicks},100,3`);
      if (i !== 93) rows.push(`${d},gap,${landing}/incomplete,${clicks},100,3`);
    }
    expect((await upload(rows.join('\n'))).statusCode).toBe(201);
    const trends = await summary();
    expect(trends.headers['cache-control']).toBe('private, no-store');
    expect(trends.json().outlook).toMatchObject({ observedDays: 112, backtest: { trials: 4 } });
    expect((await grid({ focus: 'decay', dimension: 'query' })).statusCode).toBe(400);
    expect((await grid({ focus: 'gains' })).json()).toMatchObject({ total: 1, rows: [{ label: 'growth', change: { net: 14 } }] });
    const decay = await grid({ focus: 'decay', dimension: 'page' });
    expect(decay.json()).toMatchObject({ total: 1, rows: [{
      label: landing, clicks: 28, prior: { clicks: 42 },
      baseline: { from: '2026-04-02', to: '2026-04-08', clicks: 63 },
    }] });
    const key = decay.json().rows[0].pageKey;
    const page = await app.inject({ url: '/api/projects/proj_demo_drainage/pages/' + key + '?source=imported&range=7d', headers: headers(viewer) });
    expect(page.json().page).toMatchObject({ url: landing, clicks: 28 });
    const details = await app.inject({ method: 'POST', url: root + '/evidence', headers: headers(viewer),
      payload: { label: landing, dimension: 'page', range: '7d', periods: 3, page: 2 } });
    expect(details.json()).toMatchObject({ total: 21, rows: [{ date: '2026-04-02', clicks: 9, page_key: key }] });
  });

  it('separates imported portfolio dates, incomplete projects and missing records across tenants', async () => {
    const csv = header + '\n2025-01-01,new,https://ledgerly.example/,0,10,5';
    const crm = await app.inject({ method: 'POST', url: root.replace('drainage', 'crm') + '/import', payload: { csv }, headers: headers() });
    expect(crm.statusCode).toBe(201);
    const url = '/api/portfolio/search?range=7d';
    const totals = await app.inject({ url, headers: headers(viewer) });
    expect(totals.statusCode).toBe(200);
    expect(totals.headers['cache-control']).toBe('private, no-store');
    expect(totals.json()).toMatchObject({ source: 'gsc_csv', dataOrigin: 'imported', projects: [
      { projectId: 'proj_demo_crm', current: { clicks: 0, observedDays: 1, to: '2025-01-01' }, previous: null, comparable: false },
      { projectId: 'proj_demo_drainage', current: { clicks: 98, impressions: 2100, observedDays: 7, to: '2026-04-22' },
        previous: { clicks: 112, from: '2026-04-09' }, comparable: true },
      { projectId: 'proj_demo_events', current: null, previous: null, comparable: false },
    ] });
    expect((await app.inject({ url, headers: headers(owner, other) })).json().projects).toEqual([]);
    const all = await app.inject({ url: '/api/portfolio/search?range=all', headers: headers(viewer) });
    expect(all.json().projects[0]).toMatchObject({ current: { days: 1 }, previous: null, comparable: false });
  });
});
