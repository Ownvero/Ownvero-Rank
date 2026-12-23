import type { FastifyInstance } from 'fastify';
import { crawlPreviews } from './crawl-previews.js';
import {
  and, asc, crawlRuns, desc, eq, inArray, isNull, lte, pageAudits, projects, sql, type OwnveroRankDb,
} from '@ownvero-rank/db';
import { httpError, requirePermission } from './auth.js';

const summary = {
  id: crawlRuns.id, seedUrl: crawlRuns.seedUrl, maxPages: crawlRuns.maxPages,
  pagesCrawled: crawlRuns.pagesCrawled, dataOrigin: crawlRuns.dataOrigin,
  startedAt: crawlRuns.startedAt, finishedAt: crawlRuns.finishedAt,
};
const auditFields = {
  id: pageAudits.id, url: pageAudits.url, finalUrl: pageAudits.finalUrl, statusCode: pageAudits.statusCode,
  responseTimeMs: pageAudits.responseTimeMs, fetchedAt: pageAudits.fetchedAt, dataOrigin: pageAudits.dataOrigin,
  title: pageAudits.title, metaDescription: pageAudits.metaDescription, canonicalUrl: pageAudits.canonicalUrl,
  metaRobots: pageAudits.metaRobots, wordCount: pageAudits.wordCount, readinessScore: pageAudits.readinessScore,
  h1Count: pageAudits.h1Count, imagesWithoutAlt: pageAudits.imagesWithoutAlt, crawlRunId: pageAudits.crawlRunId,
  structuredDataTypes: pageAudits.structuredDataTypes, defects: pageAudits.defects,
};

// The original response has no field for missing coverage. Withhold its
// aggregate comparison unless both complete samples are interchangeable.
export async function legacyCrawlDiff(db: OwnveroRankDb, runs: Array<typeof crawlRuns.$inferSelect>) {
  const [latest, prior] = runs;
  if (!latest || !prior || latest.status !== 'completed' || prior.status !== 'completed' ||
      !latest.finishedAt || !prior.finishedAt || latest.finishedAt < latest.startedAt ||
      prior.finishedAt < prior.startedAt || prior.finishedAt > latest.startedAt || prior.startedAt >= latest.startedAt ||
      latest.tenantId !== prior.tenantId || latest.projectId !== prior.projectId ||
      latest.seedUrl !== prior.seedUrl || latest.maxPages !== prior.maxPages || latest.dataOrigin !== prior.dataOrigin ||
      !latest.pagesCrawled || latest.pagesCrawled !== prior.pagesCrawled || latest.pagesCrawled > 50 ||
      latest.robotsSummary?.skippedFetches || prior.robotsSummary?.skippedFetches) return null;
  const members = await db.select({
    run: pageAudits.crawlRunId, url: pageAudits.url, finalUrl: pageAudits.finalUrl, status: pageAudits.statusCode,
    defects: pageAudits.defects,
  }).from(pageAudits).where(and(eq(pageAudits.tenantId, latest.tenantId), eq(pageAudits.projectId, latest.projectId),
    eq(pageAudits.dataOrigin, latest.dataOrigin), inArray(pageAudits.crawlRunId, [latest.id, prior.id]))).limit(101);
  if (members.length !== latest.pagesCrawled * 2 || members.some(m => m.status < 200 || m.status >= 300)) return null;
  const now = new Map(members.filter(m => m.run === latest.id).map(m => [m.url, m.finalUrl]));
  const before = new Map(members.filter(m => m.run === prior.id).map(m => [m.url, m.finalUrl]));
  if (now.size !== latest.pagesCrawled || before.size !== prior.pagesCrawled ||
      [...now].some(([url, finalUrl]) => before.get(url) !== finalUrl)) return null;
  const codes = (run: string) => new Set(members.filter(m => m.run === run)
    .flatMap(m => m.defects.map(d => String(d.code ?? ''))).filter(Boolean));
  const a = codes(latest.id);
  const b = codes(prior.id);
  // A site-level issue may have only a sample URL, so never infer its closure.
  if (latest.groupedIssues.some(i => !a.has(String(i.code))) || prior.groupedIssues.some(i => !b.has(String(i.code)))) return null;
  return {
    resolvedIssueCodes: [...b].filter(code => !a.has(code)),
    newIssueCodes: [...a].filter(code => !b.has(code)),
    readinessDelta: Math.round((latest.avgReadinessScore - prior.avgReadinessScore) * 10) / 10,
  };
}

