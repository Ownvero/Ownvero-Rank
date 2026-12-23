/** Run with a loopback OWNVERO_RANK_TEST_PG_ADMIN_URL and pnpm exec tsx scripts/benchmark-reports.ts. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { buildApiServer } from '../apps/api/src/app.js';
import { createTestDatabase, seedDemoWorkspace, sql, upsertMembership, type OwnveroRankDb } from '../packages/db/src/index.js';

const formats = ['pdf', 'csv', 'xlsx'] as const;
type Format = typeof formats[number];
const mime = {
  pdf: 'application/pdf',
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

function summary(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const round = (ms: number) => Math.round(ms * 100) / 100;
  const percentile = (p: number) => round(sorted[Math.ceil(p * sorted.length) - 1]!);
  return { n: samples.length, p50Ms: percentile(.5), p95Ms: percentile(.95), maxMs: percentile(1), samplesMs: samples.map(round) };
}

async function run(db: OwnveroRankDb) {
  const server = (await db.execute(sql`SELECT current_database() ~ '^ownvero_rank_t_[0-9a-f]{10}$' AS disposable,
    current_setting('server_version') AS version`)).rows[0]!;
  assert.equal(server.disposable, true);
  const { tenantId, projectIds } = await seedDemoWorkspace(db);
  const project = projectIds.drainage;
  const rows: Record<string, number> = {};
  for (const table of ['keywords', 'page_audits', 'crawl_runs', 'visibility_observations', 'revenue_events', 'opportunities']) {
    const result = await db.execute(sql`SELECT count(*)::int AS n FROM ${sql.identifier(table)}
      WHERE tenant_id = ${tenantId} AND project_id = ${project}`);
    rows[table] = Number(result.rows[0]!.n);
  }
  assert(rows.keywords! > 0);

  const app = await buildApiServer({ db, masterKey: randomBytes(48).toString('base64'),
    onBootstrap: id => upsertMembership(db, tenantId, id, 'owner') });
  try {
    const boot = await app.inject({ method: 'POST', url: '/api/auth/bootstrap', payload: {
      email: 'owner@reports.example', name: 'Owner', workspaceName: 'Other', password: randomBytes(24).toString('hex'),
    } });
    assert.equal(boot.statusCode, 201);
    const headers = { cookie: String(boot.headers['set-cookie']).split(';')[0]!,
      'x-ownvero-rank-tenant': tenantId, 'x-requested-with': 'ownvero-rank' };
    const other = boot.json().memberships.find((m: { tenantId: string }) => m.tenantId !== tenantId)?.tenantId;
    assert(other);

    async function measure(format: Format, concurrency: number) {
      const dataset = format === 'pdf' ? 'executive' : 'keywords';
      const generateMs: number[] = [];
      const downloadMs: number[] = [];
      let maxDownloadBytes = 0;
      async function generate() {
        const start = performance.now();
        const response = await app.inject({ method: 'POST', url: `/api/projects/${project}/reports/generate`,
          headers, payload: { format, dataset } });
        const ms = performance.now() - start;
        assert.equal(response.statusCode, 201);
        const { report, downloadUrl } = response.json();
        assert.equal(report.format, format);
        assert.equal(report.reportType, dataset);
        assert.equal(downloadUrl, `/api/reports/${report.id}/download`);
        return { url: downloadUrl as string, ms };
      }
      async function download({ url }: { url: string }) {
        const start = performance.now();
        const response = await app.inject({ method: 'GET', url, headers });
        const ms = performance.now() - start;
        assert.equal(response.statusCode, 200);
        assert.equal(response.headers['content-type']?.split(';')[0], mime[format]);
        assert.equal(response.headers['cache-control'], 'private, no-store');
        const bytes = response.rawPayload;
        if (format === 'pdf') {
          assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
          assert(bytes.includes('%%EOF'));
        } else if (format === 'xlsx') {
          assert.equal(bytes.readUInt32BE(), 0x504b0304);
          assert(bytes.includes('xl/worksheets/sheet1.xml'));
        } else {
          assert.match(response.body, /^Term,Cluster,Intent,/);
          assert.equal(response.body.trimEnd().split('\n').length, rows.keywords! + 1);
        }
        return { ms, bytes: bytes.length };
      }

      // One unmeasured warm-up batch, then 20 fresh reports and their downloads.
      for (let batch = 0; batch <= 20 / concurrency; batch++) {
        const reports = await Promise.all(Array.from({ length: concurrency }, generate));
        assert.equal(new Set(reports.map(r => r.url)).size, concurrency);
        const files = await Promise.all(reports.map(download));
        if (batch === 0) {
          const url = reports[0]!.url;
          assert.equal((await app.inject({ url })).statusCode, 401);
          assert.equal((await app.inject({ url, headers: { ...headers, 'x-ownvero-rank-tenant': other } })).statusCode, 404);
          continue;
        }
        generateMs.push(...reports.map(r => r.ms));
        downloadMs.push(...files.map(f => f.ms));
        maxDownloadBytes = Math.max(maxDownloadBytes, ...files.map(f => f.bytes));
      }
      return { format, dataset, concurrency, batches: generateMs.length / concurrency,
        generate: summary(generateMs), download: summary(downloadMs), maxDownloadBytes };
    }

    const results = [];
    for (const concurrency of [1, 4]) {
      for (const format of formats) results.push(await measure(format, concurrency));
    }
    return { server, fixture: { source: 'seedDemoWorkspace', project, rows }, results };
  } finally { await app.close(); }
}

const admin = URL.parse(process.env.OWNVERO_RANK_TEST_PG_ADMIN_URL ?? '');
assert(admin && ['postgres:', 'postgresql:'].includes(admin.protocol)
  && ['127.0.0.1', '[::1]', 'localhost'].includes(admin.hostname) && !admin.search && !admin.hash,
  'Use a loopback OWNVERO_RANK_TEST_PG_ADMIN_URL without query or fragment.');
delete process.env.DATABASE_URL;
delete process.env.DATABASE_URL_UNPOOLED;
const database = await createTestDatabase({ real: true });
let result;
try {
  assert.equal(database.kind, 'postgres');
  result = await run(database.db);
} finally { await database.close(); }
console.log(JSON.stringify({ recordedAt: new Date().toISOString(), node: process.version,
  method: 'Fastify inject, one owner session, per-request nearest-rank latency excluding one warm-up batch per case',
  ...result }, null, 2));
