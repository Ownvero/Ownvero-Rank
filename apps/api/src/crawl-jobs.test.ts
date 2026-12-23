import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  createTestDatabase, createUser, crawlRuns, eq, jobs, pageAudits, seedDemoWorkspace, sql,
  upsertMembership, type DatabaseHandle,
} from '@ownvero-rank/db';
import { DurableJobQueue, type JobRow } from '@ownvero-rank/jobs';
import { waitForCrawlSlot } from './crawl-slot.js';
import { buildApiServer } from './app.js';
import { runClaimedJob } from './job-runtime.js';

const site = vi.hoisted(() => ({
  paths: [] as string[],
  links: 24,
  beforeReply: async (_path: string) => {},
}));

// Exercise the real crawler, queue and worker. Only the web server and
// request spacing are replaced to make the crash/retry boundary repeatable.
vi.mock('@ownvero-rank/search-infra', async (importOriginal) => {
  const real = await importOriginal<typeof import('@ownvero-rank/search-infra')>();
  const fixture = (params: Parameters<typeof real.runMultiPageSiteCrawl>[0]) => ({
    ...params,
    requestDelayMs: 0,
    fetchPage: async (url: string) => {
      const path = new URL(url).pathname;
      site.paths.push(path);
      await site.beforeReply(path);
      const links = path === '/' ? Array.from({ length: site.links }, (_, i) => `<a href="/p${i + 1}">Guide ${i + 1}</a>`).join('') : '';
      const body = path === '/robots.txt' ? 'User-agent: *\nDisallow: /private'
        : path === '/sitemap.xml' ? '<urlset/>'
        : `<html><head><title>Signal guide ${path}</title></head><body><main>${links}</main></body></html>`;
      return { finalUrl: url, status: 200, headers: {}, body, truncated: false, redirectHops: 0, elapsedMs: 1 };
    },
  });
  return {
    ...real,
    runMultiPageSiteCrawl: (params: Parameters<typeof fixture>[0]) => real.runMultiPageSiteCrawl(fixture(params)),
    openCrawlSession: (params: Parameters<typeof fixture>[0]) => real.openCrawlSession(fixture(params)),
  };
});

