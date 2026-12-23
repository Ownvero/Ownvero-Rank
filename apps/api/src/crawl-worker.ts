import { randomUUID } from 'node:crypto';
import { crawlRuns, eq, sql, type OwnveroRankDb } from '@ownvero-rank/db';
import { DurableJobQueue, type JobRow } from '@ownvero-rank/jobs';
import {
  CrawlPolicyError, CrawlRateLimitError, extractSitemapUrls, openCrawlSession, RedirectLoopError,
  type MultiPageCrawlPage, type RobotsPolicySummary,
} from '@ownvero-rank/search-infra';
import { waitForCrawlSlot } from './crawl-slot.js';
import { summarizeCrawl } from './crawl-summary.js';
import { synthesizeAndPersistOpportunities } from './workforce-runtime.js';

type Session = Awaited<ReturnType<typeof openCrawlSession>>;
type Step = { position: string; url: string; kind: 'map' | 'page' };
type Progress = { version: 2; discovered: number; maps: number; pages: number; visited: number };
type Discovery = {
  state: 'checked' | 'blocked' | 'skipped' | 'loop';
  page?: MultiPageCrawlPage;
  pages?: string[];
  maps?: string[];
};

export function checkCrawlHost(seed: string, maxPages: number, project: { primaryDomain: string; additionalDomains: string[] }) {
  if (maxPages <= 25) return;
  const url = new URL(seed);
  const domains = [project.primaryDomain, ...project.additionalDomains];
  if (url.port || !domains.some(d => d.toLowerCase() === url.hostname)) {
    throw new CrawlPolicyError('For more than 25 pages choose a project domain on its standard HTTP or HTTPS port.');
  }
}

// A completed slice is a new claim, not a failed attempt. Keep attempts monotone
// so a second claim by the same worker ID still fences old responses.
export class CrawlYield extends Error {}
export async function continueCrawl(db: OwnveroRankDb, job: JobRow) {
  await db.execute(sql`
    UPDATE jobs SET status = 'queued', run_after = now(), updated_at = now(), error_message = NULL,
      lease_expires_at = NULL, lease_owner = NULL, max_attempts = max_attempts + 1
    WHERE id = ${job.id} AND tenant_id = ${job.tenantId} AND project_id = ${job.projectId}
      AND status = 'running' AND type = 'site_crawl' AND lease_owner = ${job.leaseOwner}
      AND attempts = ${job.attempts} AND lease_expires_at > now()
  `);
  return new DurableJobQueue(db).get(job.tenantId, job.id);
}

function scopedUrls(raw: string[], origin: string) {
  const urls = new Set<string>();
  for (const candidate of raw) {
    if (candidate.length > 2048 || !URL.canParse(candidate, origin)) continue;
    const url = new URL(candidate, origin);
    url.hash = '';
    if (url.origin === origin && !url.username && !url.password && url.href.length <= 2048) urls.add(url.href);
  }
  return [...urls];
}

async function inspect(session: Session, step: Step, maxPages: number): Promise<Discovery> {
  const { seed, origin, signal, fetchResource, auditResponse } = session;
  let response;
  try {
    response = await fetchResource(step.url);
  } catch (err) {
    signal.throwIfAborted();
    if (err instanceof CrawlRateLimitError || (step.kind === 'page' && step.url === seed.href)) throw err;
    return { state: err instanceof CrawlPolicyError ? 'blocked' : err instanceof RedirectLoopError ? 'loop' : 'skipped' };
  }
  const success = response.status >= 200 && response.status < 300;
  if (step.kind === 'map') {
    if (!success) return { state: response.status === 404 ? 'checked' : 'skipped' };
    const parsed = extractSitemapUrls(response.body, Math.min(50_000, maxPages * 2));
    return {
      state: 'checked', pages: scopedUrls(parsed.urls, origin),
      maps: scopedUrls(parsed.nestedSitemaps.slice(0, 100), origin),
    };
  }
  const type = response.headers['content-type'];
  if (success && type && !/^(?:text\/html|application\/xhtml\+xml)\b/i.test(type)) {
    if (step.url === seed.href) throw new CrawlPolicyError('The seed URL did not return HTML.');
    return { state: 'skipped' };
  }
  const page = auditResponse(step.url, response);
  if (Buffer.byteLength(JSON.stringify(page)) > 2_097_152) {
    throw new CrawlPolicyError('One page exceeded the 2 MiB audit record limit.');
  }
  return { state: 'checked', page, pages: page.internalLinks };
}

