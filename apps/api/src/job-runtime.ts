import crypto from 'node:crypto';
import { checkCrawlHost, collectCrawl, continueCrawl, CrawlYield } from './crawl-worker.js';
import { waitForCrawlSlot } from './crawl-slot.js';
import { credentialScope } from './credential-scope.js';
import {
  and,
  crawlRuns,
  decryptSecret,
  desc,
  encryptedSecrets,
  eq,
  generatedReports,
  inArray,
  opportunities,
  pageAudits,
  projects,
  rankSnapshots,
  revenueEvents,
  tenants,
  visibilityObservations,
  type OwnveroRankDb,
} from '@ownvero-rank/db';
import { assertStandardSerpQuery, dataForSeoLocation, type EngineId, type PageAuditResult, type VisibilityObservation } from '@ownvero-rank/contracts';
import { DurableJobQueue, type JobRow } from '@ownvero-rank/jobs';
import { ENGINE_CAPABILITIES, executeVisibilityProbe, probeAvailability, probeReservationCents, validateProbeTarget, ProviderUnavailableError } from '@ownvero-rank/ai-visibility';
import { type CrawlCheckpoint, CrawlPolicyError, RedirectLoopError, crawlLiveUrl, DataForSeoClient, runMultiPageSiteCrawl, SearchProviderUnavailableError } from '@ownvero-rank/search-infra';
import { buildWhiteLabelHtmlReport } from '@ownvero-rank/content-execution';
import { computeExecutiveSummarySql } from './executive-summary.js';
import { synthesizeAndPersistOpportunities } from './workforce-runtime.js';

export const PROVIDER_KEY_NAMES = ['openai', 'anthropic', 'google', 'perplexity', 'xai', 'dataforseo'] as const;
export type ProviderKeyName = (typeof PROVIDER_KEY_NAMES)[number];
export type ProviderKeys = Partial<Record<ProviderKeyName, string>>;

/** Decrypts the workspace's BYOK provider keys (keyName `api_key`). Plaintext never leaves the process. */
export async function resolveProviderKeys(db: OwnveroRankDb, masterKey: string, tenantId: string, projectId?: string): Promise<ProviderKeys> {
  const rows = await db
    .select()
    .from(encryptedSecrets)
    .where(
      and(
        eq(encryptedSecrets.tenantId, tenantId),
        credentialScope(projectId),
        inArray(encryptedSecrets.provider, [...PROVIDER_KEY_NAMES]),
        eq(encryptedSecrets.keyName, 'api_key'),
      ),
    ).orderBy(desc(encryptedSecrets.projectId)); // PostgreSQL places null (workspace defaults) first.
  const keys: ProviderKeys = {};
  for (const r of rows) {
    try {
      keys[r.provider as ProviderKeyName] = decryptSecret(r, masterKey);
    } catch {
      // A broken project key must not redirect billing to the workspace.
      delete keys[r.provider as ProviderKeyName];
    }
  }
  return keys;
}

/** Upper-bound cost of one grounded probe, used for the budget reservation. */
export const estimateProbeCostCents = probeReservationCents;

export async function persistObservation(db: OwnveroRankDb, tenantId: string, projectId: string, obs: VisibilityObservation) {
  const [saved] = await db
    .insert(visibilityObservations)
    .values({
      id: obs.id,
      tenantId,
      projectId,
      query: obs.query,
      engine: obs.engine,
      collectionMethod: obs.collectionMethod,
      providerVersion: obs.providerVersion,
      market: obs.market,
      language: obs.language,
      dataOrigin: obs.dataOrigin,
      rawResponseText: obs.rawResponseText,
      mentioned: obs.brandDetection.mentioned,
      recommended: obs.brandDetection.recommended,
      cited: obs.citations.some((c) => c.belongsToBrand),
      sentiment: obs.brandDetection.sentiment,
      sentimentScore: obs.brandDetection.sentimentScore,
      positionRank: obs.brandDetection.positionRank,
      brandDetection: obs.brandDetection as unknown as Record<string, unknown>,
      citations: obs.citations as unknown as Array<Record<string, unknown>>,
      costCents: obs.costCents,
      tokensIn: obs.tokensIn,
      tokensOut: obs.tokensOut,
    })
    .returning();
  return saved!;
}