export function registerWebsiteInvestigation(app: FastifyInstance, db: OwnveroRankDb) {
  const prefix = '/api/projects/:projectId';
  async function scope(tenantId: string, projectId: string) {
    const [project] = await db.select({ id: projects.id }).from(projects)
      .where(and(eq(projects.tenantId, tenantId), eq(projects.id, projectId)));
    if (!project) throw httpError(404, 'Project not found');
    return {
      pages: and(eq(pageAudits.tenantId, tenantId), eq(pageAudits.projectId, projectId)),
      runs: and(eq(crawlRuns.tenantId, tenantId), eq(crawlRuns.projectId, projectId), eq(crawlRuns.status, 'completed'),
        sql`${crawlRuns.finishedAt} >= ${crawlRuns.startedAt}`),
    };
  }

  // Fetch the exact run members. The overview's list is only a recent sample
  // and can contain unrelated manual audits, imports and other crawls.
  app.get<{ Params: { projectId: string }; Querystring: { crawl?: string; baseline?: string; page?: number; url?: string } }>(
    prefix + '/website/investigation', {
      schema: { querystring: { type: 'object', properties: {
        crawl: { type: 'string', minLength: 1, maxLength: 128 },
        baseline: { type: 'string', minLength: 1, maxLength: 128 },
        page: { type: 'integer', minimum: 1, maximum: 4000 },
        url: { type: 'string', maxLength: 256 },
      } } },
    }, async (req, reply) => {
      requirePermission(req, 'workspace:read');
      reply.header('Cache-Control', 'private, no-store');
      const { pages, runs } = await scope(req.tenantCtx.tenantId, req.params.projectId);
      const { crawl, baseline } = req.query;
      const order = [desc(crawlRuns.startedAt), desc(crawlRuns.id)];
      const history = await db.select(summary).from(crawlRuns).where(runs).orderBy(...order).limit(50);
      const selected = crawl ?? history[0]?.id;
      if (!selected && !baseline) return { history, current: null, candidates: [] };
      const [current] = await db.select({
        ...summary, pagesDiscovered: crawlRuns.pagesDiscovered, robotsSummary: crawlRuns.robotsSummary,
        orphanUrls: crawlRuns.orphanUrls, groupedIssues: crawlRuns.groupedIssues,
        avgReadinessScore: crawlRuns.avgReadinessScore,
      }).from(crawlRuns).where(and(runs, eq(crawlRuns.id, selected ?? '')));
      if (!current) throw httpError(404, 'Completed crawl not found for this project.');
      if (!history.some(run => run.id === current.id)) {
        const [older] = await db.select(summary).from(crawlRuns).where(and(runs, eq(crawlRuns.id, current.id)));
        if (older) history.push(older);
      }
      // A later-started job can finish before an older one. Reject overlapping
      // windows as well as different seeds, fetch budgets and evidence origins.
      const sameScope = and(runs, eq(crawlRuns.seedUrl, current.seedUrl),
        eq(crawlRuns.maxPages, current.maxPages), eq(crawlRuns.dataOrigin, current.dataOrigin));
      const earlierThan = (start: Date) => and(sameScope, lte(crawlRuns.finishedAt, start),
        sql`${crawlRuns.startedAt} < ${start.toISOString()}::timestamptz`);
      const candidates = await db.select(summary).from(crawlRuns).where(earlierThan(current.startedAt))
        .orderBy(...order).limit(50);
      const prior = baseline ? candidates.find(run => run.id === baseline) : candidates[0];
      if (baseline && !prior) throw httpError(409, 'Select an earlier crawl with the same seed, page limit and source.');
      const [priorGroups] = prior ? await db.select({ groupedIssues: crawlRuns.groupedIssues }).from(crawlRuns)
        .where(and(sameScope, eq(crawlRuns.id, prior.id))) : [];
      // One earlier sighting distinguishes a returning issue from a first observation.
      const [past] = prior ? await db.select(summary).from(crawlRuns)
        .where(earlierThan(prior.startedAt)).orderBy(...order).limit(1) : [];
      const ids = [current.id, ...(prior ? [prior.id] : []), ...(past ? [past.id] : [])];
      const common = and(pages, eq(pageAudits.dataOrigin, current.dataOrigin));
      const page = req.query.page ?? 1;
      const filter = req.query.url?.trim();
      let window;
      let member;
      if (current.maxPages > 50) {
        // Page the union of current and baseline URLs *before* loading the three
        // observations. A missing page in either run must remain visible and a
        // page boundary must never turn a matching audit into a false absence.
        const urls = await db.selectDistinct({ url: pageAudits.url }).from(pageAudits)
          .where(and(common, inArray(pageAudits.crawlRunId, ids.slice(0, 2)),
            filter ? sql`strpos(lower(${pageAudits.url}), lower(${filter})) > 0` : undefined))
          .orderBy(asc(pageAudits.url)).offset(50 * (page - 1)).limit(51);
        const selected = urls.slice(0, 50).map(item => item.url);
        window = { page, size: selected.length, hasNext: urls.length > 50 };
        member = selected.length ? and(
          inArray(sql`ownvero_rank_page_key(${pageAudits.url})`, selected.map(url => sql`ownvero_rank_page_key(${url})`)),
          inArray(pageAudits.url, selected),
        ) : sql`false`;
      }
      const audits = await db.select(auditFields).from(pageAudits).where(and(
        common, inArray(pageAudits.crawlRunId, ids), member,
      )).orderBy(desc(pageAudits.fetchedAt), desc(pageAudits.id)).limit(151);
      if (audits.length > 150) throw httpError(422, 'The selected crawl has duplicate URL records.');
      return { history, current, candidates, prior: prior ? { ...prior, ...priorGroups } : null, past: past ?? null, audits, window };
    },
  );

  app.get<{ Params: { projectId: string; auditId: string } }>(prefix + '/audits/:auditId/evidence', async (req, reply) => {
    requirePermission(req, 'workspace:read');
    reply.header('Cache-Control', 'private, no-store');
    const { pages } = await scope(req.tenantCtx.tenantId, req.params.projectId);
    const [audit] = await db.select(auditFields).from(pageAudits).where(and(pages, eq(pageAudits.id, req.params.auditId)));
    if (!audit) throw httpError(404, 'Audit not found for this project.');
    // Single-page audits use fewer rules than a multi-page crawl. Keep their
    // verification histories separate, including imported versus fetched HTML.
    const prior = audit.crawlRunId ? [] : await db.select(auditFields).from(pageAudits).where(and(
      pages, isNull(pageAudits.crawlRunId), eq(pageAudits.url, audit.url), eq(pageAudits.dataOrigin, audit.dataOrigin),
      sql`${pageAudits.fetchedAt} < ${audit.fetchedAt.toISOString()}::timestamptz`,
    )).orderBy(desc(pageAudits.fetchedAt), desc(pageAudits.id)).limit(2);
    return { audit, prior, previews: crawlPreviews(audit) };
  });
}