// Ordered, per-job deduplication. Exclude already known items before taking
// the remaining budget so repeated navigation cannot crowd out new pages.
async function enqueue(tx: OwnveroRankDb, jobId: string, kind: Step['kind'], urls: string[], room: number, sitemap = false) {
  if (!urls.length || room <= 0) return 0;
  const result = await tx.execute(sql`
    INSERT INTO crawl_frontier(job_id, kind, url, in_sitemap)
    SELECT ${jobId}, ${kind}, candidate, ${sitemap}
    FROM jsonb_array_elements_text(${JSON.stringify(urls)}::jsonb) WITH ORDINALITY AS u(candidate, n)
    WHERE NOT EXISTS (
      SELECT 1 FROM crawl_frontier f WHERE f.job_id = ${jobId} AND f.kind = ${kind}
        AND ownvero_rank_page_key(f.url) = ownvero_rank_page_key(candidate) AND f.url = candidate
    )
    ORDER BY n LIMIT ${room} ON CONFLICT DO NOTHING RETURNING 1
  `);
  return result.rows.length;
}

export async function collectCrawl(db: OwnveroRankDb, job: JobRow, target: string, maxPages: number, delay: number, deadlineMs?: number) {
  const controller = new AbortController();
  const duration = Math.max(1, Math.min(45_000, deadlineMs ?? 45_000));
  const stopAt = Date.now() + duration;
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(duration)]);
  const progress = (job.result?.crawlCheckpoint as Progress | undefined) ??
    { version: 2, discovered: 0, maps: 0, pages: 0, visited: 0 };
  if (progress.version !== 2) throw new CrawlPolicyError('Incompatible crawl checkpoint.');
  const start = progress.visited;
  const result = () => ({
    crawlCheckpoint: progress, progress: { pagesCrawled: progress.pages, maxPages },
  });
  async function fence(tx: OwnveroRankDb, save = false) {
    if (!await new DurableJobQueue(tx).checkpoint(job, save ? result() : undefined)) {
      throw new CrawlPolicyError('Crawl cancelled or lease lost.');
    }
  }
  const session = await openCrawlSession({
    seedUrl: target, requestDelayMs: delay,
    pace: async (host, spacing) => {
      try {
        await waitForCrawlSlot(db, host, spacing, signal);
      } catch (err) {
        if (!signal.aborted) controller.abort(err);
        throw err;
      }
    },
    fetchOptions: { signal, beforeRequest: async () => {
      try {
        await fence(db);
      } catch (err) {
        // A database failure is never an optional discovery failure.
        controller.abort(err);
        throw err;
      }
    } },
  });
  const mapLimit = Math.min(100, Math.max(6, Math.ceil(maxPages / 1000)));
  if (!progress.discovered) {
    const maps = session.robots.sitemaps.length ? session.robots.sitemaps : ['/sitemap.xml'];
    await db.transaction(async tx => {
      await fence(tx);
      progress.discovered = await enqueue(tx, job.id, 'page', [session.seed.href], 1);
      progress.maps = await enqueue(tx, job.id, 'map', scopedUrls(maps, session.origin), mapLimit);
      await fence(tx, true);
    });
  }
  // Keep the current request out of the transaction. Persist its outcome,
  // discoveries and progress atomically after confirming the original lease.
  while (progress.pages < maxPages) {
    const rows = await db.execute(sql`
      SELECT position, kind, url FROM crawl_frontier
      WHERE job_id = ${job.id} AND state = 'pending' ORDER BY kind, position LIMIT 1
    `);
    const step = rows.rows[0] as Step | undefined;
    if (!step) break;
    if (progress.visited > start && (progress.visited - start >= 64 + progress.maps || stopAt - Date.now() < 3000)) {
      throw new CrawlYield();
    }
    let discovery;
    try {
      discovery = await inspect(session, step, maxPages);
    } catch (err) {
      // A timeout with durable forward progress may safely replay one in-flight request.
      if (signal.aborted && !controller.signal.aborted && progress.visited > start) throw new CrawlYield();
      throw err;
    }
    await db.transaction(async tx => {
      await fence(tx);
      await tx.execute(sql`
        UPDATE crawl_frontier SET state = ${discovery.state}, audit = ${discovery.page ? JSON.stringify(discovery.page) : null}::jsonb
        WHERE job_id = ${job.id} AND position = ${step.position}
      `);
      progress.discovered += await enqueue(tx, job.id, 'page', discovery.pages ?? [], 3 * maxPages - progress.discovered, step.kind === 'map');
      progress.maps += await enqueue(tx, job.id, 'map', discovery.maps ?? [], mapLimit - progress.maps);
      if (discovery.page) progress.pages++;
      progress.visited++;
      await fence(tx, true);
    });
  }
  return publication(job, target, maxPages, progress, session.robots);
}

