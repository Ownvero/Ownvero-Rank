import crypto from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  and,
  approvals,
  auditLogs,
  automationTasks,
  backlinks,
  contentDocuments,
  crawlerLogEvents,
  crawlRuns,
  decryptSecret,
  desc,
  encryptedSecrets,
  isNull,
  eq,
  generatedReports,
  keywords,
  sql,
  inArray,
  opportunities,
  pageAudits,
  projects,
  prompts,
  publishConnectors,
  rankSnapshots,
  revenueEvents,
  savedViews,
  tenants,
  visibilityObservations,
  type OwnveroRankDb,
} from '@ownvero-rank/db';
import {
  assertSafeOutboundUrl,
  hasPermission,
  type TenantContext,
} from '@ownvero-rank/contracts';
import { BudgetExceededError, type DurableJobQueue } from '@ownvero-rank/jobs';
import {
  analyzeServerLogs,
  auditHtmlDocument,
  classifyKeywordIntent,
  computeContentGaps,
  crawlLiveUrl,
  DataForSeoClient,
  fetchBingWebmasterQueries,
  fetchGa4SearchTraffic,
  fetchGoogleBusinessProfileMetrics,
  fetchGoogleSearchConsoleQueries,
  fetchLighthouseMetrics,
  importBacklinksFromCsv,
  importKeywordsFromCsv,
  runMultiPageSiteCrawl,
  SearchProviderUnavailableError,
} from '@ownvero-rank/search-infra';
import {
  runAdaptiveVsFixedBenchmark,
  evaluateFactualFidelity,
} from '@ownvero-rank/intelligence';
import {
  buildCsvExport,
  buildWhiteLabelHtmlReport,
  buildWhiteLabelPdfReport,
  EXECUTABLE_WORKFORCE,
  publishViaConnector,
  publicationDestination,
  connectorDestination,
  rollbackViaConnector,
  type ConnectorKind,
  type PublishConnectorConfig,
  type SpecialistAgentId,
} from '@ownvero-rank/content-execution';
import { computeExecutiveSummarySql } from './executive-summary.js';
import { credentialScope, vaultKey } from './credential-scope.js';
import { registerPublicationRecovery } from './publication-recovery.js';
import { workbook, workbookLimit, workbookMime } from './workbook.js';
import { updateOpportunity } from './opportunity-state.js';
import { registerResearchGrid } from './research-grid.js';
import { waitForCrawlSlot } from './crawl-slot.js';
import { legacyCrawlDiff } from './website-investigation.js';
import { assertProjectAccess, httpError, isProjectAllowed, requirePermission } from './auth.js';
import { assertTenantNotSuspended } from './governance.js';
import { persistAudit, resolveProviderKeys } from './job-runtime.js';
import { BillingReviewRequired, runMeteredOperation } from './metered-execution.js';
import { testProviderConnection } from './integration-tester.js';
import {
  executeWorkforceOrchestration,
  generateSubstantiveContentDraft,
  synthesizeAndPersistOpportunities,
} from './workforce-runtime.js';

export interface CompletionRouteDeps {
  db: OwnveroRankDb;
  queue: DurableJobQueue;
  masterKey: string;
  fetchImpl?: typeof fetch;
  recordAudit: (
    ctx: TenantContext,
    action: string,
    resourceType: string,
    resourceId: string,
    metadata?: Record<string, unknown>,
  ) => Promise<void>;
}

const ALL_INTEGRATIONS = [
  { provider: 'openai', name: 'OpenAI (ChatGPT Search)', category: 'ai_visibility', keyName: 'api_key', howTo: 'Paste your OpenAI API key (sk-...) for grounded ChatGPT Search monitoring.' },
  { provider: 'perplexity', name: 'Perplexity Sonar', category: 'ai_visibility', keyName: 'api_key', howTo: 'Paste your Perplexity Sonar API key (pplx-...).' },
  { provider: 'google', name: 'Google Gemini & PageSpeed', category: 'ai_visibility', keyName: 'api_key', howTo: 'Paste your Google AI Studio / PageSpeed API key for Gemini Search Grounding & Lighthouse.' },
  { provider: 'anthropic', name: 'Anthropic Claude', category: 'ai_visibility', keyName: 'api_key', howTo: 'Paste your Anthropic API key (sk-ant-...) for Claude Web Search monitoring.' },
  { provider: 'xai', name: 'xAI Grok Search', category: 'ai_visibility', keyName: 'api_key', howTo: 'Paste your xAI API key for Grok live search visibility.' },
  { provider: 'dataforseo', name: 'DataForSEO (Keywords, SERP, AI Overviews, Backlinks)', category: 'search_intelligence', keyName: 'api_key', howTo: 'Store "login:password" for DataForSEO v3 keyword volumes, SERP rank tracking, AI Overviews, AI Mode, Copilot, and backlinks.' },
  { provider: 'gsc', name: 'Google Search Console', category: 'first_party', keyName: 'oauth_token', howTo: 'Store a Search Console OAuth bearer token (or import GSC CSV exports).' },
  { provider: 'ga4', name: 'Google Analytics 4', category: 'first_party', keyName: 'oauth_token', howTo: 'Store a GA4 Data API OAuth bearer token for organic & AI referral conversion sync.' },
  { provider: 'bing_webmaster', name: 'Bing Webmaster Tools', category: 'first_party', keyName: 'api_key', howTo: 'Store your Bing Webmaster API key for Bing query & crawl telemetry.' },
  { provider: 'gbp', name: 'Google Business Profile', category: 'first_party', keyName: 'oauth_token', howTo: 'Store a GBP Performance API OAuth token for local search impressions & calls.' },
  { provider: 'wordpress', name: 'WordPress REST Publishing', category: 'publishing', keyName: 'api_key', howTo: 'Store "username:application_password" for verified WordPress publish & rollback.' },
  { provider: 'github', name: 'GitHub Pull Request Publishing', category: 'publishing', keyName: 'api_key', howTo: 'Store a fine-grained GitHub PAT with contents & pull_requests write access.' },
  { provider: 'webhook', name: 'Authenticated CMS Webhook', category: 'publishing', keyName: 'signing_secret', howTo: 'Store a shared HMAC-SHA256 signing secret for verified CMS webhook publishing.' },
  { provider: 'ownvero_crm', name: 'Ownvero CRM Revenue Attribution', category: 'first_party', keyName: 'webhook_secret', howTo: 'Store an HMAC-SHA256 webhook secret (or rotate per-project in Reports → Ownvero CRM) for signed revenue attribution.' },
] as const;

const METERED_COSTS = {
  research_keywords: 10,
  research_serp: 15,
  research_domain: 15,
  research_backlinks: 15,
  lighthouse_audit: 2,
} as const;

function mapMeteredError(err: unknown): { code: number; body: Record<string, unknown> } | null {
  if (err instanceof BillingReviewRequired) {
    return { code: 502, body: { code: 'BILLING_REVIEW', jobId: err.jobId, error: err.message } };
  }
  if (err instanceof RangeError) return { code: 400, body: { error: 'Check the market and remove paid search operators from your query.' } };
  if (err instanceof BudgetExceededError) {
    return { code: 402, body: { code: 'BUDGET_EXCEEDED', error: err.message } };
  }
  if (err instanceof SearchProviderUnavailableError) {
    return { code: 424, body: { code: err.code, error: err.message, remediation: err.remediation } };
  }
  if (err instanceof Error && err.message.startsWith('IDEMPOTENCY_CONFLICT:')) {
    return { code: 409, body: { code: 'IDEMPOTENCY_CONFLICT', error: 'This key was used for a different request.' } };
  }
  if (err instanceof Error && err.message.startsWith('DUPLICATE_IN_FLIGHT')) {
    return { code: 409, body: { code: 'DUPLICATE_IN_FLIGHT', error: err.message } };
  }
  return null;
}

