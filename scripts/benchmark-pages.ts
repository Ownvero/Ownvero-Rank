/** Authenticated Page Intelligence reads against one new disposable PostgreSQL database. */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { arch, cpus, platform, release, totalmem } from 'node:os';
import { performance } from 'node:perf_hooks';
import { buildApiServer } from '../apps/api/src/app.js';
import { createTestDatabase, projects, sql, type OwnveroRankDb } from '../packages/db/src/index.js';
import type { PageInventory, PageInvestigation } from '../packages/contracts/src/pages.js';

const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const codeHash = hash(readFileSync(new URL('../apps/api/src/page-intelligence.ts', import.meta.url)));
const snapshotOptions = { waitMs: Number(process.env.OWNVERO_RANK_PAGE_SNAPSHOT_WAIT_MS ?? 600), maxStaleSeconds: Number(process.env.OWNVERO_RANK_PAGE_SNAPSHOT_MAX_STALE_SECONDS ?? 900) };
const round = (x: number) => Math.round(x * 100) / 100;
const mib = (x: number) => round(x / 2 ** 20);
const urlFor = (i: number) => 'https://inventory.example/group-' + (i % 10) + '/page-' + i;
const tables = { page_audits: 100000, keywords: 100000, search_performance: 100000,
  visibility_observations: 10000, backlinks: 50000, revenue_events: 10000, opportunities: 1000 };

async function populate(db: OwnveroRankDb, tenant: string) {
  await db.insert(projects).values({ id: 'bench', tenantId: tenant, name: 'Synthetic benchmark',
    primaryDomain: 'inventory.example', slug: 'bench', dataOrigin: 'imported' });
  const start = performance.now();
  await db.transaction(async tx => {
    await tx.execute(sql`CREATE TEMP TABLE fixture ON COMMIT DROP AS
      SELECT g, ${tenant}::text AS tenant, 'https://inventory.example/group-' || (g%10) || '/page-' || g AS url,
        'fixture term ' || g AS term FROM generate_series(1,100000) g`);
    await tx.execute(sql`INSERT INTO page_audits (id,tenant_id,project_id,url,final_url,status_code,
        content_hash,response_time_ms,title,readiness_score,defects,data_origin)
      SELECT 'a'||g,tenant,'bench',url,url,200,md5(url),100,'Page '||g,50+g%51,
        CASE WHEN g%5=1 THEN '[{"code":"TITLE_TOO_SHORT","severity":"low","message":"Short title","recommendation":"Review title"}]'::jsonb
        ELSE '[]'::jsonb END,'imported' FROM fixture`);
    await tx.execute(sql`INSERT INTO keywords (id,tenant_id,project_id,term,cluster,intent,target_url,current_rank,previous_rank,data_origin)
      SELECT 'k'||g,tenant,'bench',term,'group '||(g%10),'informational',url,
        CASE WHEN g%4=1 THEN 6 ELSE 11 END,CASE WHEN g%4=1 THEN 4 ELSE 12 END,'imported' FROM fixture`);
    await tx.execute(sql`INSERT INTO search_performance (tenant_id,project_id,source,day,pair_key,query,page,clicks,impressions,position)
      SELECT tenant,'bench','gsc_csv','2026-01-01',encode(sha256(convert_to('["'||term||'","'||url||'"]','UTF8')),'hex'),
        term,url,g%101,200,6.5 FROM fixture`);
    await tx.execute(sql`INSERT INTO visibility_observations (id,tenant_id,project_id,query,engine,collection_method,
        provider_version,market,language,data_origin,raw_response_text,cited,brand_detection,citations)
      SELECT 'v'||g,tenant,'bench',term,'perplexity','manual_import','unknown','UK','en','imported',
        'See '||url,true,'{}',jsonb_build_array(jsonb_build_object('url',url,'belongsToBrand',true))
      FROM fixture WHERE g%10=1`);
    await tx.execute(sql`INSERT INTO backlinks (id,tenant_id,project_id,source_domain,source_url,target_url,anchor_text,data_origin)
      SELECT 'b'||g,tenant,'bench','link.example','https://link.example/'||g,url,term,'imported' FROM fixture WHERE g%2=1`);
    await tx.execute(sql`INSERT INTO revenue_events (id,tenant_id,project_id,source_channel,landing_url,event_type,value_cents,data_origin)
      SELECT 'r'||g,tenant,'bench','organic',url,'conversion',1234,'imported' FROM fixture WHERE g%10=1`);
    await tx.execute(sql`INSERT INTO opportunities (id,tenant_id,project_id,title,summary,category,priority_score,target_url,evidence_refs,data_origin)
      SELECT 'o'||g,tenant,'bench','Review page','Fixture','technical',50,url,
        '[{"type":"page_review","ref":"imported"}]'::jsonb,'imported' FROM fixture WHERE g%100=1`);
  });
  const loadMs = round(performance.now() - start);
  let bytes = 0;
  for (const [name, expected] of Object.entries(tables)) {
    await db.execute(sql`ANALYZE ${sql.identifier(name)}`);
    const row = (await db.execute(sql`SELECT count(*)::int AS n,pg_total_relation_size(${name}::regclass) AS bytes FROM ${sql.identifier(name)}`)).rows[0]!;
    assert.equal(row.n, expected);
    bytes += Number(row.bytes);
  }
  return { tables, loadMs, storageMiB: mib(bytes) };
}