describe('durable site crawl', () => {
  const masterKey = randomBytes(48).toString('hex');
  let handle: DatabaseHandle;
  let app: FastifyInstance;
  let queue: DurableJobQueue;
  let tenantId: string;
  let projectId: string;
  let cookie: string;
  let viewerCookie: string;
  const headers = () => ({ cookie, 'x-ownvero-rank-tenant': tenantId, 'x-requested-with': 'ownvero-rank' });
  const enqueue = (payload: Record<string, unknown>, target = projectId, auth = headers()) => app.inject({
    method: 'POST', url: `/api/projects/${target}/crawls/queue`, headers: auth, payload,
  });
  const cancel = (id: string) => app.inject({ method: 'POST', url: `/api/jobs/${id}/cancel`, headers: headers() });
  const results = () => handle.db.select().from(crawlRuns).where(eq(crawlRuns.projectId, projectId));

  beforeAll(async () => {
    handle = await createTestDatabase();
    queue = new DurableJobQueue(handle.db);
    const seeded = await seedDemoWorkspace(handle.db);
    tenantId = seeded.tenantId;
    projectId = seeded.projectIds.drainage;
    app = await buildApiServer({
      db: handle.db, masterKey, onBootstrap: (userId) => upsertMembership(handle.db, tenantId, userId, 'owner'),
    });
    const password = randomBytes(20).toString('hex');
    const bootstrap = await app.inject({
      method: 'POST', url: '/api/auth/bootstrap',
      payload: { email: 'owner@fixture.example', name: 'Owner', password, workspaceName: 'Crawler test' },
    });
    expect(bootstrap.statusCode).toBe(201);
    cookie = String(bootstrap.headers['set-cookie']).split(';')[0]!;
    const viewer = await createUser(handle.db, { email: 'readonly@fixture.example', name: 'Read only', password });
    await upsertMembership(handle.db, tenantId, viewer.id, 'viewer');
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'readonly@fixture.example', password } });
    viewerCookie = String(login.headers['set-cookie']).split(';')[0]!;
  });
  afterAll(async () => {
    await app?.close();
    await handle?.close();
  });
  beforeEach(() => {
    site.paths = [];
    site.links = 24;
    site.beforeReply = async () => {};
  });

  it('serialises host slots across workers, shares aliases and honours cancellation while waiting', async () => {
    const signal = AbortSignal.timeout(5000);
    const first = performance.now();
    const request = (host: string) => waitForCrawlSlot(handle.db, host, 125, signal);
    await Promise.all([request('news.example'), request('NEWS.example.'), request('news.example')]);
    expect(performance.now() - first).toBeGreaterThanOrEqual(240);
    await expect(waitForCrawlSlot(handle.db, 'news.example', 125, AbortSignal.timeout(10))).rejects.toThrow();
    await expect(request('docs.example')).resolves.toBeUndefined();
  });

  it('authorises jobs and schedules, validates scope and budgets, strips untrusted fields and deduplicates', async () => {
    expect((await enqueue({}, projectId, { ...headers(), cookie: viewerCookie })).statusCode).toBe(403);
    expect((await enqueue({}, projectId, { ...headers(), 'x-ownvero-rank-tenant': 'other' })).statusCode).toBe(403);
    expect((await enqueue({}, 'unknown')).statusCode).toBe(404);
    for (const bad of [{ seedUrl: 'http://localhost' }, { maxPages: 100001 }, { maxPages: 100, seedUrl: 'https://unrelated.example/' }, { requestDelayMs: 0 }, { maxPages: 1.1 }]) {
      expect((await enqueue(bad)).statusCode).toBe(400);
    }
    const payload = { idempotencyKey: 'dedup', seedUrl: 'https://harbourline.example/#top', headers: { cookie: 'ignore' }, result: { crawlCheckpoint: {} } };
    const first = await enqueue(payload);
    expect(first.statusCode).toBe(202);
    expect(first.json().job.payload).toEqual({ seedUrl: 'https://harbourline.example/', maxPages: 12, requestDelayMs: 250 });
    expect((await enqueue(payload)).json()).toMatchObject({ deduplicated: true, job: { id: first.json().job.id } });
    expect((await cancel(first.json().job.id)).json().job.status).toBe('cancelled');
    const schedule = await app.inject({
      method: 'POST', url: `/api/projects/${projectId}/schedules`, headers: headers(),
      payload: { type: 'site_crawl', payload, intervalMinutes: 1440 },
    });
    expect(schedule.statusCode).toBe(201);
    expect(schedule.json().schedule.payload).toEqual(first.json().job.payload);
  });

  it('accepts each inventory budget and resumes a large crawl across normal worker turns without using retries', async () => {
    for (const maxPages of [1000, 10000, 100000]) {
      const request = await enqueue({ maxPages });
      expect(request.statusCode).toBe(202);
      expect((await cancel(request.json().job.id)).json().job.status).toBe('cancelled');
    }
    const before = (await results()).length;
    site.links = 110;
    const { job } = (await enqueue({ maxPages: 100 })).json();
    const claim = (worker: string) => queue.claimById(job.id, worker);
    const first = (await claim('start'))!;
    const turn = await runClaimedJob(handle.db, queue, masterKey, first, 'start');
    expect(turn?.status, turn?.errorMessage ?? undefined).toBe('queued');
    expect(turn!.maxAttempts - turn!.attempts).toBe(first.maxAttempts);
    expect(turn?.result?.progress).toMatchObject({ pagesCrawled: 64, maxPages: 100 });
    expect(await results()).toHaveLength(before);
    const next = (await claim('finish'))!;
    const done = await runClaimedJob(handle.db, queue, masterKey, next, 'finish');
    expect(done?.status, done?.errorMessage ?? undefined).toBe('completed');
    expect(done?.result).toMatchObject({ pagesCrawled: 100 });
    expect(await results()).toHaveLength(before + 1);
    const run = (await results()).find(r => r.id === done!.result!.crawlRunId)!;
    expect(run.groupedIssues.find(issue => issue.code === 'H1_MISSING')).toMatchObject({ affectedCount: 100 });
    const pages = await handle.db.select({ url: pageAudits.url }).from(pageAudits).where(eq(pageAudits.crawlRunId, run.id));
    expect(new Set(pages.map(p => p.url)).size).toBe(100);
    expect(site.paths.filter(p => p === '/robots.txt')).toHaveLength(2);
    expect(site.paths).toHaveLength(103);
  });

  it('stops after cancellation during a fetch, clears checkpoints and publishes no partial results', async () => {
    const count = (await results()).length;
    const { job } = (await enqueue({ idempotencyKey: 'cancel' })).json();
    const claimed = (await queue.claimById(job.id, 'cancel-worker'))!;
    site.beforeReply = async (path) => {
      if (path === '/p1') await cancel(job.id);
    };
    const done = await runClaimedJob(handle.db, queue, masterKey, claimed, 'cancel-worker');
    expect(done?.status).toBe('cancelled');
    expect(done?.result).toBeNull();
    expect(site.paths).toEqual(['/robots.txt', '/sitemap.xml', '/', '/p1']);
    expect(await results()).toHaveLength(count);
  });

  it('recovers after loss of a lease, fences stale attempts and commits one 25-page result', async () => {
    const count = (await results()).length;
    const { job } = (await enqueue({ idempotencyKey: 'recovery', maxPages: 25 })).json();
    const claimed = (await queue.claimById(job.id, 'worker'))!;
    let retry: JobRow | null = null;
    let progress: unknown;
    let leaked = true;
    site.beforeReply = async (path) => {
      if (path !== '/p10' || retry) return;
      const list = await app.inject({
        method: 'GET', url: `/api/projects/${projectId}/jobs?type=site_crawl`, headers: headers(),
      });
      const row = list.json().jobs.find((j: JobRow) => j.id === job.id);
      progress = row.result.progress;
      leaked = 'crawlCheckpoint' in row.result;
      await handle.db.update(jobs).set({ leaseExpiresAt: new Date(0) }).where(eq(jobs.id, job.id));
      const expired = await queue.fail(job.id, 'late failure', { workerId: 'worker', retryable: false, attempt: claimed.attempts });
      if (expired?.status !== 'running') throw new Error('Expired lease discarded recoverable work');
      retry = await queue.claimNext('worker', 60_000, ['site_crawl']);
    };
    const stale = await runClaimedJob(handle.db, queue, masterKey, claimed, 'worker');
    expect(progress).toEqual({ pagesCrawled: 10, maxPages: 25 });
    expect(leaked).toBe(false);
    expect(stale).toMatchObject({ attempts: 2, status: 'running', id: job.id });
    expect(await queue.checkpoint(claimed, { progress: {} })).toBe(false);
    expect(await results()).toHaveLength(count);
    const start = performance.now();
    const done = await runClaimedJob(handle.db, queue, masterKey, retry!, 'worker');
    const elapsed = performance.now() - start;
    expect(done?.status, done?.errorMessage ?? undefined).toBe('completed');
    expect(done?.result).toMatchObject({ pagesCrawled: 25 });
    expect(done?.result).not.toHaveProperty('crawlCheckpoint');
    expect(await results()).toHaveLength(count + 1);
    const audits = await handle.db.select().from(pageAudits).where(eq(pageAudits.crawlRunId, String(done!.result!.crawlRunId)));
    expect(new Set(audits.map((a) => a.url)).size).toBe(25);
    expect(site.paths.filter((p) => p === '/robots.txt')).toHaveLength(2);
    expect(site.paths.filter((p) => p === '/')).toHaveLength(1);
    expect(site.paths.filter((p) => p === '/p10')).toHaveLength(2);
    expect(site.paths).toHaveLength(29); // 25 pages + 2 policies + 1 sitemap + 1 interrupted page
    console.log(JSON.stringify({
      workload: 'simulated HTML, 10/25 pages checkpointed', driver: handle.driver,
      resumeAndCommitMs: Math.round(elapsed), processRssMiB: Math.round(process.memoryUsage().rss / 1_048_576),
    }));
  });

  it('rolls back all crawl evidence if the final audit write fails, then retries from the checkpoint', async () => {
    const count = (await results()).length;
    const { job } = (await enqueue({ idempotencyKey: 'rollback', maxPages: 2 })).json();
    const claimed = (await queue.claimById(job.id, 'writer'))!;
    await handle.execRaw("ALTER TABLE page_audits ADD CONSTRAINT qa_write_failure CHECK (url <> 'https://harbourline.example/p1') NOT VALID");
    try {
      const failed = await runClaimedJob(handle.db, queue, masterKey, claimed, 'writer');
      expect(failed?.status).toBe('queued');
      expect(failed?.result?.progress).toMatchObject({ pagesCrawled: 2 });
      expect(await results()).toHaveLength(count);
    } finally {
      await handle.execRaw('ALTER TABLE page_audits DROP CONSTRAINT qa_write_failure');
    }
    const retry = (await queue.claimById(job.id, 'retry'))!;
    const done = await runClaimedJob(handle.db, queue, masterKey, retry, 'retry');
    expect(done?.status, done?.errorMessage ?? undefined).toBe('completed');
    expect(site.paths).toEqual(['/robots.txt', '/sitemap.xml', '/', '/p1', '/robots.txt']);
    expect(await results()).toHaveLength(count + 1);
  });

  // This optional gate measures the final worker turn and evidence retrieval.
  // Seed completed records in SQL to avoid simulating 100,000 real network requests.
  if (process.env.OWNVERO_RANK_CRAWL_SCALE === '1' && process.env.OWNVERO_RANK_TEST_PG_ADMIN_URL) {
    it.each([100, 1000, 10000, 100000])('publishes %i staged URL records and retrieves the last evidence window', async maxPages => {
      const { job } = (await enqueue({ idempotencyKey: 'scale-' + maxPages, maxPages })).json();
      const origin = 'https://harbourline.example/';
      const start = performance.now();
      await handle.db.execute(sql`
        INSERT INTO crawl_frontier(job_id, kind, url, in_sitemap, state, audit)
        SELECT ${job.id}, 'page', url, true, 'checked', jsonb_build_object(
          'url', url, 'finalUrl', url, 'statusCode', CASE WHEN i=1 THEN 404 ELSE 200 END,
          'contentHash', md5(url), 'responseTimeMs', 15, 'title', 'Synthetic fixture ' || i,
          'wordCount', 20, 'readinessScore', 50, 'structuredDataTypes', '[]'::jsonb,
          'defects', jsonb_build_array(jsonb_build_object('code', 'H1_MISSING', 'url', url,
            'category', 'headings', 'severity', 'high', 'evidence', 'Missing H1', 'message', 'Missing heading',
            'recommendation', 'Check the heading')),
          'fetchedAt', now(), 'internalLinks', jsonb_build_array(${origin} || (i-1)::text),
          'h1s', '[]'::jsonb, 'imagesWithoutAlt', 0
        )
        FROM (SELECT i, ${origin} || i::text AS url FROM generate_series(1, ${maxPages - 1}::integer) i) fixture
      `);
      await handle.db.execute(sql`
        INSERT INTO crawl_frontier(job_id, kind, url) VALUES (${job.id}, 'page', ${origin + 'last'})
      `);
      await handle.db.update(jobs).set({ result: {
        crawlCheckpoint: { version: 2, discovered: maxPages, maps: 1, pages: maxPages - 1, visited: maxPages },
        progress: { pagesCrawled: maxPages - 1, maxPages },
      } }).where(eq(jobs.id, job.id));
      const staged = performance.now();
      const claim = (await queue.claimById(job.id, 'scale'))!;
      const done = await runClaimedJob(handle.db, queue, masterKey, claim, 'scale');
      const saved = performance.now();
      expect(done?.status, done?.errorMessage ?? undefined).toBe('completed');
      expect(site.paths).toEqual(['/robots.txt', '/last']);
      const runId = String(done!.result!.crawlRunId);
      const details = await app.inject({
        method: 'GET', headers: headers(),
        url: `/api/projects/${projectId}/website/investigation?crawl=${runId}&page=${maxPages / 50}`,
      });
      const fetched = performance.now();
      expect(details.statusCode).toBe(200);
      const { current, window, audits } = details.json();
      expect(current.pagesCrawled).toBe(maxPages);
      expect(current.groupedIssues).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 'H1_MISSING', affectedCount: maxPages }),
        expect.objectContaining({ code: 'BROKEN_INTERNAL_TARGET', affectedCount: 1 }),
      ]));
      expect(window).toMatchObject({ hasNext: false, size: 50 });
      expect(audits).toHaveLength(50);
      expect((await handle.db.execute(sql`SELECT 1 FROM crawl_frontier WHERE job_id = ${job.id} LIMIT 1`)).rows).toHaveLength(0);
      console.log(JSON.stringify({ workload: 'simulated staged audits and final worker turn', maxPages,
        seedMs: Math.round(staged - start), commitMs: Math.round(saved - staged), lastWindowMs: Math.round(fetched - saved),
        bytes: details.rawPayload.length, rssMiB: Math.round(process.memoryUsage().rss / 1048576) }));
    }, 300_000);
  }
});