export function registerCompletionRoutes(app: FastifyInstance, deps: CompletionRouteDeps): void {
  const { db, queue, masterKey, fetchImpl, recordAudit } = deps;

  // PostgreSQL JSONB may reorder keys. Bind an approval and its receipt to the
  // exact reviewed target without copying connector configuration into the approval.
  function publicationSignature(purpose: 'approval' | 'receipt', values: unknown[]) {
    const canonical = JSON.stringify(values, (_, value) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
        : value);
    return crypto.createHmac('sha256', masterKey).update('ownvero-rank:publication:v1:' + purpose + '\0').update(canonical).digest('hex');
  }

  function reviewedPublication(id: string, doc: typeof contentDocuments.$inferSelect,
    connector: typeof publishConnectors.$inferSelect, evidence: string) {
    return publicationSignature('approval', [id, doc.tenantId, doc.projectId, doc.id, doc.version, doc.title,
      doc.bodyMarkdown, doc.previousBodyMarkdown, evidence, connector.id, connector.kind, connector.config]);
  }

  async function getScopedProject(tenantId: string, projectId: string) {
    const [proj] = await db
      .select()
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.tenantId, tenantId)));
    return proj ?? null;
  }

  async function checkedScope(tenantId: string, projectId?: string) {
    if (projectId === undefined) return undefined;
    if (typeof projectId !== 'string' || !projectId.trim()) throw httpError(400, 'Invalid credential scope');
    if (!(await getScopedProject(tenantId, projectId))) throw httpError(404, 'Project not found');
    return projectId;
  }

  async function resolveCredential(tenantId: string, projectId: string | undefined, provider: string) {
    const meta = ALL_INTEGRATIONS.find(i => i.provider === provider);
    if (!meta) return undefined;
    const rows = await db.select().from(encryptedSecrets).where(and(
      eq(encryptedSecrets.tenantId, tenantId), credentialScope(projectId), eq(encryptedSecrets.provider, provider),
      inArray(encryptedSecrets.keyName, [meta.keyName, 'api_key']),
    ));
    const row = preferredCredential(rows, meta.keyName);
    if (!row) return undefined;
    try {
      return { value: decryptSecret(row, vaultKey(masterKey, row)), destination: row.destination };
    } catch {
      return undefined;
    }
  }

  // Prefer a project key over either workspace spelling, including legacy api_key aliases.
  function preferredCredential<T extends { projectId: string | null; keyName: string }>(rows: T[], keyName: string) {
    const scoped = rows.filter(r => r.projectId !== null);
    const candidates = scoped.length ? scoped : rows;
    return candidates.find(r => r.keyName === keyName) ?? candidates.find(r => r.keyName === 'api_key');
  }

  // 1. Integration Centre status, live connection test, and credential revocation
  app.get('/api/integrations/status', async (req) => {
    requirePermission(req, 'workspace:read');
    const { tenantId } = req.tenantCtx;
    const projectId = await checkedScope(tenantId, (req.query as { projectId?: string }).projectId);
    const stored = await db.select({
      provider: encryptedSecrets.provider, keyName: encryptedSecrets.keyName,
      projectId: encryptedSecrets.projectId, updatedAt: encryptedSecrets.updatedAt, destination: encryptedSecrets.destination,
    }).from(encryptedSecrets).where(and(eq(encryptedSecrets.tenantId, tenantId), credentialScope(projectId)));
    return {
      integrations: ALL_INTEGRATIONS.map(item => {
        const rows = stored.filter(r => r.provider === item.provider && (r.keyName === item.keyName || r.keyName === 'api_key'));
        const row = preferredCredential(rows, item.keyName);
        return {
          ...item, configured: Boolean(row && (item.category !== 'publishing' || row.destination)), updatedAt: row?.updatedAt ?? null,
          needsRotation: Boolean(row && item.category === 'publishing' && !row.destination),
          projectId: row?.projectId ?? null, storedKeyName: row?.keyName ?? null,
        };
      }),
    };
  });

  app.post('/api/integrations/:provider/test', async (req, reply) => {
    requirePermission(req, 'integrations:manage');
    const { provider } = req.params as { provider: string };
    const body = (req.body ?? {}) as { endpointUrl?: string; projectId?: string };
    const meta = ALL_INTEGRATIONS.find((i) => i.provider === provider);
    if (!meta) return reply.code(400).send({ error: `Unknown integration provider: ${provider}` });
    const projectId = await checkedScope(req.tenantCtx.tenantId, body.projectId);
    const stored = await resolveCredential(req.tenantCtx.tenantId, projectId, provider);
    if (provider === 'wordpress' && stored && body.endpointUrl !== undefined) {
      try {
        if (publicationDestination(provider, body.endpointUrl) !== stored.destination) throw new Error();
      } catch {
        throw httpError(409, 'WordPress test must use the destination bound to this key.');
      }
    }
    const result = await testProviderConnection({
      provider, credential: stored?.value, endpointUrl: stored?.destination ?? undefined, fetchImpl,
    });
    await recordAudit(req.tenantCtx, 'integration.tested', 'integration', provider, {
      ok: result.ok, status: result.status, projectId: projectId ?? null,
    });
    return result;
  });

  app.delete('/api/secrets/:provider/:keyName', async (req) => {
    requirePermission(req, 'integrations:manage');
    const { provider, keyName } = req.params as { provider: string; keyName: string };
    const { tenantId } = req.tenantCtx;
    const projectId = await checkedScope(tenantId, (req.query as { projectId?: string }).projectId);
    await db.delete(encryptedSecrets).where(and(
      eq(encryptedSecrets.tenantId, tenantId), eq(encryptedSecrets.provider, provider),
      eq(encryptedSecrets.keyName, keyName),
      projectId ? eq(encryptedSecrets.projectId, projectId) : isNull(encryptedSecrets.projectId),
    ));
    await recordAudit(req.tenantCtx, 'secret.revoked', 'encrypted_secret', `${provider}:${keyName}`, { projectId: projectId ?? null });
    return { revoked: true, provider, keyName, projectId: projectId ?? null };
  });

  registerResearchGrid(app, db);
  registerPublicationRecovery(app, db);

  // 2. Search Intelligence: ALL paid DataForSEO operations routed through atomic budget reservation + idempotency
  app.post('/api/projects/:projectId/research/keywords', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const body = req.body as { seed?: string; limit?: number; idempotencyKey?: string };
    const seed = body?.seed?.trim().slice(0, 160) ?? '';
    if (!seed) return reply.code(400).send({ error: 'seed keyword is required' });
    const limit = Math.max(1, Math.min(50, Number(body?.limit ?? 25)));

    const keys = await resolveProviderKeys(db, masterKey, req.tenantCtx.tenantId, projectId);
    try {
      const metered = await runMeteredOperation({
        queue,
        tenantId: req.tenantCtx.tenantId,
        projectId,
        operationType: 'research_keywords',
        idempotencyKey: body.idempotencyKey,
        payload: { seed, limit, market: project.market },
        estimatedCostCents: METERED_COSTS.research_keywords,
        execute: async (beforeDispatch) => {
          const client = new DataForSeoClient(keys.dataforseo, { fetchImpl, beforeDispatch });
          const res = await client.exploreKeywords({
            seeds: [seed],
            market: project.market,
            language: project.language,
            brandAliases: project.brandAliases,
            limit,
          });
          let inserted = 0;
          for (const kw of res.keywords) {
            const id = `kw_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
            const r = await db
              .insert(keywords)
              .values({
                id,
                tenantId: req.tenantCtx.tenantId,
                projectId,
                term: kw.term,
                cluster: seed,
                intent: kw.intent,
                market: project.market,
                monthlyVolume: kw.monthlyVolume,
                difficulty: kw.difficulty,
                cpcPence: kw.cpcPence,
                source: 'dataforseo',
                dataOrigin: 'provider_estimate',
              })
              .onConflictDoNothing()
              .returning();
            if (r.length > 0) inserted += 1;
          }
          return { data: { keywords: res.keywords, inserted, costCents: res.costCents }, actualCostCents: res.costCents };
        },
      });

      await recordAudit(req.tenantCtx, 'research.keywords', 'project', projectId, {
        seed,
        jobId: metered.jobId,
        deduplicated: metered.deduplicated,
        costCents: metered.actualCostCents,
      });
      return { ...metered.data, jobId: metered.jobId, deduplicated: metered.deduplicated };
    } catch (err) {
      const mapped = mapMeteredError(err);
      if (mapped) return reply.code(mapped.code).send(mapped.body);
      throw err;
    }
  });

  app.post('/api/projects/:projectId/research/serp', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const body = req.body as { term?: string; engine?: 'google' | 'bing'; idempotencyKey?: string };
    const term = body?.term?.trim().slice(0, 160) ?? '';
    if (!term) return reply.code(400).send({ error: 'term is required' });
    const engine = body.engine === 'bing' ? 'bing' : 'google';

    const keys = await resolveProviderKeys(db, masterKey, req.tenantCtx.tenantId, projectId);
    try {
      const metered = await runMeteredOperation({
        queue,
        tenantId: req.tenantCtx.tenantId,
        projectId,
        operationType: 'research_serp',
        idempotencyKey: body.idempotencyKey,
        payload: { term, engine, market: project.market },
        estimatedCostCents: METERED_COSTS.research_serp,
        execute: async (beforeDispatch) => {
          const client = new DataForSeoClient(keys.dataforseo, { fetchImpl, beforeDispatch });
          const serp = await client.analyzeSerp({
            term,
            market: project.market,
            language: project.language,
            brandDomains: [project.primaryDomain, ...project.additionalDomains],
            engine,
          });
          const snapId = `rs_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
          await db.insert(rankSnapshots).values({
            id: snapId,
            tenantId: req.tenantCtx.tenantId,
            projectId,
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
          return { data: { snapshotId: snapId, serp }, actualCostCents: serp.costCents };
        },
      });
      return { ...metered.data, jobId: metered.jobId, deduplicated: metered.deduplicated };
    } catch (err) {
      const mapped = mapMeteredError(err);
      if (mapped) return reply.code(mapped.code).send(mapped.body);
      throw err;
    }
  });

  app.post('/api/projects/:projectId/research/domain', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const body = req.body as { domain?: string; idempotencyKey?: string };
    const targetDomain = (body?.domain?.trim() || project.primaryDomain).slice(0, 160).toLowerCase();
    const keys = await resolveProviderKeys(db, masterKey, req.tenantCtx.tenantId, projectId);
    try {
      const metered = await runMeteredOperation({
        queue,
        tenantId: req.tenantCtx.tenantId,
        projectId,
        operationType: 'research_domain',
        idempotencyKey: body?.idempotencyKey,
        payload: { domain: targetDomain, market: project.market },
        estimatedCostCents: METERED_COSTS.research_domain,
        execute: async (beforeDispatch) => {
          const client = new DataForSeoClient(keys.dataforseo, { fetchImpl, beforeDispatch });
          const result = await client.exploreDomain({
            domain: targetDomain,
            market: project.market,
            language: project.language,
          });
          // Preserve the provider contract while adding the view's page roll-up from the sampled terms.
          const pages = new Map<string, number>();
          for (const item of result.topKeywords) {
            if (item.url) pages.set(item.url, (pages.get(item.url) ?? 0) + 1);
          }
          const domainExplorer = {
            ...result,
            organicKeywordsCount: result.organicKeywordsTotal,
            estimatedTrafficEtv: result.estimatedTrafficMonthly,
            topPages: Array.from(pages, ([url, organicKeywords]) => ({ url, organicKeywords, etv: null }))
              .sort((a, b) => b.organicKeywords - a.organicKeywords),
          };
          return { data: { domainExplorer }, actualCostCents: result.costCents };
        },
      });
      return { ...metered.data, jobId: metered.jobId, deduplicated: metered.deduplicated };
    } catch (err) {
      const mapped = mapMeteredError(err);
      if (mapped) return reply.code(mapped.code).send(mapped.body);
      throw err;
    }
  });

  app.post('/api/projects/:projectId/research/backlinks', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const body = req.body as { domain?: string; limit?: number; idempotencyKey?: string };
    const targetDomain = (body?.domain?.trim() || project.primaryDomain).slice(0, 160).toLowerCase();
    const limit = Math.max(1, Math.min(50, Number(body?.limit ?? 30)));
    const keys = await resolveProviderKeys(db, masterKey, req.tenantCtx.tenantId, projectId);
    try {
      const metered = await runMeteredOperation({
        queue,
        tenantId: req.tenantCtx.tenantId,
        projectId,
        operationType: 'research_backlinks',
        idempotencyKey: body?.idempotencyKey,
        payload: { domain: targetDomain, limit },
        estimatedCostCents: METERED_COSTS.research_backlinks,
        execute: async (beforeDispatch) => {
          const client = new DataForSeoClient(keys.dataforseo, { fetchImpl, beforeDispatch });
          const res = await client.fetchBacklinks({ domain: targetDomain, limit });
          for (const b of res.backlinks) {
            await db.insert(backlinks).values({
              id: `bl_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
              tenantId: req.tenantCtx.tenantId,
              projectId,
              sourceDomain: b.sourceDomain,
              sourceUrl: b.sourceUrl,
              targetUrl: b.targetUrl,
              anchorText: b.anchorText,
              domainRank: b.domainRank,
              isDofollow: b.isDofollow,
              isLost: b.isLost,
              dataOrigin: 'live_observed',
            });
          }
          return { data: { backlinks: res.backlinks, costCents: res.costCents }, actualCostCents: res.costCents };
        },
      });
      return { ...metered.data, jobId: metered.jobId, deduplicated: metered.deduplicated };
    } catch (err) {
      const mapped = mapMeteredError(err);
      if (mapped) return reply.code(mapped.code).send(mapped.body);
      throw err;
    }
  });

  app.get('/api/projects/:projectId/research/summary', async (req, reply) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const [snaps, blRows] = await Promise.all([
      db.select().from(rankSnapshots).where(and(eq(rankSnapshots.tenantId, req.tenantCtx.tenantId), eq(rankSnapshots.projectId, projectId))).orderBy(desc(rankSnapshots.observedAt)).limit(100),
      db.select().from(backlinks).where(and(eq(backlinks.tenantId, req.tenantCtx.tenantId), eq(backlinks.projectId, projectId)))
        .orderBy(desc(backlinks.lastSeenAt), desc(backlinks.id)).limit(100),
    ]);
    // Match only snapshot terms through keywords_project_term_uidx, even for million-row inventories.
    const terms = [...new Set(snaps.map(s => s.term.toLowerCase()))];
    const kwRows = terms.length ? await db.select({
      term: keywords.term, monthlyVolume: keywords.monthlyVolume, difficulty: keywords.difficulty,
    }).from(keywords).where(and(eq(keywords.tenantId, req.tenantCtx.tenantId), eq(keywords.projectId, projectId),
      inArray(sql`lower(${keywords.term})`, terms))) : [];
    const kwMap = new Map(kwRows.map((k) => [k.term.toLowerCase(), k]));
    const contentGaps = computeContentGaps({
      brandDomains: [project.primaryDomain, ...project.additionalDomains],
      competitorDomains: project.competitors.map((c) => c.domain),
      serpSnapshots: snaps.map((s) => {
        const kw = kwMap.get(s.term.toLowerCase());
        return {
          term: s.term,
          monthlyVolume: kw?.monthlyVolume ?? null,
          difficulty: kw?.difficulty ?? null,
          brandRank: s.rank,
          topResults: (s.topResults as Array<{ domain?: string; rank?: number }>).map((r, i) => ({
            domain: String(r.domain ?? ''),
            rank: Number(r.rank ?? i + 1),
          })),
        };
      }),
    });

    return {
      rankSnapshots: snaps, backlinks: blRows,
      contentGaps: contentGaps.map(gap => {
        const best = gap.competitorRanks.reduce((a, b) => a.rank < b.rank ? a : b);
        return { ...gap, leadingCompetitor: best.domain, competitorBestRank: best.rank };
      }),
    };
  });

  // 3. RFC-4180 CSV Import (Keywords or Backlinks — keeps unknowns strictly NULL, bounded to 500 rows / 512 KB)
  app.post('/api/projects/:projectId/import/csv', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const body = req.body as { kind?: 'keywords' | 'backlinks'; csv?: string };
    if (typeof body?.csv !== 'string' || !body.csv.trim() || body.csv.includes('\0') || (body.kind !== 'keywords' && body.kind !== 'backlinks')) {
      return reply.code(400).send({ error: 'kind ("keywords" | "backlinks") and csv are required' });
    }
    if (Buffer.byteLength(body.csv, 'utf8') > 512_000) {
      return reply.code(413).send({ error: 'CSV payload exceeds maximum 512 KB per import batch' });
    }

    if (body.kind === 'keywords') {
      const parsed = importKeywordsFromCsv(body.csv, project.brandAliases).slice(0, 500);
      // One statement keeps the batch atomic and avoids a network round trip per keyword.
      const rows = parsed.map(k => ({
        id: 'kw_' + crypto.randomUUID(),
        tenantId: req.tenantCtx.tenantId,
        projectId,
        term: k.term,
        cluster: k.cluster,
        intent: k.intent,
        market: project.market,
        monthlyVolume: k.monthlyVolume,
        difficulty: k.difficulty,
        currentRank: k.currentRank,
        previousRank: k.previousRank,
        cpcPence: k.cpcPence,
        targetUrl: k.targetUrl,
        source: k.cpcCurrency ? 'csv_' + k.cpcCurrency.toLowerCase() : 'csv_import',
        dataOrigin: 'imported',
      }));
      const imported = rows.length ? (await db.insert(keywords).values(rows).onConflictDoNothing().returning()).length : 0;
      await recordAudit(req.tenantCtx, 'csv.import_keywords', 'project', projectId, { rows: parsed.length, imported });
      return reply.code(201).send({ kind: 'keywords', parsed: parsed.length, imported });
    }

    const parsedBl = importBacklinksFromCsv(body.csv).slice(0, 500);
    for (const b of parsedBl) {
      await db.insert(backlinks).values({
        id: `bl_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
        tenantId: req.tenantCtx.tenantId,
        projectId,
        sourceDomain: b.sourceDomain,
        sourceUrl: b.sourceUrl,
        targetUrl: b.targetUrl,
        anchorText: b.anchorText,
        domainRank: b.domainRank,
        isDofollow: b.isDofollow,
        dataOrigin: 'imported',
      });
    }
    await recordAudit(req.tenantCtx, 'csv.import_backlinks', 'project', projectId, { imported: parsedBl.length });
    return reply.code(201).send({ kind: 'backlinks', parsed: parsedBl.length, imported: parsedBl.length });
  });

  // 4. First-Party Search & Analytics Sync (GSC, GA4, Bing Webmaster, GBP)
  app.post('/api/projects/:projectId/integrations/first-party/sync', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const body = req.body as {
      provider?: 'gsc' | 'ga4' | 'bing_webmaster' | 'gbp';
      siteUrl?: string;
      propertyId?: string;
      locationId?: string;
      startDate?: string;
      endDate?: string;
    };
    const siteUrl = body?.siteUrl || `https://${project.primaryDomain}/`;
    const endDate = body?.endDate || new Date().toISOString().slice(0, 10);
    const startDate = body?.startDate || new Date(Date.now() - 28 * 86_400_000).toISOString().slice(0, 10);

    try {
      if (body?.provider === 'gsc') {
        const token = (await resolveCredential(req.tenantCtx.tenantId, projectId, 'gsc'))?.value;
        const rows = await fetchGoogleSearchConsoleQueries({ accessToken: token, siteUrl, startDate, endDate, fetchImpl });
        let persisted = 0;
        for (const r of rows.slice(0, 100)) {
          if (!r.query?.trim()) continue;
          const saved = await db
            .insert(keywords)
            .values({
              id: `kw_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
              tenantId: req.tenantCtx.tenantId,
              projectId,
              market: project.market,
              source: body.provider,
              term: r.query.trim(),
              intent: classifyKeywordIntent(r.query.trim(), project.brandAliases),
              cluster: r.query.trim().split(/\s+/).slice(0, 2).join(' ').toLowerCase(),
              monthlyVolume: null,
              difficulty: null,
              currentRank: r.position ? Math.round(r.position) : null,
              targetUrl: r.page || null,
              aiOverviewPresent: false,
              dataOrigin: 'live_observed',
            })
            .onConflictDoNothing().returning();
          persisted += saved.length;
        }
        await recordAudit(req.tenantCtx, 'integration.sync_gsc', 'project', projectId, { rows: rows.length, persisted });
        return { provider: 'gsc', rows, persisted };
      }
      if (body?.provider === 'ga4') {
        const token = (await resolveCredential(req.tenantCtx.tenantId, projectId, 'ga4'))?.value;
        const rows = await fetchGa4SearchTraffic({ accessToken: token, propertyId: body.propertyId ?? '', startDate, endDate, fetchImpl });
        await recordAudit(req.tenantCtx, 'integration.sync_ga4', 'project', projectId, { rows: rows.length });
        return { provider: 'ga4', rows };
      }
      if (body?.provider === 'bing_webmaster') {
        const apiKey = (await resolveCredential(req.tenantCtx.tenantId, projectId, 'bing_webmaster'))?.value;
        const rows = await fetchBingWebmasterQueries({ apiKey, siteUrl, fetchImpl });
        let persisted = 0;
        for (const r of rows.slice(0, 100)) {
          if (!r.query?.trim()) continue;
          const saved = await db
            .insert(keywords)
            .values({
              id: `kw_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
              tenantId: req.tenantCtx.tenantId,
              projectId,
              market: project.market,
              source: body.provider,
              term: r.query.trim(),
              intent: classifyKeywordIntent(r.query.trim(), project.brandAliases),
              cluster: r.query.trim().split(/\s+/).slice(0, 2).join(' ').toLowerCase(),
              monthlyVolume: null,
              difficulty: null,
              currentRank: r.avgImpressionPosition ? Math.round(r.avgImpressionPosition) : null,
              targetUrl: null,
              aiOverviewPresent: false,
              dataOrigin: 'live_observed',
            })
            .onConflictDoNothing().returning();
          persisted += saved.length;
        }
        await recordAudit(req.tenantCtx, 'integration.sync_bing_webmaster', 'project', projectId, { rows: rows.length, persisted });
        return { provider: 'bing_webmaster', rows, persisted };
      }
      if (body?.provider === 'gbp') {
        const token = (await resolveCredential(req.tenantCtx.tenantId, projectId, 'gbp'))?.value;
        const metrics = await fetchGoogleBusinessProfileMetrics({ accessToken: token, locationId: body.locationId ?? '', fetchImpl });
        await recordAudit(req.tenantCtx, 'integration.sync_gbp', 'project', projectId, { locationId: body.locationId ?? '', searchImpressions: metrics.searchImpressions });
        return { provider: 'gbp', metrics };
      }
      return reply.code(400).send({ error: 'provider must be gsc, ga4, bing_webmaster, or gbp' });
    } catch (err) {
      if (err instanceof SearchProviderUnavailableError) {
        return reply.code(424).send({ code: err.code, error: err.message, remediation: err.remediation });
      }
      throw err;
    }
  });

  // 5. Website Intelligence: Multi-Page Crawl Runs (with historical diff), Metered Lighthouse, Continuous Crawler Logs
  app.get('/api/projects/:projectId/crawls', async (req, reply) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const runs = await db
      .select()
      .from(crawlRuns)
      .where(and(eq(crawlRuns.tenantId, req.tenantCtx.tenantId), eq(crawlRuns.projectId, projectId)))
      .orderBy(desc(crawlRuns.startedAt))
      .limit(20);

    const diffFromPrevious = await legacyCrawlDiff(db, runs);
    return { crawls: runs, diffFromPrevious };
  });

  app.post('/api/projects/:projectId/crawls', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const body = req.body as { seedUrl?: string; maxPages?: number };
    let seedUrl: string;
    try {
      seedUrl = assertSafeOutboundUrl(body?.seedUrl?.trim() || `https://${project.primaryDomain}/`);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Invalid crawl URL' });
    }
    const maxPages = Math.max(1, Math.min(25, Number(body?.maxPages ?? 12)));

    // Load previous content hashes for incremental change detection
    const priorAudits = await db
      .select({ url: pageAudits.url, contentHash: pageAudits.contentHash })
      .from(pageAudits)
      .where(and(eq(pageAudits.tenantId, req.tenantCtx.tenantId), eq(pageAudits.projectId, projectId)));
    const previousHashes = new Map(priorAudits.map((a) => [a.url, a.contentHash]));

    const runId = `crawl_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
    // Record the actual fetch window. The database insertion time can be
    // later than finishedAt, which would invalidate a historical comparison.
    const startedAt = new Date();
    const crawl = await runMultiPageSiteCrawl({
      seedUrl, maxPages, previousHashes,
      pace: (host, delay, signal) => waitForCrawlSlot(db, host, delay, signal),
    });

    const [savedRun] = await db
      .insert(crawlRuns)
      .values({
        id: runId,
        tenantId: req.tenantCtx.tenantId,
        projectId,
        seedUrl,
        status: 'completed',
        maxPages,
        pagesDiscovered: crawl.pagesDiscovered,
        pagesCrawled: crawl.pagesCrawled,
        pagesUnchanged: crawl.pagesUnchanged,
        totalDefects: crawl.groupedIssues.reduce((s, i) => s + i.affectedCount, 0),
        orphanUrls: crawl.orphanUrls,
        robotsSummary: crawl.robots as unknown as Record<string, unknown>,
        groupedIssues: crawl.groupedIssues as unknown as Array<Record<string, unknown>>,
        avgReadinessScore: crawl.avgReadinessScore,
        dataOrigin: 'live_observed',
        startedAt,
        finishedAt: new Date(),
      })
      .returning();

    for (const p of crawl.pages) {
      await persistAudit(db, req.tenantCtx.tenantId, projectId, p, {
        crawlRunId: runId,
        internalLinks: p.internalLinks,
      });
    }

    const autoOpps = await synthesizeAndPersistOpportunities(db, req.tenantCtx.tenantId, projectId).catch(() => []);

    await recordAudit(req.tenantCtx, 'crawl.completed', 'crawl_run', runId, {
      pagesCrawled: crawl.pagesCrawled,
      groupedIssues: crawl.groupedIssues.length,
      autoOpportunities: autoOpps.length,
    });
    return reply.code(201).send({ crawl: savedRun, pages: crawl.pages.length, opportunitiesGenerated: autoOpps.length });
  });

  app.post('/api/projects/:projectId/audits/lighthouse', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const body = req.body as { url?: string; strategy?: 'mobile' | 'desktop'; idempotencyKey?: string };
    const safeUrl = assertSafeOutboundUrl(body?.url?.trim() || `https://${project.primaryDomain}/`);
    const strategy = body?.strategy === 'desktop' ? 'desktop' : 'mobile';
    const googleKey = (await resolveCredential(req.tenantCtx.tenantId, projectId, 'google'))?.value;
    try {
      const metered = await runMeteredOperation({
        queue,
        tenantId: req.tenantCtx.tenantId,
        projectId,
        operationType: 'lighthouse_audit',
        idempotencyKey: body?.idempotencyKey,
        payload: { url: safeUrl, strategy },
        estimatedCostCents: METERED_COSTS.lighthouse_audit,
        execute: async () => {
          const lighthouse = await fetchLighthouseMetrics({ url: safeUrl, apiKey: googleKey, strategy, fetchImpl });
          return { data: { lighthouse }, actualCostCents: 0 };
        },
      });
      return { ...metered.data, jobId: metered.jobId, deduplicated: metered.deduplicated };
    } catch (err) {
      const mapped = mapMeteredError(err);
      if (mapped) return reply.code(mapped.code).send(mapped.body);
      throw err;
    }
  });

  app.post('/api/projects/:projectId/crawler-logs/ingest', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const body = req.body as { rawLogs?: string };
    if (typeof body?.rawLogs !== 'string' || !body.rawLogs.trim()) return reply.code(400).send({ error: 'rawLogs is required' });
    if (body.rawLogs.length > 512_000) {
      return reply.code(413).send({ error: 'Log payload exceeds maximum 512 KB per ingest request' });
    }
    // Store exact response codes. Aggregate across paths to avoid retaining IPs,
    // session URLs, query strings, referrers or raw user agent strings.
    const events = new Map<string, typeof crawlerLogEvents.$inferInsert>();
    const summary = analyzeServerLogs(body.rawLogs, (hit, statusCode) => {
      const key = JSON.stringify([hit.botName, hit.aiReferrer, statusCode]);
      const existing = events.get(key);
      if (existing) {
        existing.hits = (existing.hits ?? 0) + 1;
        return;
      }
      events.set(key, {
        ...hit, statusCode, hits: 1, path: '*',
        id: `clog_${crypto.randomUUID()}`,
        tenantId: req.tenantCtx.tenantId,
        projectId,
        dataOrigin: project.dataOrigin === 'demo_seed' ? 'demo_seed' : 'imported',
      });
    });
    const rows = Array.from(events.values());
    if (rows.length) await db.transaction(async tx => {
      for (let i = 0; i < rows.length; i += 500) {
        await tx.insert(crawlerLogEvents).values(rows.slice(i, i + 500));
      }
    });

    return reply.code(201).send({ summary });
  });

  app.get('/api/projects/:projectId/crawler-logs', async (req, reply) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const events = await db
      .select()
      .from(crawlerLogEvents)
      .where(and(eq(crawlerLogEvents.tenantId, req.tenantCtx.tenantId), eq(crawlerLogEvents.projectId, projectId)))
      .orderBy(desc(crawlerLogEvents.ingestedAt))
      .limit(100);
    return { events };
  });

  // 6. Prompt Portfolio Management
  app.get('/api/projects/:projectId/prompts', async (req, reply) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const rows = await db
      .select()
      .from(prompts)
      .where(and(eq(prompts.tenantId, req.tenantCtx.tenantId), eq(prompts.projectId, projectId)))
      .orderBy(desc(prompts.createdAt));
    return { prompts: rows };
  });

  app.post('/api/projects/:projectId/prompts', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const body = req.body as { text?: string; source?: string };
    if (!body?.text?.trim()) return reply.code(400).send({ error: 'text is required' });

    const [created] = await db
      .insert(prompts)
      .values({
        id: `prm_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
        tenantId: req.tenantCtx.tenantId,
        projectId,
        text: body.text.trim(),
        source: body.source ?? 'user',
        dataOrigin: 'live_observed',
      })
      .onConflictDoNothing()
      .returning();
    return reply.code(201).send({ prompt: created ?? null });
  });

  app.delete('/api/projects/:projectId/prompts/:promptId', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId, promptId } = req.params as { projectId: string; promptId: string };
    await db
      .delete(prompts)
      .where(and(eq(prompts.id, promptId), eq(prompts.projectId, projectId), eq(prompts.tenantId, req.tenantCtx.tenantId)));
    return { deleted: true };
  });

  // 7. Automatic Opportunity Generation & Lifecycle Management
  app.post('/api/projects/:projectId/opportunities/generate', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const saved = await synthesizeAndPersistOpportunities(db, req.tenantCtx.tenantId, projectId);
    await recordAudit(req.tenantCtx, 'opportunities.generated', 'project', projectId, { count: saved.length });
    return reply.code(201).send({ generated: saved });
  });

  app.patch('/api/projects/:projectId/opportunities/:opportunityId', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId, opportunityId } = req.params as { projectId: string; opportunityId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    return updateOpportunity(db, req.tenantCtx, projectId, opportunityId, req.body);
  });

  // 8. Substantive Evidence-Led Content Brief Generator & Content Studio Update
  app.post('/api/projects/:projectId/content/generate-brief', async (req, reply) => {
    requirePermission(req, 'content:write');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const body = (req.body ?? {}) as { targetQuery?: string; targetUrl?: string; opportunityId?: string };
    const draft = await generateSubstantiveContentDraft({
      db,
      tenantId: req.tenantCtx.tenantId,
      projectId,
      targetQuery: body.targetQuery,
      targetUrl: body.targetUrl,
      opportunityId: body.opportunityId,
    });
    return { draft };
  });
  app.patch('/api/projects/:projectId/content/:documentId', async (req, reply) => {
    requirePermission(req, 'content:write');
    const { projectId, documentId } = req.params as { projectId: string; documentId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const body = req.body as {
      title?: string; bodyMarkdown?: string; sourceEvidenceText?: string; submitForApproval?: boolean;
      connectorId?: string; expectedVersion?: number; expectedStatus?: string; autosave?: boolean;
    };
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
      [body.title, body.bodyMarkdown, body.connectorId, body.expectedStatus].some(
        value => value !== undefined && (typeof value !== 'string' || !value.trim())) ||
      (body.sourceEvidenceText !== undefined && typeof body.sourceEvidenceText !== 'string') ||
      [body.autosave, body.submitForApproval].some(value => value !== undefined && typeof value !== 'boolean') ||
      (body.expectedVersion !== undefined && (!Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 1)) ||
      (body.autosave && (!body.expectedVersion || body.submitForApproval || body.connectorId || !body.bodyMarkdown))) {
      return reply.code(400).send({ error: 'Invalid revision fields or missing autosave version' });
    }
    const { computeLineDiff } = await import('@ownvero-rank/content-execution');
    const scope = and(eq(contentDocuments.id, documentId), eq(contentDocuments.projectId, projectId),
      eq(contentDocuments.tenantId, req.tenantCtx.tenantId));
    const result = await db.transaction(async (tx) => {
      const [doc] = await tx.select().from(contentDocuments).where(scope).for('update');
      if (!doc) return { code: 404, error: 'Document not found' };
      if (doc.status === 'publishing' || doc.status === 'rolling_back' || doc.status === 'verification_required' ||
        (body.expectedVersion !== undefined && doc.version !== body.expectedVersion) ||
        (body.expectedStatus !== undefined && doc.status !== body.expectedStatus) ||
        (body.autosave && doc.status !== 'draft')) {
        return { code: 409, error: 'The document has changed. Reload the latest revision before saving.' };
      }
      if (body.submitForApproval && body.expectedVersion !== undefined &&
        (!body.sourceEvidenceText?.trim() || body.sourceEvidenceText.trim() === (body.bodyMarkdown ?? doc.bodyMarkdown).trim())) {
        return { code: 400, error: 'Supply separate source evidence before requesting approval.' };
      }
      let connector: typeof publishConnectors.$inferSelect | undefined;
      if (body.submitForApproval && body.connectorId) {
        [connector] = await tx.select().from(publishConnectors)
          .where(and(eq(publishConnectors.id, body.connectorId), eq(publishConnectors.enabled, true),
            eq(publishConnectors.projectId, projectId), eq(publishConnectors.tenantId, req.tenantCtx.tenantId)));
        if (!connector) return { code: 400, error: 'Choose an enabled connector for this project' };
      }
      // Bound additional history per brief. The existing previousBodyMarkdown still covers oversized drafts.
      const prior = doc.briefJson?.revisionHistory;
      const revisionHistory = [
        { version: doc.version, title: doc.title, bodyMarkdown: doc.bodyMarkdown, updatedAt: doc.updatedAt },
        ...(Array.isArray(prior) ? prior.slice(0, 4) : []),
      ];
      while (revisionHistory.length && Buffer.byteLength(JSON.stringify(revisionHistory)) > 512 * 1024) {
        revisionHistory.pop();
      }
      const nextBody = body.bodyMarkdown ?? doc.bodyMarkdown;
      const factualGate = evaluateFactualFidelity({
        candidateText: nextBody,
        sourceEvidenceText: body.sourceEvidenceText?.trim() || '',
        brandName: project.name,
      });
      const nextVersion = doc.version + 1;

      const [updated] = await tx
        .update(contentDocuments)
        .set({
          title: body.title ?? doc.title,
          previousBodyMarkdown: doc.bodyMarkdown,
          briefJson: { ...doc.briefJson, revisionHistory },
          bodyMarkdown: nextBody,
          version: nextVersion,
          factualGateReport: factualGate as unknown as Record<string, unknown>,
          status: body.submitForApproval && factualGate.passed ? 'pending_approval' : 'draft',
          updatedAt: new Date(),
        })
        .where(scope)
        .returning();

      let approval = null;
      if (body.submitForApproval && factualGate.passed) {
        const id = 'appr_' + crypto.randomUUID().replace(/-/g, '').slice(0, 10);
        const evidence = body.sourceEvidenceText ?? '';
        const [createdAppr] = await tx
          .insert(approvals)
          .values({
            id,
            tenantId: req.tenantCtx.tenantId,
            projectId,
            entityType: 'content_publish',
            entityId: documentId,
            title: `Publish "${updated!.title}" (v${nextVersion})`,
            summary: `Version-bound publish approval for v${nextVersion}. Factual Fidelity Gate: ${factualGate.score}/100.`,
            beforeSnapshot: { version: doc.version, bodyMarkdown: doc.bodyMarkdown },
            afterSnapshot: {
              version: nextVersion, bodyMarkdown: nextBody, sourceEvidenceText: evidence,
              ...(connector ? { publicationSignature: reviewedPublication(id, updated!, connector, evidence) } : {}),
            },
            contentVersion: nextVersion,
            connectorId: body.connectorId ?? null,
            status: 'pending_approval',
            requestedBy: `user:${req.tenantCtx.userId}`,
          })
          .returning();
        if (!createdAppr) throw new Error('Approval was not created');
        approval = createdAppr;
      }

      return { document: { ...updated, diff: computeLineDiff(doc.bodyMarkdown, nextBody) }, factualGate, approval };
    });
    if ('code' in result) return reply.code(result.code!).send({ error: result.error });
    return result;
  });

  // 9. Publishing Connectors (WordPress, GitHub PR, Authenticated Webhook) & Version-Bound External Execution
  app.get('/api/projects/:projectId/connectors', async (req, reply) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const rows = await db
      .select()
      .from(publishConnectors)
      .where(and(eq(publishConnectors.tenantId, req.tenantCtx.tenantId), eq(publishConnectors.projectId, projectId)));
    return { connectors: hasPermission(req.tenantCtx.role, 'integrations:manage')
      ? rows : rows.map(row => ({ ...row, config: {} })) };
  });

  app.post('/api/projects/:projectId/connectors', async (req, reply) => {
    requirePermission(req, 'integrations:manage');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const body = req.body as { kind?: ConnectorKind; name?: string; config?: Record<string, unknown> };
    if (!body?.kind || !['wordpress', 'github_pr', 'webhook'].includes(body.kind) || typeof body.name !== 'string' || !body.name.trim()) {
      return reply.code(400).send({ error: 'kind (wordpress|github_pr|webhook) and name are required' });
    }
    try {
      connectorDestination(body.kind, body.config ?? {});
    } catch {
      return reply.code(400).send({ error: 'Check connector fields and destination. Use HTTPS without query strings or embedded credentials.' });
    }

    const [created] = await db
      .insert(publishConnectors)
      .values({
        id: `conn_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
        tenantId: req.tenantCtx.tenantId,
        projectId,
        kind: body.kind,
        name: body.name.trim(),
        config: body.config ?? {},
      })
      .returning();
    await recordAudit(req.tenantCtx, 'connector.created', 'publish_connector', created!.id, { kind: body.kind });
    return reply.code(201).send({ connector: created });
  });

  app.patch('/api/projects/:projectId/connectors/:connectorId', async (req, reply) => {
    requirePermission(req, 'integrations:manage');
    const { projectId, connectorId } = req.params as { projectId: string; connectorId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const [existing] = await db
      .select()
      .from(publishConnectors)
      .where(
        and(
          eq(publishConnectors.id, connectorId),
          eq(publishConnectors.tenantId, req.tenantCtx.tenantId),
          eq(publishConnectors.projectId, projectId),
        ),
      );
    if (!existing) return reply.code(404).send({ error: 'Connector not found' });
    const body = (req.body ?? {}) as { name?: string; enabled?: boolean; status?: 'active' | 'disabled'; config?: Record<string, unknown> };
    try {
      if (body.config) connectorDestination(existing.kind as ConnectorKind, { ...existing.config, ...body.config });
    } catch {
      return reply.code(400).send({ error: 'Check connector fields and destination. Use HTTPS without query strings or embedded credentials.' });
    }
    const nextEnabled =
      typeof body.enabled === 'boolean'
        ? body.enabled
        : body.status === 'active'
          ? true
          : body.status === 'disabled'
            ? false
            : undefined;
    const [updated] = await db
      .update(publishConnectors)
      .set({
        ...(body.name?.trim() ? { name: body.name.trim() } : {}),
        ...(typeof nextEnabled === 'boolean' ? { enabled: nextEnabled } : {}),
        ...(body.config ? { config: { ...(existing.config as Record<string, unknown>), ...body.config } } : {}),
      })
      .where(eq(publishConnectors.id, connectorId))
      .returning();
    await recordAudit(req.tenantCtx, 'connector.updated', 'publish_connector', connectorId, { enabled: updated?.enabled });
    return { connector: updated };
  });

  app.delete('/api/projects/:projectId/connectors/:connectorId', async (req, reply) => {
    requirePermission(req, 'integrations:manage');
    const { projectId, connectorId } = req.params as { projectId: string; connectorId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const deleted = await db
      .delete(publishConnectors)
      .where(
        and(
          eq(publishConnectors.id, connectorId),
          eq(publishConnectors.tenantId, req.tenantCtx.tenantId),
          eq(publishConnectors.projectId, projectId),
        ),
      )
      .returning();
    if (!deleted[0]) return reply.code(404).send({ error: 'Connector not found' });
    await recordAudit(req.tenantCtx, 'connector.deleted', 'publish_connector', connectorId);
    return { deleted: true, connectorId };
  });

  // Commit the claim before contacting a CMS. Never retry an uncertain write
  // automatically or hold locks across the remote operation.
  async function executePublication(req: FastifyRequest, rollback: boolean) {
    requirePermission(req, 'content:approve');
    const { tenantId, userId } = req.tenantCtx;
    await assertTenantNotSuspended(db, tenantId);
    const { approvalId } = req.params as { approvalId: string };
    const body = (req.body ?? {}) as { connectorId?: string; sourceEvidenceText?: string };
    const pending = rollback ? 'rolling_back' : 'publishing';
    const scope = and(eq(approvals.tenantId, tenantId), eq(approvals.id, approvalId));
    const audit = (action: string) => ({
      id: 'aud_' + crypto.randomUUID(), tenantId, actorId: userId,
      action, resourceType: 'approval', resourceId: approvalId,
    });

    const claim = await db.transaction(async tx => {
      const [appr] = await tx.select().from(approvals).where(scope).for('update');
      if (!appr) throw httpError(404, 'Approval not found');
      assertProjectAccess(req, appr.projectId);
      if (appr.entityType !== 'content_publish' || appr.status !== (rollback ? 'executed' : 'approved')
        || !appr.connectorId || !appr.contentVersion || !appr.decidedBy) {
        throw httpError(409, 'This action requires a version and connector bound to the correct approval state.');
      }
      const [project] = await tx.select().from(projects)
        .where(and(eq(projects.tenantId, tenantId), eq(projects.id, appr.projectId)));
      const docScope = and(eq(contentDocuments.id, appr.entityId), eq(contentDocuments.tenantId, tenantId),
        eq(contentDocuments.projectId, appr.projectId), eq(contentDocuments.version, appr.contentVersion));
      const [doc] = await tx.select().from(contentDocuments).where(docScope).for('update');
      if (!project || !doc || (rollback ? !['published', 'submitted'].includes(doc.status) : doc.status !== 'approved')
        || doc.bodyMarkdown !== appr.afterSnapshot?.bodyMarkdown || !doc.previousBodyMarkdown
        || doc.previousBodyMarkdown !== appr.beforeSnapshot?.bodyMarkdown) {
        throw httpError(409, 'The approved revision is no longer current. Review the latest revision.');
      }
      const [connector] = await tx.select().from(publishConnectors)
        .where(and(eq(publishConnectors.tenantId, tenantId), eq(publishConnectors.projectId, appr.projectId),
          eq(publishConnectors.id, appr.connectorId), eq(publishConnectors.enabled, true))).for('share');
      const evidence = appr.afterSnapshot?.sourceEvidenceText;
      if (!connector || typeof evidence !== 'string' || !evidence.trim() || evidence.trim() === doc.bodyMarkdown.trim()
        || (body.connectorId !== undefined && body.connectorId !== connector.id)
        || (body.sourceEvidenceText !== undefined && body.sourceEvidenceText !== evidence)) {
        throw httpError(409, 'Resubmit with independent evidence and an enabled connector for this project.');
      }
      const signature = reviewedPublication(appr.id, doc, connector, evidence);
      if (signature !== appr.afterSnapshot?.publicationSignature) {
        throw httpError(409, 'The approved publication target changed or was never bound. Submit a new approval.');
      }
      const kind = connector.kind as ConnectorKind;
      const config = { ...connector.config, kind } as PublishConnectorConfig;
      let target: string;
      try {
        target = connectorDestination(kind, connector.config);
      } catch {
        throw httpError(400, 'Invalid publication target. Review this connector before publishing.');
      }
      const ext = appr.externalVerification;
      const metadata = ext?.rollbackMetadata as Record<string, unknown> | undefined;
      if (rollback && (!metadata || ext?.verified !== true || ext.connectorKind !== kind ||
        ext.signature !== publicationSignature('receipt', [signature, metadata]))) {
        throw httpError(409, 'A verified receipt for this publication is required.');
      }
      const provider = kind === 'github_pr' ? 'github' : kind;
      const secrets = await tx.select().from(encryptedSecrets).where(and(
        eq(encryptedSecrets.tenantId, tenantId), eq(encryptedSecrets.projectId, appr.projectId),
        eq(encryptedSecrets.provider, provider), inArray(encryptedSecrets.keyName, kind === 'webhook' ? ['signing_secret', 'api_key'] : ['api_key']),
      )).for('share');
      const key = secrets.find(s => s.keyName === 'signing_secret') ?? secrets[0];
      if (!key || key.destination !== target) {
        throw httpError(409, 'Bind a publishing credential to this project and exact destination.');
      }
      const credential = decryptSecret(key, vaultKey(masterKey, key));
      if (!credential.trim()) throw httpError(409, 'A publication credential is required.');
      await tx.update(approvals).set({ status: pending }).where(scope);
      await tx.update(contentDocuments).set({ status: pending, updatedAt: new Date() }).where(docScope);
      await tx.insert(auditLogs).values(audit('content.' + pending));
      return { doc, docScope, config, credential, evidence, signature, metadata, brandName: project.name };
    });

    const { doc, docScope, config, credential, evidence, signature, metadata } = claim;
    let receipt: Awaited<ReturnType<typeof publishViaConnector>> | undefined;
    let reversal: Awaited<ReturnType<typeof rollbackViaConnector>> | undefined;
    try {
      if (rollback) {
        reversal = await rollbackViaConnector({
          connectorKind: config.kind, credential, rollbackMetadata: metadata!,
          previousMarkdown: doc.previousBodyMarkdown!, fetchImpl,
        });
      } else {
        receipt = await publishViaConnector({
          connector: config, credential, title: doc.title, markdownBody: doc.bodyMarkdown,
          sourceEvidenceText: evidence, brandName: claim.brandName, documentVersion: doc.version,
          approvedContentVersion: doc.version, approvalStatus: 'approved', fetchImpl,
        });
      }
    } catch {
      // The destination may have accepted a write before the connection failed.
      // Keep provider errors and request details out of the client and audit log.
    }
    const verified = rollback ? reversal?.rolledBack === true : receipt?.verified === true;
    await db.transaction(async tx => {
      const [saved] = await tx.update(approvals).set({
        status: verified ? (rollback ? 'rolled_back' : 'executed') : 'verification_required',
        ...(receipt ? { externalVerification: {
          ...receipt, signature: publicationSignature('receipt', [signature, receipt.rollbackMetadata]),
        } } : {}),
      }).where(and(scope, eq(approvals.status, pending))).returning();
      const [updated] = await tx.update(contentDocuments).set({
        updatedAt: new Date(),
        ...(!verified ? { status: 'verification_required' } : rollback ? {
          bodyMarkdown: doc.previousBodyMarkdown!, previousBodyMarkdown: doc.bodyMarkdown,
          status: 'rolled_back', version: doc.version + 1, publishedAt: null,
          factualGateReport: { passed: false, issues: ['Revalidate the restored document before publishing.'] },
        } : receipt?.confirmation === 'wordpress_published'
          ? { status: 'published', publishedAt: new Date() }
          : { status: 'submitted', publishedAt: null }),
      }).where(and(docScope, eq(contentDocuments.status, pending))).returning();
      if (!saved || !updated) throw httpError(409, 'Publication state changed. Verify the destination manually.');
      const action = rollback ? 'content.rolled_back_external'
        : receipt?.confirmation === 'wordpress_published' ? 'content.published_external' : 'content.submitted_external';
      await tx.insert(auditLogs).values({
        ...audit(verified ? action : 'content.verification_required'),
        metadata: { connector: config.kind, version: doc.version, operation: pending },
      });
    });
    if (!verified) throw httpError(424, 'External result unconfirmed. Verify the destination before taking further action.');
    return rollback ? { rollback: reversal } : { receipt };
  }

  app.post('/api/approvals/:approvalId/publish', req => executePublication(req, false));
  app.post('/api/approvals/:approvalId/rollback-external', req => executePublication(req, true));

  // 10. Real Executable Ownvero Automate Orchestrator (Central Assistant + 6 Specialists)
  app.get('/api/projects/:projectId/automation/tasks', async (req, reply) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const tasks = await db
      .select()
      .from(automationTasks)
      .where(and(eq(automationTasks.tenantId, req.tenantCtx.tenantId), eq(automationTasks.projectId, projectId)))
      .orderBy(desc(automationTasks.createdAt))
      .limit(40);
    return { agents: EXECUTABLE_WORKFORCE, tasks };
  });

  app.post('/api/projects/:projectId/automation/tasks', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const body = req.body as { agentId?: SpecialistAgentId; prompt?: string; title?: string; opportunityId?: string };
    if (!body?.agentId || !body?.prompt?.trim()) {
      return reply.code(400).send({ error: 'agentId and prompt are required' });
    }

    const result = await executeWorkforceOrchestration({
      db,
      ctx: req.tenantCtx,
      projectId,
      agentId: body.agentId,
      prompt: body.prompt.trim(),
      title: body.title,
      opportunityId: body.opportunityId,
    });

    await recordAudit(req.tenantCtx, 'automation.task_executed', 'automation_task', result.task.id, {
      agentId: result.task.agentId,
      artifacts: result.artifacts,
    });
    return reply.code(201).send({
      task: result.task,
      execution: {
        status: result.status,
        summary: result.summary,
        steps: result.steps,
        evidence: result.evidence,
        artifacts: result.artifacts,
      },
    });
  });

  app.post('/api/automation/tasks/:taskId/cancel', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { taskId } = req.params as { taskId: string };
    const [existing] = await db
      .select()
      .from(automationTasks)
      .where(and(eq(automationTasks.id, taskId), eq(automationTasks.tenantId, req.tenantCtx.tenantId)));
    if (!existing) return reply.code(404).send({ error: 'Automation task not found' });

    const [updated] = await db
      .update(automationTasks)
      .set({ status: 'cancelled', finishedAt: new Date() })
      .where(eq(automationTasks.id, taskId))
      .returning();
    if (existing.approvalId) {
      await db
        .update(approvals)
        .set({ status: 'rejected', decisionNotes: 'Cancelled with parent automation task', decidedAt: new Date() })
        .where(
          and(
            eq(approvals.id, existing.approvalId),
            eq(approvals.tenantId, req.tenantCtx.tenantId),
            eq(approvals.status, 'pending_approval'),
          ),
        );
    }
    await recordAudit(req.tenantCtx, 'automation.task_cancelled', 'automation_task', taskId, {
      cancelledApprovalId: existing.approvalId ?? null,
    });
    return { task: updated };
  });

  app.post('/api/automation/tasks/:taskId/retry', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { taskId } = req.params as { taskId: string };
    const [existing] = await db
      .select()
      .from(automationTasks)
      .where(and(eq(automationTasks.id, taskId), eq(automationTasks.tenantId, req.tenantCtx.tenantId)));
    if (!existing) return reply.code(404).send({ error: 'Automation task not found' });
    const project = await getScopedProject(req.tenantCtx.tenantId, existing.projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const result = await executeWorkforceOrchestration({
      db,
      ctx: req.tenantCtx,
      projectId: existing.projectId,
      agentId: existing.agentId as SpecialistAgentId,
      title: `Retry: ${existing.title}`,
      prompt: existing.prompt,
    });
    await recordAudit(req.tenantCtx, 'automation.task_retried', 'automation_task', result.task.id, {
      retriedFromTaskId: taskId,
    });
    return reply.code(201).send({
      retriedFromTaskId: taskId,
      task: result.task,
      execution: {
        status: result.status,
        summary: result.summary,
        steps: result.steps,
        evidence: result.evidence,
        artifacts: result.artifacts,
      },
    });
  });

  app.get('/api/intelligence/adaptive-benchmark', async (req) => {
    requirePermission(req, 'workspace:read');
    return {
      isSyntheticBenchmark: true,
      provenanceNotice:
        'Controlled synthetic benchmark comparing contextual UCB1 strategy selection against a fixed-rule baseline. Live client outcomes are tracked separately via verified experiments.',
      benchmark: runAdaptiveVsFixedBenchmark(40),
    };
  });

  // 11. White-Label Reports (Binary PDF, Print HTML & RFC-4180 CSV) & Prospect Audits
  app.get('/api/projects/:projectId/reports', async (req, reply) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const rows = await db
      .select({
        id: generatedReports.id,
        reportType: generatedReports.reportType,
        format: generatedReports.format,
        title: generatedReports.title,
        targetUrl: generatedReports.targetUrl,
        createdAt: generatedReports.createdAt,
      })
      .from(generatedReports)
      .where(and(eq(generatedReports.tenantId, req.tenantCtx.tenantId), eq(generatedReports.projectId, projectId),
        hasPermission(req.tenantCtx.role, 'members:manage') ? undefined : sql`${generatedReports.reportType} <> 'revenue'`))
      .orderBy(desc(generatedReports.createdAt))
      .limit(30);
    return { reports: rows };
  });

  app.get('/api/reports/:reportId/download', async (req, reply) => {
    requirePermission(req, 'workspace:read');
    const { reportId } = req.params as { reportId: string };
    const [rep] = await db
      .select()
      .from(generatedReports)
      .where(and(eq(generatedReports.id, reportId), eq(generatedReports.tenantId, req.tenantCtx.tenantId)));
    if (!rep || (rep.reportType === 'revenue' && !hasPermission(req.tenantCtx.role, 'members:manage'))) {
      return reply.code(404).send({ error: 'Report not found' });
    }
    if (rep.projectId && !isProjectAllowed(req, rep.projectId)) {
      return reply.code(403).send({ error: 'FORBIDDEN: Your account is not authorised for this project.' });
    }

    reply.header('Cache-Control', 'private, no-store');
    if (rep.format === 'xlsx') {
      return reply.type(workbookMime).header('Content-Disposition', `attachment; filename="${rep.id}.xlsx"`)
        .send(Buffer.from(rep.payloadText,'base64'));
    }
    if (rep.format === 'pdf') {
      const pdfBytes = Buffer.from(rep.payloadText, 'base64');
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="${rep.id}.pdf"`)
        .send(pdfBytes);
    }

    const ct = rep.format === 'csv' ? 'text/csv; charset=utf-8' : rep.format === 'html' ? 'text/html; charset=utf-8' : 'application/json';
    return reply
      .header('Content-Type', ct)
      .header('Content-Disposition', `attachment; filename="${rep.id}.${rep.format}"`)
      .send(rep.payloadText);
  });

  app.post('/api/projects/:projectId/reports/generate', async (req, reply) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const body = req.body as { source?: 'live_observed' | 'imported' | 'demo_seed'; format?: 'html' | 'csv' | 'pdf' | 'xlsx'; dataset?: 'executive' | 'keywords' | 'audits' | 'visibility' | 'opportunities' | 'revenue' };
    const format = body?.format === 'xlsx' ? 'xlsx' : body?.format === 'csv' ? 'csv' : body?.format === 'pdf' ? 'pdf' : 'html';
    const dataset = body?.dataset ?? 'executive';
    if (body?.source !== undefined && (body.source !== 'live_observed' && body.source !== 'imported'
      && !(body.source === 'demo_seed' && project.dataOrigin === 'demo_seed'))) {
      throw httpError(400, 'Select an available evidence source.');
    }
    const hideReferences = dataset === 'revenue' && !hasPermission(req.tenantCtx.role, 'members:manage');

    const currency = /^[A-Z]{3}$/.test(project.currency) ? project.currency : 'project currency';
    const [tenantRow] = await db.select().from(tenants).where(eq(tenants.id, req.tenantCtx.tenantId));
    // CSV and XLSX share one data projection. Refuse excess rows before workbook generation.
    const executive = format === 'html' || format === 'pdf';
    if (format === 'xlsx' && !['keywords','audits','visibility','opportunities','revenue'].includes(dataset))
      throw httpError(400,'Select a supported export dataset.');
    if (!executive && body?.source !== undefined) throw httpError(400,'Tabular exports include all origins.');
    const cap = format === 'xlsx' ? workbookLimit + 1 : 50_000;
    let payloadText = '';
    let title = `${project.name} — ${dataset} report`;

    if (!executive) {
      const [kwRows, auditRows, obsRows, oppRows, revRows] = await Promise.all([
        dataset === 'keywords' ? db.select().from(keywords).where(and(eq(keywords.tenantId, req.tenantCtx.tenantId), eq(keywords.projectId, projectId))).limit(cap) : [],
        dataset === 'audits'
          ? db.select().from(pageAudits).where(and(eq(pageAudits.tenantId, req.tenantCtx.tenantId), eq(pageAudits.projectId, projectId))).limit(cap) : [],
        dataset === 'visibility'
          ? db.select().from(visibilityObservations).where(and(eq(visibilityObservations.tenantId, req.tenantCtx.tenantId), eq(visibilityObservations.projectId, projectId))).limit(cap) : [],
        !['keywords', 'audits', 'visibility', 'revenue'].includes(dataset)
          ? db.select().from(opportunities).where(and(eq(opportunities.tenantId, req.tenantCtx.tenantId), eq(opportunities.projectId, projectId))).orderBy(desc(opportunities.priorityScore)).limit(cap) : [],
        dataset === 'revenue'
          ? db.select().from(revenueEvents).where(and(eq(revenueEvents.tenantId, req.tenantCtx.tenantId), eq(revenueEvents.projectId, projectId))).limit(cap) : [],
      ]);
      const tabular = async (headers: string[], rows: unknown[][]) => format === 'csv' ? buildCsvExport(headers, rows)
        : (await workbook([tenantRow?.whiteLabelBrand?.brandName || 'Ownvero Rank', title].join(' · '), headers, rows)).toString('base64');
      if (dataset === 'keywords') {
        payloadText = await tabular(
          ['Term', 'Cluster', 'Intent', 'Volume', 'Difficulty', 'Rank', 'CPC (minor units)', 'AI Overview', 'Origin', 'CPC Currency', 'Source', 'Record ID', 'Updated At', 'Market', 'Target URL'],
          kwRows.map((k) => [k.term, k.cluster, k.intent, k.monthlyVolume, k.difficulty, k.currentRank, k.cpcPence, k.aiOverviewPresent || null,
            k.source === 'dataforseo' ? 'provider_estimate' : k.dataOrigin,
            k.source === 'dataforseo' || k.source === 'csv_usd' ? 'USD' : k.source === 'csv_gbp' || k.dataOrigin === 'demo_seed' ? 'GBP'
              : k.source === 'csv_eur' ? 'EUR' : null, k.source, k.id, k.updatedAt.toISOString(), k.market, k.targetUrl]),
        );
      } else if (dataset === 'audits') {
        payloadText = await tabular(
          ['URL', 'HTTP Status', 'Readiness', 'Word Count', 'Defects', 'Schema Types', 'Origin', 'Record ID', 'Recorded At', 'Crawl ID', 'Final URL'],
          auditRows.map((a) => [a.url, a.dataOrigin === 'imported' ? null : a.statusCode, a.readinessScore, a.wordCount, a.defects.length, a.structuredDataTypes.join('; '), a.dataOrigin,
            a.id, a.fetchedAt.toISOString(), a.crawlRunId, a.finalUrl]),
        );
      } else if (dataset === 'visibility') {
        payloadText = await tabular(
          ['Prompt', 'Engine', 'Mentioned', 'Recommended', 'Cited', 'Sentiment', 'Cost (cents)', 'Origin', 'Observed At', 'Record ID', 'Collection Method', 'Provider Version', 'Market', 'Language'],
          obsRows.map((o) => [o.query, o.engine, o.mentioned, o.recommended, o.cited, o.sentiment, o.costCents, o.dataOrigin, o.observedAt.toISOString(),
            o.id, o.collectionMethod, o.providerVersion, o.market, o.language]),
        );
      } else if (dataset === 'revenue') {
        payloadText = await tabular(
          ['External Ref', 'Channel', 'Event', 'Landing URL', `Value (${currency})`, 'Origin', 'Occurred At', 'Record ID', 'Adapter'],
          revRows.map((r) => [hideReferences ? null : r.externalRef, r.sourceChannel, r.eventType, r.landingUrl, r.valueCents / 100, r.dataOrigin, r.occurredAt.toISOString(), r.id, r.crmAdapter]),
        );
      } else {
        payloadText = await tabular(
          ['Priority', 'Title', 'Category', `Est Value (${currency}/mo)`, 'Effort', 'Status', 'Proposed Solution', 'Success Criteria', 'Origin', 'Record ID', 'Created At'],
          oppRows.map((o) => [o.priorityScore, o.title, o.category, o.estimatedMonthlyValueCents / 100, o.effortLevel, o.status, o.proposedSolution, o.successCriteria, o.dataOrigin, o.id, o.createdAt.toISOString()]),
        );
      }
    } else {
      const [crawlRows, summary] = await Promise.all([
        db.select().from(crawlRuns).where(and(eq(crawlRuns.tenantId, req.tenantCtx.tenantId), eq(crawlRuns.projectId, projectId))).orderBy(desc(crawlRuns.startedAt)).limit(1),
        computeExecutiveSummarySql(db, req.tenantCtx.tenantId, project, body?.source, 10),
      ]);
      const reportData = {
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
      };
      if (format === 'pdf') {
        title = `${project.name} — White-Label Executive Report (PDF)`;
        payloadText = buildWhiteLabelPdfReport(reportData).toString('base64');
      } else {
        title = `${project.name} — White-Label Executive Report`;
        payloadText = buildWhiteLabelHtmlReport(reportData);
      }
    }

    const id = `rep_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const [saved] = await db
      .insert(generatedReports)
      .values({
        id,
        tenantId: req.tenantCtx.tenantId,
        projectId,
        reportType: hideReferences ? 'revenue_summary' : dataset,
        format,
        title,
        payloadText,
        createdBy: req.tenantCtx.userId,
      })
      .returning();

    return reply.code(201).send({
      report: { id: saved!.id, title: saved!.title, format: saved!.format, reportType: saved!.reportType, createdAt: saved!.createdAt },
      payloadText: format === 'pdf' || format === 'xlsx' ? undefined : payloadText,
      downloadUrl: `/api/reports/${saved!.id}/download`,
    });
  });

  app.post('/api/reports/prospect-audit', async (req, reply) => {
    requirePermission(req, 'research:run');
    const body = req.body as { url?: string; prospectName?: string; html?: string };
    if (!body?.url?.trim()) return reply.code(400).send({ error: 'url is required' });
    let safeUrl: string;
    try {
      safeUrl = assertSafeOutboundUrl(body.url.trim());
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Invalid prospect URL' });
    }
    const [tenantRow] = await db.select().from(tenants).where(eq(tenants.id, req.tenantCtx.tenantId));

    const auditOrigin = body.html ? 'imported' : 'live_observed';
    const audit = body.html
      ? {
          // The offline HTML analyser has numeric transport inputs. Skip both checks
          // and expose missing observations explicitly in the prospect response.
          ...auditHtmlDocument({ url: safeUrl, statusCode: 0, html: body.html, responseTimeMs: 0, dataOrigin: 'imported' }),
          statusCode: null, responseTimeMs: null,
        }
      : await crawlLiveUrl(safeUrl);

    const html = buildWhiteLabelHtmlReport({
      brand: tenantRow?.whiteLabelBrand ?? null,
      projectName: body.prospectName?.trim() || new URL(safeUrl).hostname,
      primaryDomain: new URL(safeUrl).hostname,
      market: 'Unspecified',
      prospect: true,
      evidenceOrigin: auditOrigin,
      revenueEvents: 0,
      kpis: {
        citationRatePct: 0,
        citationSampleSize: 0,
        avgReadinessScore: audit.readinessScore,
        auditedPages: 1,
        openOpportunities: audit.defects.length,
        attributedRevenueCents: 0,
        monthlySpendCents: 0,
      },
      topOpportunities: audit.defects.slice(0, 8).map((d, i) => ({
        title: d.message,
        priorityScore: Math.max(50, 95 - i * 6),
        category: d.category,
        proposedSolution: d.recommendation,
        successCriteria: `Resolve ${d.code} on ${safeUrl}`,
        dataOrigin: auditOrigin,
      })),
      groupedIssues: audit.defects.map((d) => ({
        code: d.code,
        severity: d.severity,
        affectedCount: 1,
        recommendation: d.recommendation,
      })),
    });

    const id = `rep_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
    await db.insert(generatedReports).values({
      id,
      tenantId: req.tenantCtx.tenantId,
      projectId: null,
      reportType: 'prospect_audit',
      format: 'html',
      title: `Prospect Audit — ${body.prospectName?.trim() || new URL(safeUrl).hostname}`,
      targetUrl: safeUrl,
      payloadText: html,
      createdBy: req.tenantCtx.userId,
    });

    return reply.code(201).send({ reportId: id, audit, html });
  });

  // 12. Saved Views & Tenant White-Label Settings
  app.get('/api/saved-views', async (req) => {
    requirePermission(req, 'workspace:read');
    const rows = await db
      .select()
      .from(savedViews)
      .where(and(eq(savedViews.tenantId, req.tenantCtx.tenantId), eq(savedViews.userId, req.tenantCtx.userId)))
      .orderBy(desc(savedViews.createdAt));
    return { savedViews: rows };
  });

  app.post('/api/saved-views', async (req, reply) => {
    requirePermission(req, 'workspace:read');
    const body = req.body as { projectId?: string; section?: string; name?: string; filters?: Record<string, unknown> };
    if (!body?.section?.trim() || !body?.name?.trim()) {
      return reply.code(400).send({ error: 'section and name are required' });
    }
    if (body.projectId) {
      const scoped = await getScopedProject(req.tenantCtx.tenantId, body.projectId);
      if (!scoped) return reply.code(404).send({ error: 'Project not found' });
    }
    const [created] = await db
      .insert(savedViews)
      .values({
        id: `view_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
        tenantId: req.tenantCtx.tenantId,
        projectId: body.projectId ?? null,
        userId: req.tenantCtx.userId,
        section: body.section.trim(),
        name: body.name.trim(),
        filters: body.filters ?? {},
      })
      .returning();
    return reply.code(201).send({ savedView: created });
  });

  app.delete('/api/saved-views/:viewId', async (req) => {
    requirePermission(req, 'workspace:read');
    const { viewId } = req.params as { viewId: string };
    await db
      .delete(savedViews)
      .where(and(eq(savedViews.id, viewId), eq(savedViews.tenantId, req.tenantCtx.tenantId), eq(savedViews.userId, req.tenantCtx.userId)));
    return { deleted: true };
  });

  app.patch('/api/tenant/branding', async (req, reply) => {
    requirePermission(req, 'tenant:admin');
    const body = req.body as { brandName?: string; accentHex?: string; reportFooter?: string };
    const [updated] = await db
      .update(tenants)
      .set({
        whiteLabelBrand: {
          brandName: body.brandName?.trim() || 'Ownvero Rank Search Intelligence',
          accentHex: body.accentHex?.trim() || '#9a672e',
          reportFooter: body.reportFooter?.trim() || 'Generated by Ownvero Rank · Evidence-led Search Intelligence',
        },
      })
      .where(eq(tenants.id, req.tenantCtx.tenantId))
      .returning();
    return { tenant: updated };
  });
}