export async function persistAudit(
  db: OwnveroRankDb,
  tenantId: string,
  projectId: string,
  result: PageAuditResult,
  extra?: {
    crawlRunId?: string;
    internalLinks?: string[];
    crawlDepth?: number | null;
    contentSimhash?: string | null;
    hreflangLinks?: Array<{ hreflang: string; href: string }>;
    customExtractions?: Array<{ name: string; kind: string; values: string[]; error?: string }>;
  },
) {
  const [saved] = await db
    .insert(pageAudits)
    .values({
      id: `audit_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
      tenantId,
      projectId,
      url: result.url,
      finalUrl: result.finalUrl,
      statusCode: result.statusCode,
      contentHash: result.contentHash,
      responseTimeMs: result.responseTimeMs,
      title: result.title,
      metaDescription: result.metaDescription,
      canonicalUrl: result.canonicalUrl,
      metaRobots: result.metaRobots,
      wordCount: result.wordCount,
      readinessScore: result.readinessScore,
      structuredDataTypes: result.structuredDataTypes,
      defects: result.defects as Array<Record<string, unknown>>,
      crawlRunId: extra?.crawlRunId ?? null,
      fetchedAt: new Date(result.fetchedAt),
      internalLinksJson: extra?.internalLinks ?? [],
      h1Count: result.h1s.length,
      imagesWithoutAlt: result.imagesWithoutAlt,
      crawlDepth: extra?.crawlDepth ?? null,
      contentSimhash: extra?.contentSimhash ?? null,
      hreflangLinks: extra?.hreflangLinks ?? [],
      customExtractions: extra?.customExtractions ?? [],
      dataOrigin: result.dataOrigin,
    })
    .returning();
  return saved!;
}

/** Failures that will not succeed on retry (and must not keep spending). */
class PermanentJobError extends Error {}

interface HandlerContext {
  db: OwnveroRankDb;
  masterKey: string;
  job: JobRow;
  deadlineMs?: number;
}
type Handler = (ctx: HandlerContext) => Promise<{
  result: Record<string, unknown>;
  actualCostCents: number;
  persist?: (tx: OwnveroRankDb) => Promise<Record<string, unknown>>;
}>;

async function loadProject(db: OwnveroRankDb, job: JobRow) {
  // Tenant comes from the job row, which was written by an authorised request; never from payload.
  const [project] = await db.select().from(projects).where(and(eq(projects.id, job.projectId), eq(projects.tenantId, job.tenantId)));
  if (!project) throw new PermanentJobError('Project no longer exists');
  return project;
}

export const JOB_HANDLERS: Record<string, Handler> = {
  async ai_visibility_probe({ db, masterKey, job }) {
    const project = await loadProject(db, job);
    const { query, engine } = job.payload as { query?: string; engine?: EngineId };
    if (!query || !engine || !ENGINE_CAPABILITIES[engine]) throw new PermanentJobError('Invalid probe payload');
    const apiKeys = await resolveProviderKeys(db, masterKey, job.tenantId, project.id);
    const availability = probeAvailability(engine, apiKeys);
    if (!availability.available) throw new PermanentJobError(availability.reason);
    try { validateProbeTarget(engine, query, project.market); }
    catch { throw new PermanentJobError('Review the market and query before collection.'); }
    if (job.reservedCents < estimateProbeCostCents(engine)) throw new PermanentJobError('Pricing changed. Review and recreate the schedule.');
    if (!await new DurableJobQueue(db).beginCharge(job)) throw new PermanentJobError('Probe reservation unavailable.');
    const obs = await executeVisibilityProbe({
      projectId: project.id,
      query,
      engine,
      market: project.market,
      language: project.language,
      brandName: project.name,
      brandAliases: project.brandAliases,
      brandDomains: [project.primaryDomain, ...project.additionalDomains],
      competitors: project.competitors,
      apiKeys,
    });
    return {
      result: { billing: obs.billing }, actualCostCents: obs.costCents,
      async persist(tx) {
        const saved = await persistObservation(tx, job.tenantId, project.id, obs);
        return { observationId: saved.id };
      },
    };
  },

  async site_audit({ db, job }) {
    const project = await loadProject(db, job);
    const { url } = job.payload as { url?: string };
    if (!url) throw new PermanentJobError('Invalid audit payload');
    const result = await crawlLiveUrl(url);
    const saved = await persistAudit(db, job.tenantId, project.id, result);
    return { result: { auditId: saved.id, readinessScore: saved.readinessScore }, actualCostCents: 0 };
  },

  async site_crawl({ db, job, deadlineMs }) {
    const project = await loadProject(db, job);
    const { seedUrl, maxPages = 12, requestDelayMs = 250 } =
      job.payload as { seedUrl?: string; maxPages?: number; requestDelayMs?: number };
    if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 100_000) throw new PermanentJobError('Invalid crawl size');
    if (!Number.isInteger(requestDelayMs) || requestDelayMs < 100 || requestDelayMs > 2000) throw new PermanentJobError('Invalid crawl spacing');
    const target = seedUrl || `https://${project.primaryDomain}/`;
    checkCrawlHost(target, maxPages, project);
    // Drain pre-upgrade v1 checkpoints with their original representation.
    // All newly claimed jobs use the indexed frontier, including small runs.
    if ((job.result?.crawlCheckpoint as CrawlCheckpoint | undefined)?.version !== 1) {
      return collectCrawl(db, job, target, maxPages, requestDelayMs, deadlineMs);
    }
    const queue = new DurableJobQueue(db);
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(Math.max(1, Math.min(45_000, deadlineMs ?? 45_000)))]);
    const save = async (snapshot?: CrawlCheckpoint) => {
      signal.throwIfAborted();
      const result = snapshot && {
        progress: { pagesCrawled: snapshot.pages.length, maxPages },
        crawlCheckpoint: snapshot,
      };
      try {
        if (result && Buffer.byteLength(JSON.stringify(result)) > 2_097_152) {
          throw new PermanentJobError('Crawl checkpoint exceeds 2 MiB. Reduce the page limit.');
        }
        if (!await queue.checkpoint(job, result)) throw new PermanentJobError('Crawl cancelled or lease lost.');
      } catch (err) {
        // The crawler may skip optional resources. A lost lease must stop the whole run.
        controller.abort(err);
        throw err;
      }
    };
    const crawl = await runMultiPageSiteCrawl({
      seedUrl: target,
      maxPages,
      requestDelayMs,
      pace: async (host, delay) => {
        try {
          await waitForCrawlSlot(db, host, delay, signal);
        } catch (err) {
          controller.abort(err);
          throw err;
        }
      },
      fetchOptions: { beforeRequest: () => save(), signal },
      resume: job.result?.crawlCheckpoint as CrawlCheckpoint | undefined,
      onCheckpoint: save,
    });
    const runId = `crawl_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

    // Commit the finished run, page history and settlement together. Cancellation
    // and takeover race on the same job row; neither can publish a partial run.
    return {
      actualCostCents: 0,
      result: { crawlRunId: runId, pagesCrawled: crawl.pagesCrawled, groupedIssues: crawl.groupedIssues.length },
      async persist(tx: OwnveroRankDb) {
        const prior = await tx
          .selectDistinctOn([pageAudits.url], { url: pageAudits.url, hash: pageAudits.contentHash })
          .from(pageAudits)
          .where(and(eq(pageAudits.tenantId, job.tenantId), eq(pageAudits.projectId, project.id),
            inArray(pageAudits.url, crawl.pages.map((page) => page.url))))
          .orderBy(pageAudits.url, desc(pageAudits.fetchedAt));
        const hashes = new Map(prior.map((p) => [p.url, p.hash]));
        await tx.insert(crawlRuns).values({
          id: runId,
          tenantId: job.tenantId,
          projectId: project.id,
          seedUrl: target,
          status: 'completed',
          maxPages,
          pagesDiscovered: crawl.pagesDiscovered,
          pagesCrawled: crawl.pagesCrawled,
          pagesUnchanged: crawl.pages.filter((p) => hashes.get(p.url) === p.contentHash).length,
          totalDefects: crawl.groupedIssues.reduce((s, i) => s + i.affectedCount, 0),
          orphanUrls: crawl.orphanUrls,
          robotsSummary: crawl.robots as unknown as Record<string, unknown>,
          groupedIssues: crawl.groupedIssues as unknown as Array<Record<string, unknown>>,
          avgReadinessScore: crawl.avgReadinessScore,
          dataOrigin: 'live_observed',
          startedAt: job.startedAt ?? job.createdAt,
          finishedAt: new Date(),
        });
        for (const p of crawl.pages) {
          await persistAudit(tx, job.tenantId, project.id, p, { crawlRunId: runId, internalLinks: p.internalLinks });
        }
        const opps = await tx.transaction((sub) => synthesizeAndPersistOpportunities(sub, job.tenantId, project.id))
          .catch(() => null);
        return { opportunitiesGenerated: opps?.length ?? null };
      },
    };
  },

  async rank_check({ db, masterKey, job }) {
    const project = await loadProject(db, job);
    const { term, engine } = job.payload as { term?: string; engine?: 'google' | 'bing' };
    if (!term?.trim()) throw new PermanentJobError('Invalid rank_check payload: term required');
    const keys = await resolveProviderKeys(db, masterKey, job.tenantId, project.id);
    const client = new DataForSeoClient(keys.dataforseo);
    try { assertStandardSerpQuery(term); dataForSeoLocation(project.market); }
    catch { throw new PermanentJobError('Review the market and query before collection.'); }
    if (job.reservedCents < 15 || !await new DurableJobQueue(db).beginCharge(job)) {
      throw new PermanentJobError('Rank check reservation unavailable.');
    }
    const serp = await client.analyzeSerp({
      term: term.trim(),
      market: project.market,
      language: project.language,
      brandDomains: [project.primaryDomain, ...project.additionalDomains],
      engine: engine ?? 'google',
    });
    const snapId = `rs_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
    return {
      result: { snapshotId: snapId, rank: serp.brandRank }, actualCostCents: serp.costCents,
      async persist(tx) {
        await tx.insert(rankSnapshots).values({
          id: snapId,
          tenantId: job.tenantId,
          projectId: project.id,
          term: serp.term,
          engine: engine === 'bing' ? 'bing_organic' : 'google_organic',
          market: serp.market,
          rank: serp.brandRank,
          rankedUrl: serp.brandUrl,
          aiOverviewPresent: serp.aiOverviewPresent,
          serpFeatures: serp.serpFeatures,
          topResults: serp.organicResults as unknown as Array<Record<string, unknown>>,
          dataOrigin: 'live_observed',
        });
        return {};
      },
    };
  },

  async report_generate({ db, job }) {
    const project = await loadProject(db, job);
    const [tenantRow, crawlRows, summary] = await Promise.all([
      db.select().from(tenants).where(eq(tenants.id, job.tenantId)).then((r) => r[0]),
      db.select().from(crawlRuns).where(and(eq(crawlRuns.tenantId, job.tenantId), eq(crawlRuns.projectId, project.id))).orderBy(desc(crawlRuns.startedAt)).limit(1),
      computeExecutiveSummarySql(db, job.tenantId, project),
    ]);
    const html = buildWhiteLabelHtmlReport({
      brand: tenantRow?.whiteLabelBrand ?? null,
      projectName: project.name,
      primaryDomain: project.primaryDomain,
      market: project.market,
      currency: summary.currency,
      evidenceOrigin: summary.evidenceOrigin,
      revenueEvents: summary.revenueEvents,
      kpis: summary.kpis,
      crawlOrigin: crawlRows[0]?.dataOrigin,
      topOpportunities: summary.topOpportunities,
      groupedIssues: ((crawlRows[0]?.groupedIssues as Array<{ code: string; severity: string; affectedCount: number; recommendation: string }>) ?? []).slice(0, 12),
    });
    const repId = `rep_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
    await db.insert(generatedReports).values({
      id: repId,
      tenantId: job.tenantId,
      projectId: project.id,
      reportType: 'scheduled_executive',
      format: 'html',
      title: `${project.name} — Scheduled Executive Report`,
      payloadText: html,
      createdBy: 'system:scheduler',
    });
    return { result: { reportId: repId }, actualCostCents: 0 };
  },
};

export const JOB_TYPES = Object.keys(JOB_HANDLERS);

function isPermanent(err: unknown): boolean {
  if (err instanceof CrawlPolicyError || err instanceof RedirectLoopError || err instanceof PermanentJobError || err instanceof ProviderUnavailableError || err instanceof SearchProviderUnavailableError) return true;
  const msg = err instanceof Error ? err.message : '';
  return /SSRF_BLOCKED|HTTP 40[0134]/.test(msg);
}

/** Runs a job this worker has already claimed, then settles it exactly once. */
export async function runClaimedJob(db: OwnveroRankDb, queue: DurableJobQueue, masterKey: string, job: JobRow, workerId: string, deadlineMs?: number): Promise<JobRow | null> {
  if (workerId !== job.leaseOwner) return null;
  const handler = JOB_HANDLERS[job.type];
  if (!handler) return queue.fail(job.id, `No handler for job type ${job.type}`, { workerId, retryable: false });
  const [tenantStatus] = await db.select({ suspendedAt: tenants.emergencySuspendedAt }).from(tenants).where(eq(tenants.id, job.tenantId));
  if (tenantStatus?.suspendedAt) {
    return queue.fail(job.id, 'TENANT_SUSPENDED: Workspace operations are under emergency suspension.', { workerId, retryable: false });
  }
  try {
    const { result, actualCostCents, persist } = await handler({ db, masterKey, job, deadlineMs });
    if (persist) {
      return await db.transaction(async (tx) => {
        const locked = new DurableJobQueue(tx);
        if (!await locked.checkpoint(job)) return locked.get(job.tenantId, job.id);
        const details = await persist(tx);
        return locked.complete(job.id, { ...result, ...details }, actualCostCents, workerId);
      });
    }
    return await queue.complete(job.id, result, actualCostCents, workerId);
  } catch (err) {
    if (err instanceof CrawlYield && job.type === 'site_crawl') return continueCrawl(db, job);
    // Database driver errors may contain SQL parameters, including crawl state.
    // Only expose known, non-sensitive crawl errors in the tenant-visible queue.
    let message = err instanceof Error ? err.message : String(err);
    if (job.type === 'site_crawl' && !(err instanceof CrawlPolicyError || err instanceof RedirectLoopError || err instanceof PermanentJobError)) {
      if (message.includes('SSRF_BLOCKED')) message = 'Crawl rejected by the outbound network policy.';
      else if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) message = 'Crawl reached the time limit.';
      else if (!message.startsWith('Unable to verify robots.txt')) message = 'The worker could not fetch or save this crawl.';
    }
    return queue.fail(job.id, message, { workerId, attempt: job.attempts, retryable: !isPermanent(err) });
  }
}

/**
 * Bounded drain: enqueues due schedules, then processes jobs until the deadline or limit.
 * Safe to run concurrently from many workers / cron invocations.
 */
export async function drainQueue(opts: {
  db: OwnveroRankDb;
  masterKey: string;
  workerId: string;
  deadlineMs: number;
  maxJobs?: number;
}): Promise<{ schedulesEnqueued: number; processed: number; completed: number; failed: number }> {
  const queue = new DurableJobQueue(opts.db);
  const started = Date.now();
  const { enqueued } = await queue.enqueueDueSchedules();
  let processed = 0;
  let completed = 0;
  let failed = 0;
  while (Date.now() - started < opts.deadlineMs && processed < (opts.maxJobs ?? 25)) {
    const job = await queue.claimNext(opts.workerId, 120_000, JOB_TYPES);
    if (!job) break;
    const done = await runClaimedJob(opts.db, queue, opts.masterKey, job, opts.workerId, started + opts.deadlineMs - Date.now());
    processed += 1;
    if (done?.status === 'completed') completed += 1;
    else if (done?.status === 'failed') failed += 1;
  }
  return { schedulesEnqueued: enqueued, processed, completed, failed };
}
