import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { and, crawlRuns, desc, eq, pageAudits, projects, type OwnveroRankDb } from '@ownvero-rank/db';
import {
  computeCrawlLinkDepth,
  crawlRenderedPage,
  diffSourceVsRenderedHtml,
  findNearDuplicatePairs,
  runCustomExtractions,
  validateReciprocalHreflang,
  type CustomExtractionRule,
  type HreflangLink,
} from '@ownvero-rank/search-infra';
import { buildCsvExport } from '@ownvero-rank/content-execution';
import { httpError, requirePermission } from './auth.js';
import { workbook, workbookMime } from './workbook.js';

export function registerTechnicalDepthRoutes(app: FastifyInstance, db: OwnveroRankDb) {
  // 1. Custom extraction (CSS, safe XPath subset, bounded safe regex)
  app.post('/api/projects/:projectId/audits/extract', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const [project] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.tenantId, req.tenantCtx.tenantId)));
    if (!project) throw httpError(404, 'Project not found.');

    const body = (req.body ?? {}) as {
      html?: string;
      auditId?: string;
      rules?: CustomExtractionRule[];
    };
    if (typeof body.html !== 'string' || !body.html.trim()) {
      throw httpError(400, 'html payload is required for custom extraction.');
    }
    if (body.html.length > 2 * 1024 * 1024) {
      throw httpError(413, 'HTML payload exceeds 2 MiB extraction limit.');
    }
    if (!Array.isArray(body.rules) || body.rules.length === 0 || body.rules.length > 20) {
      throw httpError(400, 'Provide between 1 and 20 extraction rules.');
    }

    const extractions = runCustomExtractions(body.html, body.rules);

    if (body.auditId) {
      await db
        .update(pageAudits)
        .set({
          customExtractions: extractions.map((e) => ({
            name: e.name,
            kind: e.kind,
            values: e.values,
            ...(e.error ? { error: e.error } : {}),
          })),
        })
        .where(
          and(
            eq(pageAudits.id, body.auditId),
            eq(pageAudits.tenantId, req.tenantCtx.tenantId),
            eq(pageAudits.projectId, projectId),
          ),
        );
    }

    return reply.send({ extractions });
  });

  // 2. Source HTML vs Rendered DOM Diff
  app.post('/api/projects/:projectId/audits/compare-rendered', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const [project] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.tenantId, req.tenantCtx.tenantId)));
    if (!project) throw httpError(404, 'Project not found.');

    const body = (req.body ?? {}) as {
      url?: string;
      sourceHtml?: string;
      renderedHtml?: string;
      auditId?: string;
    };
    if (!body.url?.trim() || typeof body.sourceHtml !== 'string' || typeof body.renderedHtml !== 'string') {
      throw httpError(400, 'url, sourceHtml, and renderedHtml are required.');
    }
    if (body.sourceHtml.length > 2 * 1024 * 1024 || body.renderedHtml.length > 2 * 1024 * 1024) {
      throw httpError(413, 'HTML snapshots must not exceed 2 MiB each.');
    }

    const diff = diffSourceVsRenderedHtml(body.url.trim(), body.sourceHtml, body.renderedHtml);
    if (body.auditId) {
      await db
        .update(pageAudits)
        .set({ renderedDiff: diff as unknown as Record<string, unknown> })
        .where(
          and(
            eq(pageAudits.id, body.auditId),
            eq(pageAudits.tenantId, req.tenantCtx.tenantId),
            eq(pageAudits.projectId, projectId),
          ),
        );
    }
    return reply.send({ diff });
  });

  // 3. Crawl Architecture: BFS link depth, reciprocal hreflang, and SimHash near-duplicates
  app.get('/api/projects/:projectId/crawls/:crawlId/architecture', async (req) => {
    requirePermission(req, 'workspace:read');
    const { projectId, crawlId } = req.params as { projectId: string; crawlId: string };
    const [crawl] = await db
      .select()
      .from(crawlRuns)
      .where(
        and(
          eq(crawlRuns.id, crawlId),
          eq(crawlRuns.tenantId, req.tenantCtx.tenantId),
          eq(crawlRuns.projectId, projectId),
        ),
      );
    if (!crawl) throw httpError(404, 'Crawl run not found.');

    const pages = await db
      .select({
        url: pageAudits.url,
        canonicalUrl: pageAudits.canonicalUrl,
        contentHash: pageAudits.contentHash,
        wordCount: pageAudits.wordCount,
        contentSimhash: pageAudits.contentSimhash,
        hreflangLinks: pageAudits.hreflangLinks,
        internalLinksJson: pageAudits.internalLinksJson,
      })
      .from(pageAudits)
      .where(
        and(
          eq(pageAudits.tenantId, req.tenantCtx.tenantId),
          eq(pageAudits.projectId, projectId),
          eq(pageAudits.crawlRunId, crawlId),
        ),
      )
      .orderBy(desc(pageAudits.fetchedAt))
      .limit(5000);

    const linkDepth = computeCrawlLinkDepth(
      crawl.seedUrl,
      pages.map((p) => ({ url: p.url, internalLinks: p.internalLinksJson ?? [] })),
    );

    const hreflangReport = validateReciprocalHreflang(
      pages.map((p) => ({
        url: p.url,
        canonicalUrl: p.canonicalUrl,
        hreflangLinks: (p.hreflangLinks ?? []).map((h) => ({
          hreflang: h.hreflang,
          href: h.href,
          source: 'html' as const,
          validCode: /^(?:x-default|[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|\d{3}))?)$/i.test(h.hreflang) && !h.hreflang.includes('_'),
        })) as HreflangLink[],
      })),
    );

    const nearDuplicates = findNearDuplicatePairs(
      pages
        .filter((p) => Boolean(p.contentSimhash))
        .map((p) => ({
          url: p.url,
          contentHash: p.contentHash,
          simhash: p.contentSimhash!,
          wordCount: p.wordCount,
        })),
    );

    return {
      crawlId,
      seedUrl: crawl.seedUrl,
      inspectedPages: pages.length,
      linkDepth,
      hreflangReport,
      nearDuplicates,
    };
  });

  // 4. Full site-check issue membership export (CSV or XLSX — uncapped beyond the 20 UI samples)
  app.get('/api/projects/:projectId/crawls/:crawlId/issues/export', async (req, reply) => {
    requirePermission(req, 'workspace:read');
    const { projectId, crawlId } = req.params as { projectId: string; crawlId: string };
    const format = (req.query as { format?: string }).format === 'xlsx' ? 'xlsx' : 'csv';
    const [crawl] = await db
      .select()
      .from(crawlRuns)
      .where(
        and(
          eq(crawlRuns.id, crawlId),
          eq(crawlRuns.tenantId, req.tenantCtx.tenantId),
          eq(crawlRuns.projectId, projectId),
        ),
      );
    if (!crawl) throw httpError(404, 'Crawl run not found.');

    const audits = await db
      .select({
        id: pageAudits.id,
        url: pageAudits.url,
        finalUrl: pageAudits.finalUrl,
        statusCode: pageAudits.statusCode,
        readinessScore: pageAudits.readinessScore,
        defects: pageAudits.defects,
        fetchedAt: pageAudits.fetchedAt,
      })
      .from(pageAudits)
      .where(
        and(
          eq(pageAudits.tenantId, req.tenantCtx.tenantId),
          eq(pageAudits.projectId, projectId),
          eq(pageAudits.crawlRunId, crawlId),
        ),
      )
      .limit(10_000);

    const headers = ['Issue Code', 'Severity', 'Category', 'URL', 'Final URL', 'HTTP Status', 'Readiness', 'Message', 'Evidence', 'Audit ID', 'Recorded At'];
    const rows: unknown[][] = [];
    for (const a of audits) {
      for (const raw of a.defects ?? []) {
        const d = raw as Record<string, unknown>;
        rows.push([
          String(d.code ?? ''),
          String(d.severity ?? ''),
          String(d.category ?? ''),
          a.url,
          a.finalUrl,
          a.statusCode,
          a.readinessScore,
          String(d.message ?? ''),
          String(d.evidence ?? ''),
          a.id,
          a.fetchedAt.toISOString(),
        ]);
      }
    }

    reply.header('Cache-Control', 'private, no-store');
    if (format === 'xlsx') {
      const buf = await workbook(`Ownvero Rank Crawl Issues · ${crawlId}`, headers, rows.slice(0, 10_000));
      return reply
        .type(workbookMime)
        .header('Content-Disposition', `attachment; filename="crawl-issues-${crawlId}.xlsx"`)
        .send(buf);
    }
    const csv = buildCsvExport(headers, rows);
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="crawl-issues-${crawlId}.csv"`)
      .send(csv);
  });

  // 5. Isolated JavaScript Browser Crawl (CDP Fetch subrequest scope, SSRF, resource limits, persisted audit)
  app.post('/api/projects/:projectId/audits/render-crawl', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const [project] = await db
      .select({ id: projects.id, primaryDomain: projects.primaryDomain, additionalDomains: projects.additionalDomains })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.tenantId, req.tenantCtx.tenantId)));
    if (!project) throw httpError(404, 'Project not found.');

    const body = (req.body ?? {}) as {
      url?: string;
      subrequestScope?: 'same_origin' | 'allowlist';
      allowedOrigins?: string[];
      maxSubrequests?: number;
      timeoutMs?: number;
      settleMs?: number;
      blockHeavyResources?: boolean;
      extractionRules?: CustomExtractionRule[];
    };
    const rawUrl = (body.url ?? '').trim();
    if (!rawUrl || !URL.canParse(rawUrl)) {
      throw httpError(400, 'A valid http(s) url is required for isolated browser rendering.');
    }

    const allowLoopback = process.env.OWNVERO_RANK_ALLOW_LOOPBACK_RENDER_FOR_TESTS === '1';
    let rendered;
    try {
      rendered = await crawlRenderedPage(rawUrl, {
        subrequestScope: body.subrequestScope === 'allowlist' ? 'allowlist' : 'same_origin',
        allowedOrigins: Array.isArray(body.allowedOrigins) ? body.allowedOrigins.slice(0, 10) : [],
        maxSubrequests: typeof body.maxSubrequests === 'number' ? body.maxSubrequests : 40,
        timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : 15_000,
        settleMs: typeof body.settleMs === 'number' ? body.settleMs : 400,
        blockHeavyResources: body.blockHeavyResources !== false,
        extractionRules: Array.isArray(body.extractionRules) ? body.extractionRules.slice(0, 20) : undefined,
        allowLoopbackForTests: allowLoopback,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Isolated browser render failed.';
      if (msg.startsWith('RENDERED_CRAWL_BLOCKED:')) throw httpError(403, msg);
      if (msg.startsWith('RENDERED_CRAWLER_UNAVAILABLE:')) throw httpError(503, msg);
      throw httpError(422, msg);
    }

    const auditId = `aud_${crypto.randomUUID()}`;
    await db.insert(pageAudits).values({
      id: auditId,
      tenantId: req.tenantCtx.tenantId,
      projectId,
      url: rendered.url,
      finalUrl: rendered.finalUrl,
      statusCode: rendered.statusCode,
      contentHash: rendered.audit.contentHash,
      responseTimeMs: rendered.elapsedMs,
      title: rendered.audit.title,
      metaDescription: rendered.audit.metaDescription,
      canonicalUrl: rendered.audit.canonicalUrl,
      metaRobots: rendered.audit.metaRobots,
      wordCount: rendered.audit.wordCount,
      readinessScore: rendered.audit.readinessScore,
      structuredDataTypes: rendered.audit.structuredDataTypes,
      defects: rendered.audit.defects as unknown as Array<Record<string, unknown>>,
      contentSimhash: rendered.contentSimhash,
      hreflangLinks: rendered.hreflangLinks.map((h) => ({ hreflang: h.hreflang, href: h.href })),
      customExtractions: rendered.customExtractions.map((e) => ({
        name: e.name,
        kind: e.kind,
        values: e.values,
        ...(e.error ? { error: e.error } : {}),
      })),
      renderedDiff: {
        ...rendered.renderedDiff,
        browserVersion: rendered.browserVersion,
        allowedSubrequestCount: rendered.allowedSubrequests.length,
        blockedSubrequests: rendered.blockedSubrequests.slice(0, 100),
        consoleErrors: rendered.consoleErrors.slice(0, 50),
      } as unknown as Record<string, unknown>,
      dataOrigin: 'live_observed',
    });

    return reply.code(201).send({
      auditId,
      url: rendered.url,
      finalUrl: rendered.finalUrl,
      statusCode: rendered.statusCode,
      elapsedMs: rendered.elapsedMs,
      browserVersion: rendered.browserVersion,
      readinessScore: rendered.audit.readinessScore,
      title: rendered.audit.title,
      wordCount: rendered.audit.wordCount,
      structuredDataTypes: rendered.audit.structuredDataTypes,
      defects: rendered.audit.defects,
      renderedDiff: rendered.renderedDiff,
      customExtractions: rendered.customExtractions,
      allowedSubrequests: rendered.allowedSubrequests,
      blockedSubrequests: rendered.blockedSubrequests,
      consoleErrors: rendered.consoleErrors,
      truncated: rendered.truncated,
    });
  });
}