function publication(job: JobRow, target: string, maxPages: number, progress: Progress, robots: RobotsPolicySummary) {
  const crawlRunId = 'crawl_' + randomUUID().replaceAll('-', '').slice(0, 16);
  const { tenantId, projectId } = job;
  return {
    result: { crawlRunId, pagesCrawled: progress.pages }, actualCostCents: 0,
    async persist(tx: OwnveroRankDb) {
      const summary = await summarizeCrawl(tx, job.id, target, robots);
      if (summary.pagesCrawled !== progress.pages || !progress.pages) {
        throw new CrawlPolicyError('Stored crawl coverage is incomplete.');
      }
      await tx.insert(crawlRuns).values({
        id: crawlRunId, tenantId, projectId, seedUrl: target, maxPages,
        status: 'completed', dataOrigin: 'live_observed', startedAt: job.startedAt ?? job.createdAt,
        finishedAt: new Date(), pagesDiscovered: progress.discovered, ...summary,
      });
      const unchanged = await tx.execute(sql`
        SELECT count(*)::int AS n FROM crawl_frontier f
        WHERE f.job_id = ${job.id} AND f.audit IS NOT NULL AND f.audit->>'contentHash' = (
          SELECT content_hash FROM page_audits a
          WHERE a.tenant_id = ${tenantId} AND a.project_id = ${projectId}
            AND a.data_origin = 'live_observed' AND ownvero_rank_page_key(a.url) = ownvero_rank_page_key(f.url)
            AND a.url = f.url AND a.fetched_at < (f.audit->>'fetchedAt')::timestamptz
          ORDER BY a.fetched_at DESC, a.id DESC LIMIT 1
        )
      `);
      await tx.update(crawlRuns).set({ pagesUnchanged: Number(unchanged.rows[0]!.n) }).where(eq(crawlRuns.id, crawlRunId));
      await tx.execute(sql`
        INSERT INTO page_audits (
          id, tenant_id, project_id, url, final_url, status_code, content_hash, response_time_ms,
          title, meta_description, canonical_url, meta_robots, word_count, readiness_score,
          structured_data_types, defects, crawl_run_id, fetched_at, internal_links_json, h1_count,
          images_without_alt, data_origin
        )
        SELECT 'audit_' || position::text || '_' || ${crawlRunId}, ${tenantId}, ${projectId}, url, audit->>'finalUrl',
          (audit->>'statusCode')::int, audit->>'contentHash', (audit->>'responseTimeMs')::int,
          audit->>'title', audit->>'metaDescription', audit->>'canonicalUrl', audit->>'metaRobots',
          (audit->>'wordCount')::int, (audit->>'readinessScore')::float, audit->'structuredDataTypes', audit->'defects',
          ${crawlRunId}, (audit->>'fetchedAt')::timestamptz, audit->'internalLinks', jsonb_array_length(audit->'h1s'),
          (audit->>'imagesWithoutAlt')::int, 'live_observed'
        FROM crawl_frontier WHERE job_id = ${job.id} AND audit IS NOT NULL
      `);
      const opps = await tx.transaction(sub => synthesizeAndPersistOpportunities(sub, tenantId, projectId)).catch(() => null);
      return { groupedIssues: summary.groupedIssues.length, opportunitiesGenerated: opps?.length ?? null };
    },
  };
}
