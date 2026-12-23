/**
 * Run with pnpm exec tsx scripts/benchmark-inventories.ts and a local
 * OWNVERO_RANK_TEST_PG_ADMIN_URL. Uses a fresh, disposable test DB only.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { arch, cpus, platform, release, totalmem } from 'node:os';
import { performance } from 'node:perf_hooks';
import { buildApiServer } from '../apps/api/src/app.js';
import { createTestDatabase, eq, jobs, projects, sql, type OwnveroRankDb } from '../packages/db/src/index.js';
import { DurableJobQueue } from '../packages/jobs/src/queue.js';
import { runMultiPageSiteCrawl, type CrawlCheckpoint, type SafeFetchResult } from '../packages/search-infra/src/index.js';

const round = (n: number) => Math.round(n * 100) / 100;
const elapsed = (start: number) => round(performance.now() - start);
const mib = (bytes: number) => round(bytes / 2 ** 20);
const projectId = 'inventory';
const termCount = 100_000;
const snapshotsPerTerm = 10;
const urlCount = 100_000;
const samples = 20;

function summary(timings: number[]) {
  const ordered = [...timings].sort((a, b) => a - b);
  const quantile = (p: number) => round(ordered[Math.ceil(ordered.length * p) - 1]!);
  return { n: timings.length, p50Ms: quantile(.5), p95Ms: quantile(.95), maxMs: quantile(1), samplesMs: timings.map(round) };
}

async function populate(db: OwnveroRankDb) {
  const load: Record<string, { count: number; ms: number; rowsPerSecond: number }> = {};
  async function insert(table: string, count: number, write: () => Promise<void>) {
    const start = performance.now();
    await write();
    const ms = elapsed(start);
    load[table] = { count, ms, rowsPerSecond: Math.round(count * 1_000 / ms) };
    console.log(table, load[table]);
  }
  await insert('page_audits', urlCount, async () => {
    await db.execute(sql`
      INSERT INTO page_audits(id, tenant_id, project_id, url, final_url, status_code,
        content_hash, response_time_ms, title, readiness_score, fetched_at, data_origin)
      SELECT 'a' || g, tenant_id, id, page, page, 200, md5(page), 30 + g%100,
        'Fixture ' || g, 50 + g%51, now() - (g%60 + 0.5) * interval '24 hours', 'demo_seed'
      FROM projects CROSS JOIN generate_series(1, ${urlCount}::int) g
      CROSS JOIN LATERAL (SELECT 'https://inventory.example/pages/' || g AS page) urls
      WHERE id = ${projectId}`);
  });
  await insert('keywords', termCount, async () => {
    await db.execute(sql`
      INSERT INTO keywords(id, tenant_id, project_id, term, cluster, intent, target_url,
        monthly_volume, difficulty, current_rank, previous_rank, data_origin)
      SELECT 'k' || g, tenant_id, id, 'fixture term ' || g, 'topic ' || lpad((g%100)::text,2,'0'),
        CASE WHEN (g/100)%4 = 0 THEN 'commercial' ELSE 'informational' END,
        'https://inventory.example/pages/' || g, CASE WHEN g%17 <> 0 THEN (g*79)%20000 END,
        g%101, g%50+1, (g+1)%50+1, 'demo_seed'
      FROM projects CROSS JOIN generate_series(1, ${termCount}::int) g WHERE id = ${projectId}`);
  });
  await insert('rank_snapshots', termCount * snapshotsPerTerm, async () => {
    for (let day = 0; day < snapshotsPerTerm; day++) {
      await db.execute(sql`
        INSERT INTO rank_snapshots(id, tenant_id, project_id, keyword_id, term,
          market, rank, ranked_url, observed_at, data_origin)
        SELECT ${'d' + day + '_'} || id, tenant_id, project_id, id, term,
          market, (current_rank - 1 + ${day}::int)%50+1, target_url,
          now() - ${day}::int * interval '24 hours', 'demo_seed'
        FROM keywords WHERE project_id = ${projectId}`);
    }
  });
  for (const table of ['keywords', 'page_audits', 'rank_snapshots']) {
    await db.execute(sql`ANALYZE ${sql.identifier(table)}`);
  }
  const counts = (await db.execute(sql`
    SELECT (SELECT count(DISTINCT url)::int FROM page_audits) AS urls,
           (SELECT count(*)::int FROM keywords) AS terms,
           count(*)::int AS snapshots, count(DISTINCT observed_at)::int AS dates FROM rank_snapshots`)).rows[0]!;
  assert.deepEqual(counts, { urls: urlCount, terms: termCount, snapshots: termCount * snapshotsPerTerm, dates: snapshotsPerTerm });
  const storage = (await db.execute(sql`
    SELECT relname, pg_total_relation_size(oid)::bigint::text AS bytes
    FROM pg_class WHERE relname IN ('page_audits', 'keywords', 'rank_snapshots') ORDER BY relname`)).rows;
  return { load, counts, storage };
}

async function concurrentJobs(db: OwnveroRankDb, tenantId: string) {
  const queue = new DurableJobQueue(db);
  const workers = 8;
  const perWorker = 20;
  const count = workers * perWorker;
  const start = performance.now();
  const lanes = Array.from({ length: workers }, (_, i) => 'bench-' + i);
  await Promise.all(lanes.map(async lane => {
    for (let i = 0; i < perWorker; i++) {
      const created = await queue.enqueue({
        tenantId, projectId, type: 'bench', payload: {}, idempotencyKey: lane + '-' + i, estimatedCostCents: 2,
      });
      assert.equal(created.deduplicated, false);
    }
  }));
  const enqueueMs = elapsed(start);
  const begin = performance.now();
  const settled = new Set<string>();
  await Promise.all(lanes.map(async lane => {
    for (;;) {
      const job = await queue.claimNext(lane);
      if (!job) return;
      assert(!settled.has(job.id));
      settled.add(job.id);
      assert.equal((await queue.complete(job.id, {}, 1, lane))?.status, 'completed');
    }
  }));
  const drainMs = elapsed(begin);
  const totalMs = elapsed(start);
  assert.equal(settled.size, count);
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
  assert.equal(project!.monthlyReservedCents, 0);
  assert.equal(project!.monthlySpendCents, count);
  return { workers, count, enqueueMs, drainMs, totalMs, settledPerSecond: round(count * 1_000 / totalMs) };
}

// Inject deterministic pages at the crawler boundary. Persist each checkpoint in
// PostgreSQL, expire one lease, reclaim, then resume from the newly read JSONB.
async function recovery(db: OwnveroRankDb, tenantId: string) {
  const queue = new DurableJobQueue(db);
  const seedUrl = 'https://inventory.example/';
  const maxPages = 25;
  const interruptAfter = 10;
  const calls: string[] = [];
  let policyReads = 0;
  async function fetchPage(url: string): Promise<SafeFetchResult> {
    let body: string;
    if (url.endsWith('/robots.txt')) {
      policyReads++;
      body = 'User-agent: *\nAllow: /';
    } else if (url.endsWith('/sitemap.xml')) {
      body = Array.from({ length: maxPages - 1 }, (_, i) => '<loc>' + seedUrl + (i + 1) + '</loc>').join('');
    } else {
      calls.push(url);
      body = '<title>Page ' + url + '</title><h1>Inventory</h1><p>Fixture ' + url + '</p>';
    }
    return { finalUrl: url, body, status: 200, elapsedMs: 0, truncated: false, redirectHops: 0, headers: {} };
  }
  const { job } = await queue.enqueue({
    tenantId, projectId, type: 'site_crawl', idempotencyKey: 'recovery', payload: { seedUrl, maxPages },
  });
  const first = await queue.claimNext('original');
  assert.equal(first?.id, job.id);
  const options = { seedUrl, maxPages, fetchPage, requestDelayMs: 0 };
  await assert.rejects(runMultiPageSiteCrawl({
    ...options,
    onCheckpoint: async crawlCheckpoint => {
      assert(await queue.checkpoint(first!, { crawlCheckpoint }));
      if (crawlCheckpoint.pages.length === interruptAfter) throw new Error('Injected interruption');
    },
  }), /Injected interruption/);
  await db.update(jobs).set({ leaseExpiresAt: new Date(0) }).where(eq(jobs.id, job.id));
  const start = performance.now();
  const second = await queue.claimNext('replacement');
  assert.equal(second?.id, job.id);
  assert.equal(second?.attempts, 2);
  const reclaimMs = elapsed(start);
  assert.equal(await queue.checkpoint(first!), false);
  const resume = second!.result!.crawlCheckpoint as CrawlCheckpoint;
  const checkpointBytes = Buffer.byteLength(JSON.stringify(resume));
  assert.equal(resume.pages.length, interruptAfter);
  const result = await runMultiPageSiteCrawl({
    ...options, resume,
    onCheckpoint: async crawlCheckpoint => { assert(await queue.checkpoint(second!, { crawlCheckpoint })); },
  });
  assert.equal(result.pagesCrawled, maxPages);
  assert.equal(calls.length, maxPages);
  assert.equal(new Set(calls).size, maxPages);
  assert.equal(policyReads, 2);
  assert.equal((await queue.complete(job.id, { pages: result.pagesCrawled }, 0, 'replacement'))?.status, 'completed');
  return { interruptAfter, checkpointBytes, reclaimMs, recoveryMs: elapsed(start), policyReads, distinctPages: new Set(calls).size, pageFetches: calls.length };
}

async function run(db: OwnveroRankDb) {
  const app = await buildApiServer({ db, masterKey: randomBytes(48).toString('base64') });
  try {
    const boot = await app.inject({ method: 'POST', url: '/api/auth/bootstrap', payload: {
      email: 'benchmark@inventory.example', name: 'Test owner', workspaceName: 'Isolated benchmark',
      password: randomBytes(24).toString('hex'),
    } });
    assert.equal(boot.statusCode, 201);
    const tenantId = String(boot.json().memberships[0].tenantId);
    const headers = { cookie: String(boot.headers['set-cookie']).split(';')[0]!, 'x-requested-with': 'ownvero-rank', 'x-ownvero-rank-tenant': tenantId };
    await db.insert(projects).values({
      id: projectId, tenantId, name: 'Synthetic fixture', primaryDomain: 'inventory.example', slug: 'inventory', dataOrigin: 'demo_seed',
    });
    const base = '/api/projects/' + projectId;
    const grid = base + '/research/grid';
    const filtered = { intent: 'commercial', origin: 'demo_seed', q: 'topic 1', page: 90, sort: 'rank_asc' };
    async function read(url: string, payload?: object) {
      const response = await app.inject({ method: payload ? 'POST' : 'GET', url, headers, payload });
      assert.equal(response.statusCode, 200, url + ' returned ' + response.statusCode);
      return response;
    }
    await read(grid, {});
    const inventory = await populate(db);
    const results: Record<string, ReturnType<typeof summary> & { responseBytes: number }> = {};
    async function benchmark(name: string, request: (i: number) => ReturnType<typeof read>, verify: (body: string) => void, n = samples) {
      verify((await request(0)).body);
      const timings: number[] = [];
      let responseBytes = 0;
      for (let i = 1; i <= n; i++) {
        const start = performance.now();
        const response = await request(i);
        timings.push(performance.now() - start);
        responseBytes = Math.max(responseBytes, response.rawPayload.length);
        verify(response.body);
      }
      const result = { ...summary(timings), responseBytes };
      results[name] = result;
      console.log(name, result.p50Ms, result.p95Ms, 'ms');
    }
    await benchmark('grid', () => read(grid, {}), body => {
      const data = JSON.parse(body);
      assert.equal(data.total, termCount);
      assert.equal(data.rows.length, 25);
    });
    await benchmark('filteredGrid', () => read(grid, filtered), body => {
      const data = JSON.parse(body);
      assert.equal(data.page, filtered.page);
      assert.equal(data.total, 2500);
      assert.equal(data.rows.length, 25);
      assert(data.rows.every((r: { cluster: string }) => r.cluster.startsWith('topic 1')));
    });
    await benchmark('filteredExport', () => read(base + '/research/export', filtered), body => {
      assert.equal(body.trimEnd().split('\n').length, 2501);
    }, 4);
    const workspacePath = base + '/overview?view=workspace';
    let workspaceSample;
    await benchmark('workspace', () => read(workspacePath), body => {
      const data = JSON.parse(body);
      assert.equal(data.kpis.keywordCount, termCount);
      assert.equal(data.kpis.auditCount, urlCount);
      assert.equal(data.keywords.length, 200);
      assert.equal(data.audits.length, 100);
      workspaceSample = {
        path: workspacePath, keywordCount: data.kpis.keywordCount, auditCount: data.kpis.auditCount,
        keywordRows: data.keywords.length, auditRows: data.audits.length,
      };
    });
    await benchmark('portfolio', () => read('/api/portfolio?range=30d'), body => {
      const [data] = JSON.parse(body).projects;
      assert.equal(data.current.pages + data.previous.pages, urlCount);
      assert(data.current.pages > 0 && data.previous.pages > 0);
    });
    const detail = (i: number) => read(grid + '/k' + (1 + (i * 7919) % termCount));
    const checkHistory = (body: string) => {
      const history = JSON.parse(body).snapshots as Array<{ observedAt: string }>;
      assert.equal(history.length, snapshotsPerTerm);
      assert(history.every((item, i) => i === 0 || item.observedAt < history[i - 1]!.observedAt));
    };
    await benchmark('rankHistory', detail, checkHistory);
    const size = await db.execute(sql`SELECT pg_relation_size('rank_snapshots_term_idx') AS bytes`);
    const historyIndexBytes = Number(size.rows[0]!.bytes);
    const concurrency = await concurrentJobs(db, tenantId);
    const crawl = await recovery(db, tenantId);
    const server = (await db.execute(sql`
      SELECT current_setting('server_version') AS postgres, current_setting('shared_buffers') AS shared_buffers,
        current_setting('work_mem') AS work_mem, current_setting('fsync') AS fsync,
        current_setting('synchronous_commit') AS synchronous_commit,
        (SELECT array_agg(id ORDER BY id) FROM schema_migrations) AS migrations`)).rows[0];
    return { server, ...inventory, results, workspaceSample, historyIndexBytes, concurrency, crawl };
  } finally {
    await app.close();
  }
}

async function main() {
  const admin = process.env.OWNVERO_RANK_TEST_PG_ADMIN_URL;
  assert(admin, 'Set OWNVERO_RANK_TEST_PG_ADMIN_URL for a local disposable PostgreSQL cluster.');
  const url = new URL(admin);
  assert(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && !url.search, 'Use a loopback URL without parameters.');
  // The production migration URL must never override the disposable database.
  delete process.env.DATABASE_URL_UNPOOLED;
  delete process.env.DATABASE_URL;
  const host = { platform: platform(), release: release(), arch: arch(), cpu: cpus()[0]?.model,
    logicalCpus: cpus().length, ramMiB: mib(totalmem()), node: process.version };
  const initialRssMiB = mib(process.memoryUsage.rss());
  const database = await createTestDatabase({ real: true });
  let measurements;
  try {
    assert.equal(database.kind, 'postgres');
    measurements = await run(database.db);
  } finally {
    await database.close();
  }
  const peakRssMiB = round(process.resourceUsage().maxRSS / 1024);
  const report = { recordedAt: new Date().toISOString(), synthetic: true, host, initialRssMiB, peakRssMiB, ...measurements };
  await writeFile(process.env.OWNVERO_RANK_BENCHMARK_FILE || 'docs/v2/evidence/inventory.json', JSON.stringify(report, null, 2) + '\n');
}

await main();