async function run(db: OwnveroRankDb) {
  const server = (await db.execute(sql`SELECT current_database() ~ '^ownvero_rank_t_[0-9a-f]{10}$' AS disposable,
    current_setting('server_version') AS version,current_setting('shared_buffers') AS buffers,
    current_setting('work_mem') AS work_mem,current_setting('fsync') AS fsync,
    current_setting('synchronous_commit') AS synchronous_commit,
    (SELECT array_agg(id ORDER BY id) FROM schema_migrations) AS migrations`)).rows[0]!;
  assert.equal(server.disposable, true);
  const app = await buildApiServer({ db, masterKey: randomBytes(48).toString('base64') });
  try {
    const boot = await app.inject({ method: 'POST', url: '/api/auth/bootstrap', payload: {
      email: 'pages@inventory.example', name: 'Owner', workspaceName: 'Disposable fixture', password: randomBytes(24).toString('hex'),
    } });
    assert.equal(boot.statusCode, 201);
    const tenant = String(boot.json().memberships[0].tenantId);
    const headers = { cookie: String(boot.headers['set-cookie']).split(';')[0]!, 'x-ownvero-rank-tenant': tenant };
    const data = await populate(db, tenant);
    console.error('Loaded', data.storageMiB, 'MiB in', data.loadMs, 'ms');
    async function measure(name: string, path: (i: number) => string, check: (body: string, i: number) => void) {
      const timings: number[] = [];
      let maxBytes = 0;
      for (let i = 0; i <= 20; i++) {
        const url = '/api/projects/bench/pages' + path(i);
        const start = performance.now();
        const response = await app.inject({ method: 'GET', url, headers });
        const ms = performance.now() - start;
        assert.equal(response.statusCode, 200);
        check(response.body, i);
        if (i === 0) { console.error(name, 'warm-up', round(ms), 'ms'); continue; }
        timings.push(ms);
        maxBytes = Math.max(maxBytes, response.rawPayload.length);
      }
      const sorted = [...timings].sort((a,b) => a - b);
      const percentile = (p: number) => round(sorted[Math.ceil(p * sorted.length) - 1]!);
      const result = { name, p50Ms: percentile(.5), p95Ms: percentile(.95), maxMs: percentile(1), maxBytes, samplesMs: timings.map(round) };
      console.error(name, result.p50Ms, result.p95Ms);
      return result;
    }
    const query = '?source=imported&range=30d';
    const expectedCounts = { all: 100000, declining: 25000, fix: 20000, near: 25000,
      cited: 10000, converting: 10000, unreviewed: 0, coverage: 0, attention: 10000 };
    const listUrl = '/api/projects/bench/pages' + query;
    const pause = (ms: number) => new Promise(r => setTimeout(r, ms));

    // Cold: no snapshot exists. The request must answer within the wait budget (202 while the
    // background build runs) and the first fresh answer must match the exact counts.
    const coldStart = performance.now();
    const coldResponse = await app.inject({ method: 'GET', url: listUrl, headers });
    const coldMs = round(performance.now() - coldStart);
    const coldBody: PageInventory = JSON.parse(coldResponse.body);
    let freshResponse = coldResponse;
    let polls = 0;
    while (freshResponse.statusCode === 202) {
      await pause(250);
      polls += 1;
      freshResponse = await app.inject({ method: 'GET', url: listUrl, headers });
    }
    const coldToFreshMs = round(performance.now() - coldStart);
    assert.equal(freshResponse.statusCode, 200);
    const firstFresh: PageInventory = JSON.parse(freshResponse.body);
    assert.equal(firstFresh.freshness?.state, 'fresh');
    assert.deepEqual(firstFresh.counts, expectedCounts);
    const cold = { status: coldResponse.statusCode, state: coldBody.freshness?.state ?? 'fresh', responseMs: coldMs, coldToFreshMs, polls };
    console.error('cold', cold);

    const overview = await measure('attention', () => query, body => {
      const result: PageInventory = JSON.parse(body);
      assert.equal(result.total, 100000);
      assert.equal(result.freshness?.state, 'fresh');
      assert.deepEqual(result.counts, expectedCounts);
      assert.equal(result.rows.length, 25);
      assert(result.rows.every(r => r.issues === 1 && r.losing === 1 && r.key === hash(r.url)));
    });
    const filtered = await measure('filtered', () => query + '&q=group-1&segment=declining&sort=clicks&page=90', body => {
      const result: PageInventory = JSON.parse(body);
      assert.equal(result.counts.all, 10000);
      assert.equal(result.total, 5000);
      assert.equal(result.rows.length, 25);
      assert(result.rows.every((r,i) => r.url.includes('/group-1/') && r.losing === 1 &&
        (i === 0 || result.rows[i-1]!.clicks! >= r.clicks!)));
    });
    const detail = await measure('detail', i => '/' + hash(urlFor(i*4700+1)) + query, (body,i) => {
      const r: PageInvestigation = JSON.parse(body);
      assert.equal(r.page.url, urlFor(i*4700+1));
      assert.equal(r.page.task, 'o' + (i*4700+1));
      assert.equal(r.page.clicks, (i*4700+1)%101);
      assert.equal(r.page.revenue, 1234);
      for (const items of [r.terms, r.answers, r.issues, r.sources, r.events, r.searches]) assert.equal(items.length, 1);
    });

    // New evidence while users keep reading: one audit for a new URL bumps the tenant epoch.
    // Every response must be either the previous committed snapshot (stale, exact old counts)
    // or the rebuilt one (fresh, exact new counts); never a mixture, never a blocked request.
    await db.execute(sql`INSERT INTO page_audits (id,tenant_id,project_id,url,final_url,status_code,content_hash,
      response_time_ms,title,readiness_score,defects,data_origin,fetched_at)
      VALUES ('a_new',${tenant},'bench','https://inventory.example/group-0/new-page','https://inventory.example/group-0/new-page',
      200,'new',100,'New page',70,'[]'::jsonb,'imported',now())`);
    const newCounts = { ...expectedCounts, all: 100001, unreviewed: 0 };
    const rebuildStart = performance.now();
    const during: Array<{ ms: number; state: string; status: number }> = [];
    let rebuiltMs: number | null = null;
    while (rebuiltMs === null && performance.now() - rebuildStart < 120_000) {
      const batch = await Promise.all(Array.from({ length: 4 }, async () => {
        const t = performance.now();
        const r = await app.inject({ method: 'GET', url: listUrl, headers });
        const ms = performance.now() - t;
        assert.equal(r.statusCode, 200);
        const body: PageInventory = JSON.parse(r.body);
        const state = body.freshness?.state ?? 'fresh';
        if (state === 'stale') assert.deepEqual(body.counts, expectedCounts);
        else {
          assert.equal(state, 'fresh');
          assert.deepEqual(body.counts, newCounts);
        }
        return { ms: round(ms), state, status: r.statusCode };
      }));
      during.push(...batch);
      if (batch.some(b => b.state === 'fresh')) rebuiltMs = round(performance.now() - rebuildStart);
      else await pause(200);
    }
    assert(rebuiltMs !== null, 'snapshot did not become fresh within 120 s');
    const duringSorted = during.map(d => d.ms).sort((a, b) => a - b);
    const pick = (p: number) => duringSorted[Math.ceil(p * duringSorted.length) - 1]!;
    const rebuild = {
      concurrency: 4, requests: during.length, staleServed: during.filter(d => d.state === 'stale').length,
      p50Ms: pick(.5), p95Ms: pick(.95), maxMs: pick(1), freshAfterMs: rebuiltMs, samplesMs: during.map(d => d.ms),
    };
    console.error('during rebuild', { ...rebuild, samplesMs: undefined });
    return { server, data, cold, overview, filtered, detail, rebuild };
  } finally { await app.close(); }
}

const admin = new URL(process.env.OWNVERO_RANK_TEST_PG_ADMIN_URL ?? 'about:blank');
assert(['postgres:', 'postgresql:'].includes(admin.protocol) && ['127.0.0.1', '[::1]', 'localhost'].includes(admin.hostname)
  && !admin.search && !admin.hash, 'Use a loopback OWNVERO_RANK_TEST_PG_ADMIN_URL without query or fragment.');
delete process.env.DATABASE_URL;
delete process.env.DATABASE_URL_UNPOOLED;
const host = { platform: platform(), release: release(), arch: arch(), cpu: cpus()[0]?.model,
  logicalCpus: cpus().length, ramMiB: mib(totalmem()), node: process.version };
const initialRssMiB = mib(process.memoryUsage.rss());
const database = await createTestDatabase({ real: true });
let result;
try {
  assert.equal(database.kind, 'postgres');
  result = await run(database.db);
} finally { await database.close(); }
const peakRssMiB = round(process.resourceUsage().maxRSS / 1024);
console.log(JSON.stringify({ recordedAt: new Date().toISOString(), codeHash, snapshotOptions, host, initialRssMiB, peakRssMiB, ...result }, null, 2));
