import crypto from 'node:crypto';
import { vaultKey } from './credential-scope.js';
import { publicationDestination } from '@ownvero-rank/content-execution';
import { checkCrawlHost } from './crawl-worker.js';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import {
  and, sql,
  approvals,
  auditLogs,
  automationTasks,
  backlinks,
  contentDocuments,
  crawlRuns,
  desc,
  encryptedSecrets,
  decryptSecret,
  encryptSecret,
  eq,
  experiments,
  inArray,
  jobs,
  keywords,
  opportunities,
  pageAudits,
  projects,
  prompts,
  publishConnectors,
  revenueEvents,
  strategyMemory,
  tenants,
  visibilityObservations,
  type OwnveroRankDb,
} from '@ownvero-rank/db';
import {
  assertSafeOutboundUrl, assertStandardSerpQuery, dataForSeoLocation,
  evaluateLicense, hasPermission,
  type EngineId,
  type TenantContext,
} from '@ownvero-rank/contracts';
import { registerBillingReviews } from './billing.js';
import { BudgetExceededError, DurableJobQueue } from '@ownvero-rank/jobs';
import {
  drainQueue,
  estimateProbeCostCents,
  JOB_TYPES,
  persistAudit,
  persistObservation,
  resolveProviderKeys,
  runClaimedJob,
} from './job-runtime.js';
import { registerClientPortal } from './client-portal.js';
import { registerBackups } from './backup-routes.js';
import { registerDeletion } from './deletion.js';
import { assertTenantNotSuspended, registerGovernanceRoutes } from './governance.js';
import { readPortfolio } from './portfolio.js';
import type { EvidenceSource, WindowKey } from '@ownvero-rank/contracts';
import { MEASUREMENT_WINDOW_MS, measureExperimentOutcome } from './outcomes.js';
import { httpError, isProjectAllowed, registerAuth, requirePermission } from './auth.js';
import { registerSearchPerformance } from './search-performance.js';
import { registerWebsiteInvestigation } from './website-investigation.js';
import { registerPageIntelligence } from './page-intelligence.js';
import { registerProjectScopeGuard } from './project-scope-guard.js';
import { registerEditorialRoutes } from './editorial.js';
import { registerCompletionRoutes } from './completion-routes.js';
import { registerTechnicalDepthRoutes } from './technical-depth-routes.js';
import { registerFinalWorkflowsV21Routes } from './final-workflows-v21.js';
import { registerSearchIntelligenceV21 } from './search-intelligence-v21.js';
import { registerAiVisibilityV21 } from './ai-visibility-v21.js';
import { registerPlatformDepthV21 } from './platform-depth-v21.js';
import { registerAgencyV21 } from './agency-v21.js';
import { synthesizeAndPersistOpportunities } from './workforce-runtime.js';
import {
  analyzeServerLogs,
  auditHtmlDocument,
  classifyKeywordIntent,
  clusterKeywordsDeterministically,
  computeContentSimhash,
  crawlLiveUrl,
  discoverSite,
  extractHreflangLinks,
  runCustomExtractions,
  type CustomExtractionRule,
} from '@ownvero-rank/search-infra';
import {
  ENGINE_CAPABILITIES,
  executeVisibilityProbe,
  probeAvailability, validateProbeTarget, ProviderUnavailableError,
  summarizeVisibilityObservations,
} from '@ownvero-rank/ai-visibility';
import {
  aggregateAnonymisedBenchmarks,
  buildProjectKnowledgeGraph,
  buildRolledBackStrategy,
  detectStrategyRegression,
  diagnoseCitationFailure,
  evaluateFactualFidelity,
  learnFromVerifiedOutcome,
  runPreApprovalOptimisationLoop,
  type StrategyRecord,
} from '@ownvero-rank/intelligence';
import {
  auditAgentCommerceReadiness,
  computeLineDiff,
  EXECUTABLE_WORKFORCE,
  generateEvidenceLedBrief,
  normalizeOwnveroCrmEvent,
} from '@ownvero-rank/content-execution';

declare module 'fastify' {
  interface FastifyRequest {
    rawBody?: string;
  }
}

export interface ApiServerOptions {
  db: OwnveroRankDb;
  /** AES-256-GCM key material for the credential vault. Required: there is no default. */
  masterKey: string;
  enableLogger?: boolean;
  /** Exact origins allowed to call the API with credentials. Same-origin (proxied) needs none. */
  allowedOrigins?: string[];
  secureCookies?: boolean;
  bootstrapToken?: string;
  /** Production: refuse first-owner setup unless a bootstrap token is configured (fail closed). */
  requireBootstrapToken?: boolean;
  onBootstrap?: (userId: string) => Promise<void>;
  /** Shared secret for the bounded cron tick (Vercel Cron sends `Authorization: Bearer <CRON_SECRET>`). */
  cronSecret?: string;
  /** Optional fetch implementation for deterministic provider testing without external network calls. */
  fetchImpl?: typeof fetch;
}

const WEBHOOK_TOLERANCE_MS = 5 * 60 * 1000;

export async function buildApiServer(options: ApiServerOptions): Promise<FastifyInstance> {
  const { db } = options;
  const masterKey = options.masterKey;
  if (!masterKey || masterKey.length < 32) {
    throw new Error('OWNVERO_RANK_MASTER_KEY must be provided and at least 32 characters');
  }
  const queue = new DurableJobQueue(db);

  const app = Fastify({
    logger: options.enableLogger ?? false,
    bodyLimit: 2 * 1024 * 1024,
  });

  await app.register(cors, {
    origin: (origin, cb) => cb(null, !origin || (options.allowedOrigins ?? []).includes(origin)),
    credentials: true,
  });

  // Keep the exact request bytes so webhook signatures can be verified.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    const text = typeof body === 'string' ? body : body.toString('utf8');
    req.rawBody = text;
    if (!text) return done(null, {});
    try {
      done(null, JSON.parse(text));
    } catch {
      done(httpError(400, 'Malformed JSON body'), undefined);
    }
  });
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
      },
    },
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  });
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });

  await registerAuth(app, {
    db,
    secureCookies: options.secureCookies ?? false,
    bootstrapToken: options.bootstrapToken,
    requireBootstrapToken: options.requireBootstrapToken,
    onBootstrap: options.onBootstrap,
  });
  registerProjectScopeGuard(app, db);
  const inlineWorkerId = `api-${crypto.randomUUID().slice(0, 8)}`;

  async function recordAudit(
    ctx: TenantContext,
    action: string,
    resourceType: string,
    resourceId: string,
    metadata?: Record<string, unknown>,
  ) {
    await db.insert(auditLogs).values({
      id: `aud_${crypto.randomUUID().slice(0, 12)}`,
      tenantId: ctx.tenantId,
      actorId: ctx.userId,
      action,
      resourceType,
      resourceId,
      metadata: metadata ?? {},
    });
  }

  // Health & Licensing status
  app.get('/api/health', async () => ({
    status: 'ok',
    service: 'ownvero-rank-api',
    timestamp: new Date().toISOString(),
  }));

  app.get('/api/tenant', async (req, reply) => {
    requirePermission(req, 'workspace:read');
    const [tenant] = await db.select().from(tenants).where(eq(tenants.id, req.tenantCtx.tenantId));
    if (!tenant) return reply.code(404).send({ error: 'Tenant not found' });
    return {
      tenant: {
        id: tenant.id,
        name: tenant.name,
        slug: tenant.slug,
        licenseTier: tenant.licenseTier,
        licenseKeyMasked: `${tenant.licenseKey.slice(0, 8)}••••${tenant.licenseKey.slice(-4)}`,
        whiteLabelBrand: tenant.whiteLabelBrand,
        license: evaluateLicense(tenant.licenseTier, tenant.licenseKey),
      },
      actor: req.tenantCtx,
    };
  });

  async function assertProjectQuota(tenantId: string): Promise<string | null> {
    const [tenant] = await db.select().from(tenants).where(eq(tenants.id, tenantId));
    if (!tenant) return 'Tenant not found';
    const ent = evaluateLicense(tenant.licenseTier, tenant.licenseKey);
    const existing = await db.select({ id: projects.id }).from(projects).where(eq(projects.tenantId, tenantId));
    if (existing.length >= ent.maxProjects) {
      return `License tier "${ent.tier}" allows up to ${ent.maxProjects} projects. Upgrade your perpetual license key to add more.`;
    }
    return null;
  }

  // 1. Projects (Agency Workspace + Onboarding)
  app.get('/api/projects', async (req) => {
    requirePermission(req, 'workspace:read');
    const rows = await db
      .select()
      .from(projects)
      .where(eq(projects.tenantId, req.tenantCtx.tenantId))
      .orderBy(desc(projects.createdAt));
    return { projects: rows.filter((r) => isProjectAllowed(req, r.id)) };
  });

  app.post('/api/projects', async (req, reply) => {
    requirePermission(req, 'projects:manage');
    const quotaErr = await assertProjectQuota(req.tenantCtx.tenantId);
    if (quotaErr) return reply.code(403).send({ code: 'LICENSE_LIMIT', error: quotaErr });
    const body = req.body as {
      name?: string;
      primaryDomain?: string;
      brandAliases?: string[];
      competitors?: Array<{ name: string; domain: string }>;
      market?: string;
      language?: string;
      monthlyBudgetCents?: number;
      benchmarkOptIn?: boolean;
    };
    if (!body?.name || !body?.primaryDomain) {
      return reply.code(400).send({ error: 'name and primaryDomain are required' });
    }
    const id = `proj_${crypto.randomUUID().slice(0, 10)}`;
    const slug = body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + id.slice(-4);
    const [created] = await db
      .insert(projects)
      .values({
        id,
        tenantId: req.tenantCtx.tenantId,
        slug,
        name: body.name.trim(),
        primaryDomain: body.primaryDomain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''),
        brandAliases: body.brandAliases ?? [body.name.trim()],
        competitors: body.competitors ?? [],
        market: body.market ?? 'UK',
        language: body.language ?? 'en-GB',
        monthlyBudgetCents: body.monthlyBudgetCents ?? 40000,
        benchmarkOptIn: Boolean(body.benchmarkOptIn),
        dataOrigin: 'live_observed',
      })
      .returning();

    await recordAudit(req.tenantCtx, 'project.created', 'project', id, { domain: created?.primaryDomain });
    return reply.code(201).send({ project: created });
  });

  // Helper to verify project belongs to calling tenant
  async function getScopedProject(tenantId: string, projectId: string) {
    const [proj] = await db
      .select()
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.tenantId, tenantId)));
    return proj ?? null;
  }

  // ── Onboarding: website address → evidence-backed discovery → confirmed workspace ──
  const OPERATING_MODES = {
    essentials: { auditEveryMinutes: 7 * 1440, probePrompts: 0, probeEveryMinutes: 0, defaultBudgetCents: 0 },
    professional: { auditEveryMinutes: 7 * 1440, probePrompts: 5, probeEveryMinutes: 7 * 1440, defaultBudgetCents: 5000 },
    autonomous: { auditEveryMinutes: 1440, probePrompts: 10, probeEveryMinutes: 1440, defaultBudgetCents: 15000 },
  } as const;
  type OperatingMode = keyof typeof OPERATING_MODES;

  app.post('/api/onboarding/discover', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    requirePermission(req, 'projects:manage');
    const body = (req.body ?? {}) as { url?: string; language?: string };
    if (!body.url?.trim()) return reply.code(400).send({ error: 'A website address is required' });
    try {
      const discovery = await discoverSite(body.url, { language: body.language });
      return { discovery };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Discovery failed';
      return reply.code(/SSRF_BLOCKED|Invalid URL/.test(message) ? 400 : 502).send({ error: message });
    }
  });

  app.post('/api/onboarding/complete', async (req, reply) => {
    requirePermission(req, 'projects:manage');
    const body = (req.body ?? {}) as {
      url?: string; name?: string; market?: string; language?: string; objective?: string; mode?: string;
      monthlyBudgetCents?: number; approvePaidMonitoring?: boolean; description?: string; offerings?: string[]; audiences?: string[];
      competitors?: Array<{ name?: string; domain?: string }>; keywords?: string[]; prompts?: string[]; pages?: string[];
    };
    const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
    const list = (v: unknown, max: number, len = 120) => (Array.isArray(v) ? v.map((x) => str(x, len)).filter(Boolean).slice(0, max) : []);
    let siteUrl: URL;
    try {
      siteUrl = new URL(assertSafeOutboundUrl(/^https?:\/\//i.test(str(body.url, 500)) ? str(body.url, 500) : `https://${str(body.url, 500)}`));
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Invalid website address' });
    }
    const name = str(body.name, 120);
    if (!name) return reply.code(400).send({ error: 'Confirm the business name' });
    const quotaErr = await assertProjectQuota(req.tenantCtx.tenantId);
    if (quotaErr) return reply.code(403).send({ code: 'LICENSE_LIMIT', error: quotaErr });
    const mode: OperatingMode = (['essentials', 'professional', 'autonomous'] as const).includes(body.mode as OperatingMode) ? (body.mode as OperatingMode) : 'essentials';
    const plan = OPERATING_MODES[mode];
    const budget = Number.isFinite(body.monthlyBudgetCents) ? Math.max(0, Math.min(10_000_000, Math.round(body.monthlyBudgetCents!))) : plan.defaultBudgetCents;
    const domain = siteUrl.hostname.replace(/^www\./, '');
    const competitors = (Array.isArray(body.competitors) ? body.competitors : [])
      .map((c) => ({ name: str(c?.name, 80), domain: str(c?.domain, 120).toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '') }))
      .filter((c) => c.name)
      .slice(0, 15);

    const id = `proj_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const [project] = await db
      .insert(projects)
      .values({
        id,
        tenantId: req.tenantCtx.tenantId,
        slug: `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'project'}-${id.slice(-4)}`,
        name,
        primaryDomain: domain,
        additionalDomains: siteUrl.hostname !== domain ? [siteUrl.hostname] : [],
        brandAliases: [name],
        competitors,
        market: str(body.market, 20) || 'UK',
        language: str(body.language, 20) || 'en-GB',
        monthlyBudgetCents: budget,
        objective: str(body.objective, 300) || null,
        operatingMode: mode,
        benchmarkOptIn: false,
        // Facts the user confirmed (their statements), not observations.
        businessProfile: {
          description: str(body.description, 600) || null,
          offerings: list(body.offerings, 20),
          audiences: list(body.audiences, 10),
          sourceUrl: siteUrl.toString(),
          confirmedBy: req.tenantCtx.userId,
          confirmedAt: new Date().toISOString(),
        },
        dataOrigin: 'imported',
      })
      .returning();

    const kw = list(body.keywords, 50, 80);
    if (kw.length) {
      await db.insert(keywords).values(
        kw.map((term) => ({
          id: `kw_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
          tenantId: req.tenantCtx.tenantId,
          projectId: id,
          term,
          cluster: 'Onboarding',
          intent: classifyKeywordIntent(term, [name]),
          market: project!.market,
          monthlyVolume: null,
          difficulty: null,
          cpcPence: null,
          dataOrigin: 'derived',
          source: 'onboarding',
        })),
      ).onConflictDoNothing();
    }
    const pr = list(body.prompts, 30, 300);
    if (pr.length) {
      await db.insert(prompts).values(
        pr.map((text) => ({ id: `prm_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`, tenantId: req.tenantCtx.tenantId, projectId: id, text, source: 'onboarding', dataOrigin: 'derived' })),
      ).onConflictDoNothing();
    }

    // Recurring work, sized by operating mode and by which providers are actually connected.
    const created: string[] = [];
    const homepage = `${siteUrl.origin}/`;
    created.push((await queue.createSchedule({ tenantId: req.tenantCtx.tenantId, projectId: id, type: 'site_crawl', payload: { seedUrl: homepage, maxPages: 12 }, intervalMinutes: plan.auditEveryMinutes, createdBy: req.tenantCtx.userId, firstRunAt: new Date(Date.now() + plan.auditEveryMinutes * 60_000) })).id);
    const keys = await resolveProviderKeys(db, masterKey, req.tenantCtx.tenantId, id);
    const candidateEngines: EngineId[] = ['perplexity', 'chatgpt', 'gemini', 'claude', 'grok', 'google_ai_overviews', 'google_ai_mode', 'copilot'];
    const liveEngines = candidateEngines.filter((e) => probeAvailability(e, keys).available);
    let monitoring: { status: 'scheduled' | 'not_in_plan' | 'needs_provider_key' | 'needs_approval'; engines: string[]; prompts: number } = { status: 'not_in_plan', engines: [], prompts: 0 };
    if (plan.probePrompts > 0 && pr.length) {
      if (body.approvePaidMonitoring !== true || budget <= 0) monitoring = { status: 'needs_approval', engines: [], prompts: 0 };
      else if (!liveEngines.length) monitoring = { status: 'needs_provider_key', engines: [], prompts: 0 };
      else {
        const chosen = pr.slice(0, plan.probePrompts);
        for (const engine of liveEngines) {
          for (const query of chosen) {
            created.push((await queue.createSchedule({ tenantId: req.tenantCtx.tenantId, projectId: id, type: 'ai_visibility_probe', payload: { query, engine }, intervalMinutes: plan.probeEveryMinutes, estimatedCostCents: estimateProbeCostCents(engine), createdBy: req.tenantCtx.userId })).id);
          }
        }
        monitoring = { status: 'scheduled', engines: liveEngines, prompts: chosen.length };
      }
    }

    // Initial bounded findings: audit the homepage and key pages now (≤ ~12s), queue the rest.
    const pageSet = new Set<string>([homepage]);
    for (const p of list(body.pages, 30, 500)) {
      try {
        const u = new URL(p);
        if (u.hostname.replace(/^www\./, '') === domain && pageSet.size < 10) pageSet.add(assertSafeOutboundUrl(u.toString()));
      } catch { /* skip invalid */ }
    }
    const jobIds: string[] = [];
    for (const url of pageSet) {
      const { job } = await queue.enqueue({ tenantId: req.tenantCtx.tenantId, projectId: id, type: 'site_audit', idempotencyKey: `onboard:${id}:${url}`, payload: { url } });
      jobIds.push(job.id);
    }
    const deadline = Date.now() + Number(process.env.OWNVERO_RANK_ONBOARD_INLINE_MS ?? 12_000);
    let completedAudits = 0;
    for (const jobId of jobIds) {
      if (Date.now() > deadline) break;
      const claimed = await queue.claimById(jobId, inlineWorkerId);
      if (!claimed) continue;
      const done = await runClaimedJob(db, queue, masterKey, claimed, inlineWorkerId);
      if (done?.status === 'completed') completedAudits += 1;
    }

    // Automatically generate initial prioritised opportunities from completed bounded findings
    const initialOpportunities = await synthesizeAndPersistOpportunities(db, req.tenantCtx.tenantId, id).catch(() => []);

    await recordAudit(req.tenantCtx, 'onboarding.completed', 'project', id, {
      mode,
      keywords: kw.length,
      prompts: pr.length,
      paidMonitoringApproved: body.approvePaidMonitoring === true,
      monitoring, budgetCents: budget,
      schedules: created.length,
      initialOpportunities: initialOpportunities.length,
    });
    return reply.code(201).send({
      project,
      portfolio: { keywords: kw.length, prompts: pr.length },
      schedules: created.length,
      monitoring,
      initialAudit: { pages: pageSet.size, completed: completedAudits, queued: pageSet.size - completedAudits },
      opportunitiesGenerated: initialOpportunities.length,
    });
  });

  app.get('/api/portfolio', async (req, reply) => {
    requirePermission(req, 'workspace:read');
    const { range = '30d', source } = req.query as { range?: WindowKey; source?: EvidenceSource };
    if (!['7d', '30d', '90d', 'all'].includes(range) ||
      (source !== undefined && !['live_observed', 'demo_seed', 'imported'].includes(source))) {
      return reply.code(400).send({ error: 'Unsupported date range or evidence source' });
    }
    const portfolio = await readPortfolio(db, req.tenantCtx.tenantId, range, source);
    return { ...portfolio, projects: portfolio.projects.filter((p) => isProjectAllowed(req, p.projectId)) };
  });

  // 2. Command Centre unified overview
  app.get('/api/projects/:projectId/overview', async (req, reply) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const canManage = hasPermission(req.tenantCtx.role, 'members:manage');
    const canResearch = hasPermission(req.tenantCtx.role, 'research:run');
    const compact = (req.query as { view?: string }).view === 'workspace';
    const keywordScope = and(eq(keywords.tenantId, req.tenantCtx.tenantId), eq(keywords.projectId, projectId));
    const auditScope = and(eq(pageAudits.tenantId, req.tenantCtx.tenantId), eq(pageAudits.projectId, projectId));
    const [
      kwRows,
      obsRows,
      auditRows,
      oppRows,
      expRows,
      apprRows,
      revRows,
      stratRows,
      jobRows,
      crawlRows,
      promptRows,
      connectorRows,
      taskRows,
      backlinkRows, keywordTotals, auditTotals,
    ] = await Promise.all([
      compact
        ? db.select().from(keywords).where(keywordScope).orderBy(sql`${keywords.monthlyVolume} DESC NULLS LAST`, keywords.id).limit(200)
        : db.select().from(keywords).where(keywordScope),
      db
        .select()
        .from(visibilityObservations)
        .where(and(eq(visibilityObservations.tenantId, req.tenantCtx.tenantId), eq(visibilityObservations.projectId, projectId)))
        .orderBy(desc(visibilityObservations.observedAt)),
      compact
        ? db.select().from(pageAudits).where(auditScope).orderBy(desc(pageAudits.fetchedAt), pageAudits.id).limit(100)
        : db.select().from(pageAudits).where(auditScope).orderBy(desc(pageAudits.fetchedAt)),
      db
        .select()
        .from(opportunities)
        .where(and(eq(opportunities.tenantId, req.tenantCtx.tenantId), eq(opportunities.projectId, projectId)))
        .orderBy(desc(opportunities.priorityScore)),
      db.select().from(experiments).where(and(eq(experiments.tenantId, req.tenantCtx.tenantId), eq(experiments.projectId, projectId))),
      db.select().from(approvals).where(and(eq(approvals.tenantId, req.tenantCtx.tenantId), eq(approvals.projectId, projectId))),
      db.select().from(revenueEvents).where(and(eq(revenueEvents.tenantId, req.tenantCtx.tenantId), eq(revenueEvents.projectId, projectId))),
      db.select().from(strategyMemory).where(eq(strategyMemory.tenantId, req.tenantCtx.tenantId)),
      db.select().from(jobs).where(and(eq(jobs.tenantId, req.tenantCtx.tenantId), eq(jobs.projectId, projectId))).orderBy(desc(jobs.createdAt)),
      db
        .select()
        .from(crawlRuns)
        .where(and(eq(crawlRuns.tenantId, req.tenantCtx.tenantId), eq(crawlRuns.projectId, projectId)))
        .orderBy(desc(crawlRuns.startedAt))
        .limit(10),
      db
        .select()
        .from(prompts)
        .where(and(eq(prompts.tenantId, req.tenantCtx.tenantId), eq(prompts.projectId, projectId)))
        .orderBy(desc(prompts.createdAt)),
      db
        .select({
          id: publishConnectors.id,
          kind: publishConnectors.kind,
          name: publishConnectors.name,
          config: publishConnectors.config,
          enabled: publishConnectors.enabled,
          lastVerifiedAt: publishConnectors.lastVerifiedAt,
          createdAt: publishConnectors.createdAt,
        })
        .from(publishConnectors)
        .where(and(eq(publishConnectors.tenantId, req.tenantCtx.tenantId), eq(publishConnectors.projectId, projectId))),
      db
        .select()
        .from(automationTasks)
        .where(and(eq(automationTasks.tenantId, req.tenantCtx.tenantId), eq(automationTasks.projectId, projectId)))
        .orderBy(desc(automationTasks.createdAt))
        .limit(25),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(backlinks)
        .where(and(eq(backlinks.tenantId, req.tenantCtx.tenantId), eq(backlinks.projectId, projectId))),
      compact ? db.select({ count: sql<number>`count(*)::int` }).from(keywords).where(keywordScope) : [],
      compact ? db.select({ count: sql<number>`count(*)::int`, score: sql<number>`avg(readiness_score)` }).from(pageAudits).where(auditScope) : [],
    ]);

    const visibilitySummary = summarizeVisibilityObservations(
      obsRows.map((o) => ({
        engine: o.engine,
        mentioned: o.mentioned,
        cited: o.cited,
        recommended: o.recommended,
        sentimentScore: o.sentimentScore,
        costCents: o.costCents,
        citations: (o.citations as Array<{ normalizedDomain: string; belongsToBrand: boolean }>) ?? [],
      })),
    );

    const knowledgeGraph = buildProjectKnowledgeGraph({
      project: {
        id: project.id,
        name: project.name,
        primaryDomain: project.primaryDomain,
        competitors: project.competitors,
      },
      keywords: kwRows,
      observations: obsRows.map((o) => ({
        query: o.query,
        engine: o.engine,
        cited: o.cited,
        citations: (o.citations as Array<{ normalizedDomain: string; belongsToBrand: boolean; belongsToCompetitor: string | null }>) ?? [],
      })),
      revenueEvents: revRows,
    });

    const totalRevenueCents = revRows.reduce((s, r) => s + r.valueCents, 0);
    const avgReadiness =
      auditRows.length > 0 ? Math.round(auditRows.reduce((s, a) => s + a.readinessScore, 0) / auditRows.length) : 0;

    return {
      project,
      kpis: {
        mentionRatePct: Math.round(visibilitySummary.mentionRate.rate * 1000) / 10,
        citationRatePct: Math.round(visibilitySummary.citationRate.rate * 1000) / 10,
        mentionCI: visibilitySummary.mentionRate,
        citationCI: visibilitySummary.citationRate,
        avgReadinessScore: Math.round(auditTotals[0]?.score ?? avgReadiness),
        keywordCount: keywordTotals[0]?.count ?? kwRows.length,
        auditCount: auditTotals[0]?.count ?? auditRows.length,
        openOpportunities: oppRows.filter((o) => o.status === 'open').length,
        pendingApprovals: apprRows.filter((a) => a.status === 'pending_approval').length,
        activeExperiments: expRows.length,
        attributedRevenueCents: totalRevenueCents,
        monthlySpendCents: project.monthlySpendCents,
        monthlyBudgetCents: project.monthlyBudgetCents,
        backlinksCount: backlinkRows[0]?.count ?? 0,
        trackedPromptsCount: promptRows.length,
      },
      visibilitySummary,
      keywordClusters: clusterKeywordsDeterministically(kwRows),
      keywords: kwRows,
      observations: canResearch ? obsRows : obsRows.map(row => ({
        ...row, rawResponseText: '', rawResponseRestricted: true, brandDetection: {},
      })),
      audits: auditRows,
      crawls: crawlRows,
      prompts: promptRows,
      opportunities: oppRows,
      experiments: expRows,
      approvals: canManage ? apprRows : apprRows.map(row => ({
        ...row, beforeSnapshot: null, afterSnapshot: null, externalVerification: null, decisionNotes: null,
      })),
      connectors: canManage ? connectorRows : connectorRows.map(row => ({ ...row, config: {} })),
      automationTasks: taskRows,
      revenueEvents: canManage ? revRows : revRows.map(row => ({ ...row, externalRef: null })),
      strategies: stratRows,
      jobs: jobRows.map(job => readableJob(req, job)),
      knowledgeGraph,
      workforce: EXECUTABLE_WORKFORCE,
      canReviewBilling: req.authKind === 'session' && req.tenantCtx.role === 'owner',
      engines: Object.values(ENGINE_CAPABILITIES).map(cap => ({
        ...cap, reservationCents: cap.importOnlyReason ? null : estimateProbeCostCents(cap.engine),
      })),
    };
  });

  // 3. SEO Intelligence: add keyword
  app.post('/api/projects/:projectId/keywords', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const body = req.body as {
      term?: string;
      cluster?: string;
      monthlyVolume?: number;
      difficulty?: number;
      currentRank?: number | null;
      targetUrl?: string;
    };
    if (!body?.term) return reply.code(400).send({ error: 'term is required' });

    const intent = classifyKeywordIntent(body.term, project.brandAliases);
    const id = `kw_${crypto.randomUUID().slice(0, 10)}`;
    const [created] = await db
      .insert(keywords)
      .values({
        id,
        tenantId: req.tenantCtx.tenantId,
        projectId,
        term: body.term.trim(),
        cluster: body.cluster?.trim() || 'Uncategorized',
        intent,
        market: project.market,
        // Unknown until a data provider or import supplies them. Never defaulted.
        monthlyVolume: body.monthlyVolume ?? null,
        difficulty: body.difficulty ?? null,
        currentRank: body.currentRank ?? null,
        targetUrl: body.targetUrl ?? `https://${project.primaryDomain}/`,
        aiOverviewPresent: false,
        dataOrigin: body.monthlyVolume != null || body.difficulty != null ? 'imported' : 'derived',
        source: 'manual',
      })
      .returning();

    return reply.code(201).send({ keyword: created });
  });

  // 4. Website Intelligence: Live URL Crawl or HTML Paste Audit (SSRF-protected)
  app.post('/api/projects/:projectId/audits', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const body = req.body as { url?: string; html?: string; customRules?: CustomExtractionRule[] };
    if (!body?.url) return reply.code(400).send({ error: 'url is required' });

    let safeUrl: string;
    try {
      safeUrl = assertSafeOutboundUrl(body.url);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Unsafe URL' });
    }

    // Pasted HTML is user-supplied, so it is `imported`; only an Ownvero Rank fetch is `live_observed`.
    let result;
    try {
      result = body.html
        ? auditHtmlDocument({ url: safeUrl, statusCode: 200, html: body.html, responseTimeMs: 0, dataOrigin: 'imported' })
        : await crawlLiveUrl(safeUrl);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Fetch failed';
      return reply.code(/SSRF_BLOCKED/.test(message) ? 400 : 502).send({ error: message });
    }
    const extraDepth = body.html
      ? {
          contentSimhash: computeContentSimhash(body.html).simhash,
          hreflangLinks: extractHreflangLinks(body.html, safeUrl).map((h) => ({ hreflang: h.hreflang, href: h.href })),
          customExtractions: Array.isArray(body.customRules) && body.customRules.length > 0
            ? runCustomExtractions(body.html, body.customRules).map((e) => ({
                name: e.name,
                kind: e.kind,
                values: e.values,
                ...(e.error ? { error: e.error } : {}),
              }))
            : [],
        }
      : undefined;
    const saved = await persistAudit(db, req.tenantCtx.tenantId, projectId, result, extraDepth);
    const id = saved.id;
    const autoOpps = await synthesizeAndPersistOpportunities(db, req.tenantCtx.tenantId, projectId).catch(() => []);

    const commerce = body.html ? auditAgentCommerceReadiness(safeUrl, body.html) : null;
    await recordAudit(req.tenantCtx, 'audit.executed', 'page_audit', id, {
      url: safeUrl,
      readinessScore: result.readinessScore,
      defectCount: result.defects.length,
      autoOpportunities: autoOpps.length,
    });

    return reply.code(201).send({ audit: saved, agentCommerce: commerce, opportunitiesGenerated: autoOpps.length });
  });

  // 5. Crawler Log Intelligence
  app.post('/api/projects/:projectId/crawler-logs/analyze', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const body = req.body as { rawLogs?: string };
    if (!body?.rawLogs) return reply.code(400).send({ error: 'rawLogs is required' });
    const summary = analyzeServerLogs(body.rawLogs);
    return { summary };
  });

  // 6. AI Visibility Probe (Budget-checked + Deduplicated + Honest Provenance)
  app.post('/api/projects/:projectId/visibility/probe', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const body = req.body as {
      query?: string;
      engine?: EngineId;
      replayText?: string;
      replayFormat?: 'text' | 'json';
      idempotencyKey?: string;
    };
    if (typeof body?.query !== 'string' || !body.query.trim() || typeof body?.engine !== 'string'
      || (body.idempotencyKey !== undefined && (typeof body.idempotencyKey !== 'string' || !body.idempotencyKey.trim()))) {
      return reply.code(400).send({ error: 'query and engine are required' });
    }

    if (!Object.hasOwn(ENGINE_CAPABILITIES, body.engine)) return reply.code(400).send({ error: `Unknown engine ${body.engine}` });
    const probeBase = {
      projectId,
      query: body.query,
      engine: body.engine,
      market: project.market,
      language: project.language,
      brandName: project.name,
      brandAliases: project.brandAliases,
      brandDomains: [project.primaryDomain, ...project.additionalDomains],
      competitors: project.competitors,
    };

    // Manually supplied answers are stored as imported evidence: no provider call, no spend.
    if (body.replayText !== undefined || body.replayFormat !== undefined) {
      if (typeof body.replayText !== 'string' || !body.replayText.trim()
        || (body.replayFormat !== undefined && !['text', 'json'].includes(body.replayFormat))) {
        throw httpError(400, 'A non-empty answer is required for import.');
      }
      const obs = await executeVisibilityProbe({ ...probeBase,
        replayResponse: { text: body.replayText, format: body.replayFormat, dataOrigin: 'imported' },
      }).catch(() => { throw httpError(400, 'The saved response does not match this surface or format.'); });
      const saved = await persistObservation(db, req.tenantCtx.tenantId, projectId, obs);
      return reply.code(201).send({ observation: saved, deduplicated: false });
    }

    // Missing data stays missing: no key or no adapter means no observation, never a simulation.
    const availability = probeAvailability(body.engine, await resolveProviderKeys(db, masterKey, req.tenantCtx.tenantId, projectId));
    if (!availability.available) {
      return reply.code(409).send({ error: availability.reason, code: 'PROVIDER_UNAVAILABLE', remediation: availability.remediation });
    }

    try { validateProbeTarget(body.engine, body.query, project.market); }
    catch (err) { throw httpError(400, (err as Error).message); }

    const idemKey = body.idempotencyKey ?? `probe:${projectId}:${body.engine}:${body.query.trim().toLowerCase()}:${new Date().toISOString().slice(0, 13)}`;
    let enq;
    try {
      enq = await queue.enqueue({
        tenantId: req.tenantCtx.tenantId,
        projectId,
        type: 'ai_visibility_probe',
        idempotencyKey: idemKey,
        payload: { query: body.query, engine: body.engine },
        estimatedCostCents: estimateProbeCostCents(body.engine),
      });
    } catch (err) {
      if (err instanceof BudgetExceededError) return reply.code(402).send({ error: err.message, code: err.code });
      throw err;
    }

    // A duplicate request never pays or executes twice: return the existing job / observation.
    if (enq.deduplicated) {
      if (enq.job.projectId !== projectId || enq.job.type !== 'ai_visibility_probe' ||
        enq.job.payload.engine !== body.engine || String(enq.job.payload.query).trim().toLowerCase() !== body.query.trim().toLowerCase()) {
        return reply.code(409).send({ error: 'Idempotency key already used for a different request.' });
      }
      const observationId = (enq.job.result as { observationId?: string } | null)?.observationId;
      const [existing] = observationId
        ? await db.select().from(visibilityObservations).where(and(eq(visibilityObservations.id, observationId), eq(visibilityObservations.tenantId, req.tenantCtx.tenantId), eq(visibilityObservations.projectId, projectId)))
        : [];
      return reply.code(existing ? 200 : 202).send({ observation: existing ?? null, job: publicJob(enq.job), deduplicated: true });
    }

    const claimed = await queue.claimById(enq.job.id, inlineWorkerId);
    if (!claimed) return reply.code(202).send({ observation: null, job: publicJob(enq.job), deduplicated: false });
    const done = await runClaimedJob(db, queue, masterKey, claimed, inlineWorkerId);
    if (done?.status !== 'completed') {
      return reply.code(502).send({ error: done?.errorMessage ?? 'Probe failed', job: done });
    }
    const observationId = (done.result as { observationId: string }).observationId;
    const [saved] = await db.select().from(visibilityObservations).where(and(eq(visibilityObservations.id, observationId), eq(visibilityObservations.tenantId, req.tenantCtx.tenantId), eq(visibilityObservations.projectId, projectId)));
    return reply.code(201).send({ observation: saved, job: done, deduplicated: false });
  });

  function crawlRequest(body: Record<string, unknown>) {
    const { maxPages = 12, requestDelayMs = 250 } = body;
    if (typeof maxPages !== 'number' || !Number.isInteger(maxPages) || maxPages < 1 || maxPages > 100_000) {
      throw httpError(400, 'Page limit must be a whole number from 1 to 100,000.');
    }
    if (typeof requestDelayMs !== 'number' || !Number.isInteger(requestDelayMs) || requestDelayMs < 100 || requestDelayMs > 2000) {
      throw httpError(400, 'Request spacing must be 100 to 2,000 milliseconds.');
    }
    try {
      const seed = new URL(assertSafeOutboundUrl(String(body.seedUrl ?? '')));
      seed.hash = '';
      if (seed.href.length > 2048) throw new Error('The seed URL exceeds 2048 characters.');
      return { seedUrl: seed.href, maxPages, requestDelayMs };
    } catch (err) {
      throw httpError(400, err instanceof Error ? err.message : 'Invalid crawl URL.');
    }
  }

  function readableJob(req: FastifyRequest, job: typeof jobs.$inferSelect) {
    if (hasPermission(req.tenantCtx.role, 'research:run')) return publicJob(job);
    return { ...job, idempotencyKey: '', payload: {}, result: null, errorMessage: null, leaseOwner: null };
  }

  function publicJob(job: typeof jobs.$inferSelect) {
    if (!job.result?.crawlCheckpoint) return job;
    const { crawlCheckpoint, ...result } = job.result;
    return { ...job, result };
  }

  app.post('/api/projects/:projectId/crawls/queue', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const { tenantId } = req.tenantCtx;
    const project = await getScopedProject(tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const body = (req.body ?? {}) as Record<string, unknown>;
    const payload = crawlRequest({ ...body, seedUrl: body.seedUrl ?? `https://${project.primaryDomain}/` });
    try {
      checkCrawlHost(payload.seedUrl, payload.maxPages, project);
    } catch (err) {
      throw httpError(400, err instanceof Error ? err.message : 'Invalid crawl host.');
    }
    const key = body.idempotencyKey ?? new Date().toISOString().slice(0, 16);
    if (typeof key !== 'string' || !key.trim() || key.length > 128) throw httpError(400, 'Invalid idempotency key.');
    const digest = crypto.createHash('sha256').update(JSON.stringify([projectId, payload, key])).digest('hex');
    const { job, deduplicated } = await queue.enqueue({
      tenantId, projectId, type: 'site_crawl', payload, idempotencyKey: `site-crawl:${digest}`,
    });
    if (!deduplicated) await recordAudit(req.tenantCtx, 'crawl.queued', 'job', job.id, { projectId, maxPages: payload.maxPages });
    return reply.code(deduplicated ? 200 : 202).send({ job: publicJob(job), deduplicated });
  });

  registerBillingReviews(app, db);

  // Jobs: visibility into background work, with cancellation.
  app.get('/api/projects/:projectId/jobs', async (req, reply) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    if (!(await getScopedProject(req.tenantCtx.tenantId, projectId))) return reply.code(404).send({ error: 'Project not found' });
    const { type } = req.query as { type?: string };
    return { jobs: (await queue.listByProject(req.tenantCtx.tenantId, projectId, 100, type === 'site_crawl' ? type : undefined)).map(job => readableJob(req, job)) };
  });

  app.post('/api/jobs/:jobId/cancel', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { jobId } = req.params as { jobId: string };
    const job = await queue.cancel(req.tenantCtx.tenantId, jobId);
    if (!job) return reply.code(404).send({ error: 'Job not found' });
    await recordAudit(req.tenantCtx, 'job.cancelled', 'job', jobId);
    return { job: publicJob(job) };
  });

  // Schedules: durable recurring audits and monitoring.
  const SCHEDULE_TYPES: Record<string, (payload: Record<string, unknown>) => { payload: Record<string, unknown>; cost: number }> = {
    site_crawl: (p) => ({ payload: crawlRequest(p), cost: 0 }),
    report_generate: (p) => {
      if ((p.format !== undefined && p.format !== 'html') || (p.dataset !== undefined && p.dataset !== 'executive')) {
        throw httpError(400, 'Scheduled reports currently support executive HTML only.');
      }
      return { payload: { format: 'html', dataset: 'executive' }, cost: 0 };
    },
    rank_check: (p) => {
      const term = typeof p.term === 'string' ? p.term.trim() : '';
      const engine = p.engine ?? 'google';
      if (!term || term.length > 300 || (engine !== 'google' && engine !== 'bing')) {
        throw httpError(400, 'Provide a keyword up to 300 characters and a supported engine.');
      }
      return { payload: { term, engine }, cost: 15 };
    },
    site_audit: (p) => {
      const url = assertSafeOutboundUrl(String(p.url ?? ''));
      return { payload: { url }, cost: 0 };
    },
    ai_visibility_probe: (p) => {
      const engine = String(p.engine ?? '') as EngineId;
      const query = String(p.query ?? '').trim();
      if (!Object.hasOwn(ENGINE_CAPABILITIES, engine) || !query || query.length > 1000) throw httpError(400, 'query and a supported engine are required');
      return { payload: { query, engine }, cost: estimateProbeCostCents(engine) };
    },
  };

  app.get('/api/projects/:projectId/schedules', async (req, reply) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    if (!(await getScopedProject(req.tenantCtx.tenantId, projectId))) return reply.code(404).send({ error: 'Project not found' });
    return { schedules: await queue.listSchedules(req.tenantCtx.tenantId, projectId) };
  });

  app.post('/api/projects/:projectId/schedules', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const body = (req.body ?? {}) as { type?: string; payload?: Record<string, unknown>; intervalMinutes?: number; preview?: boolean };
    const build = Object.hasOwn(SCHEDULE_TYPES, String(body.type)) ? SCHEDULE_TYPES[String(body.type)] : undefined;
    if (!build) return reply.code(400).send({ error: `type must be one of ${Object.keys(SCHEDULE_TYPES).join(', ')}` });
    let spec;
    try {
      spec = build(body.payload ?? {});
      if (body.type === 'ai_visibility_probe') validateProbeTarget(spec.payload.engine as EngineId, String(spec.payload.query), project.market);
      if (body.type === 'rank_check') {
        assertStandardSerpQuery(String(spec.payload.term));
        dataForSeoLocation(project.market);
      }
      if (body.type === 'site_crawl') checkCrawlHost(String(spec.payload.seedUrl), Number(spec.payload.maxPages), project);
    } catch (err) {
      if (err instanceof ProviderUnavailableError) return reply.code(409).send({ code: err.code, error: err.message });
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Invalid payload' });
    }
    const intervalMinutes = Number(body.intervalMinutes ?? 1440);
    if (!Number.isInteger(intervalMinutes) || intervalMinutes < 15 || intervalMinutes > 2147483647) return reply.code(400).send({ error: 'Interval must be between 15 and 2147483647 minutes.' });
    if (body.preview !== undefined && typeof body.preview !== 'boolean') return reply.code(400).send({ error: 'preview must be a boolean' });
    if (spec.cost > 0) {
      const keys = await resolveProviderKeys(db, masterKey, req.tenantCtx.tenantId, projectId);
      const available = body.type === 'rank_check' ? !!keys.dataforseo : probeAvailability(spec.payload.engine as EngineId, keys).available;
      if (!available) return reply.code(409).send({ error: 'Configure this provider in Settings before scheduling.', code: 'PROVIDER_UNAVAILABLE' });
    }
    if (body.preview) return { estimatedCostCents: spec.cost, intervalMinutes, type: body.type };
    const schedule = await queue.createSchedule({
      tenantId: req.tenantCtx.tenantId,
      projectId,
      type: String(body.type),
      payload: spec.payload,
      intervalMinutes,
      estimatedCostCents: spec.cost,
      createdBy: req.tenantCtx.userId,
    });
    await recordAudit(req.tenantCtx, 'schedule.created', 'schedule', schedule.id, { type: schedule.type, intervalMinutes });
    return reply.code(201).send({ schedule });
  });

  app.patch('/api/schedules/:scheduleId', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { scheduleId } = req.params as { scheduleId: string };
    const body = (req.body ?? {}) as { enabled?: boolean };
    if (typeof body.enabled !== 'boolean') return reply.code(400).send({ error: 'enabled (boolean) is required' });
    const schedule = await queue.setScheduleEnabled(req.tenantCtx.tenantId, scheduleId, body.enabled);
    return schedule ? { schedule } : reply.code(404).send({ error: 'Schedule not found' });
  });

  app.delete('/api/schedules/:scheduleId', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { scheduleId } = req.params as { scheduleId: string };
    return (await queue.deleteSchedule(req.tenantCtx.tenantId, scheduleId)) ? { deleted: true } : reply.code(404).send({ error: 'Schedule not found' });
  });

  // Bounded background tick for serverless hosts (Vercel Cron). Not a permanent worker:
  // it enqueues due schedules and drains jobs for at most OWNVERO_RANK_CRON_BUDGET_MS.
  app.get('/api/cron/tick', async (req, reply) => {
    if (!options.cronSecret) return reply.code(503).send({ error: 'CRON_SECRET is not configured' });
    const provided = Buffer.from(String(req.headers.authorization ?? ''));
    const expected = Buffer.from(`Bearer ${options.cronSecret}`);
    if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
      return reply.code(401).send({ error: 'Unauthorized' });
    }
    const summary = await drainQueue({
      db,
      masterKey,
      workerId: `cron-${crypto.randomUUID().slice(0, 8)}`,
      deadlineMs: Number(process.env.OWNVERO_RANK_CRON_BUDGET_MS ?? 20_000),
      maxJobs: 20,
    });
    return { ok: true, ...summary, jobTypes: JOB_TYPES };
  });

  // 7. Proprietary Ownvero Rank 10-Stage Optimisation Loop (Observe -> Diagnose -> Select -> Generate -> Simulate -> Validate -> Approve)
  app.post('/api/projects/:projectId/intelligence/run-loop', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const body = req.body as {
      query?: string;
      engine?: EngineId;
      intent?: string;
      targetUrl?: string;
      baselineText?: string;
      candidateText?: string;
      sourceEvidenceText?: string;
    };
    if (!body?.query || !body?.engine || !body?.candidateText) {
      return reply.code(400).send({ error: 'query, engine, and candidateText are required' });
    }

    const [obsRows, auditRows, stratRows] = await Promise.all([
      db.select().from(visibilityObservations).where(and(eq(visibilityObservations.tenantId, req.tenantCtx.tenantId), eq(visibilityObservations.projectId, projectId))),
      db.select().from(pageAudits).where(and(eq(pageAudits.tenantId, req.tenantCtx.tenantId), eq(pageAudits.projectId, projectId))),
      db.select().from(strategyMemory).where(eq(strategyMemory.tenantId, req.tenantCtx.tenantId)),
    ]);

    const mappedObs = obsRows.map((o) => ({
      id: o.id,
      projectId: o.projectId,
      query: o.query,
      engine: o.engine as EngineId,
      collectionMethod: o.collectionMethod as 'api_grounded',
      providerVersion: o.providerVersion,
      market: o.market,
      language: o.language,
      dataOrigin: o.dataOrigin as 'live_observed',
      observedAt: o.observedAt.toISOString(),
      rawResponseText: o.rawResponseText,
      brandDetection: o.brandDetection as never,
      citations: o.citations as never,
      costCents: o.costCents,
      tokensIn: o.tokensIn,
      tokensOut: o.tokensOut,
    }));

    const matchingAudit = auditRows.find((a) => !body.targetUrl || a.url === body.targetUrl);
    const diagnosis = diagnoseCitationFailure({
      query: body.query,
      engine: body.engine,
      observations: mappedObs,
      pageAudit: matchingAudit
        ? {
            url: matchingAudit.url,
            finalUrl: matchingAudit.finalUrl,
            statusCode: matchingAudit.statusCode,
            contentHash: matchingAudit.contentHash,
            fetchedAt: matchingAudit.fetchedAt.toISOString(),
            responseTimeMs: matchingAudit.responseTimeMs,
            dataOrigin: matchingAudit.dataOrigin as 'live_observed',
            title: matchingAudit.title,
            metaDescription: matchingAudit.metaDescription,
            canonicalUrl: matchingAudit.canonicalUrl,
            metaRobots: matchingAudit.metaRobots,
            h1s: [],
            wordCount: matchingAudit.wordCount,
            internalLinksCount: 0,
            externalLinksCount: 0,
            imagesWithoutAlt: 0,
            structuredDataTypes: matchingAudit.structuredDataTypes,
            defects: matchingAudit.defects as never,
            readinessScore: matchingAudit.readinessScore,
          }
        : null,
    });

    const strategies: StrategyRecord[] = stratRows.map((s) => ({
      id: s.id,
      strategyKey: s.strategyKey,
      version: s.version,
      name: s.name,
      description: s.description,
      applicableEngines: s.applicableEngines,
      applicableIntents: s.applicableIntents,
      successes: s.successes,
      failures: s.failures,
      avgLift: s.avgLift,
      avgCostCents: s.avgCostCents,
      confidence: s.confidence,
      limitations: s.limitations,
      status: s.status as StrategyRecord['status'],
      expiresAt: s.expiresAt ? s.expiresAt.toISOString() : null,
    }));

    const loopId = `loop_${crypto.randomUUID().slice(0, 10)}`;
    const trace = runPreApprovalOptimisationLoop({
      loopId,
      query: body.query,
      engine: body.engine,
      intent: body.intent ?? 'commercial',
      brandName: project.name,
      diagnosis,
      strategies,
      baselineDoc: {
        id: 'baseline',
        domain: project.primaryDomain,
        isBrand: true,
        title: body.query,
        bodyText: body.baselineText ?? `Contact ${project.name} for information.`,
      },
      candidateDoc: {
        id: 'candidate',
        domain: project.primaryDomain,
        isBrand: true,
        title: body.query,
        bodyText: body.candidateText,
      },
      competitorDocs: project.competitors.map((c, i) => ({
        id: `comp_${i}`,
        domain: c.domain,
        isBrand: false,
        title: `${c.name} ${body.query}`,
        bodyText: `${c.name} provides guidance on ${body.query} for ${project.market} customers.`,
      })),
      sourceEvidenceText: body.sourceEvidenceText ?? '',
    });

    let approvalId: string | null = null;
    if (trace.readyForApproval) {
      approvalId = `appr_${crypto.randomUUID().slice(0, 10)}`;
      await db.insert(approvals).values({
        id: approvalId,
        tenantId: req.tenantCtx.tenantId,
        projectId,
        entityType: 'experiment_launch',
        entityId: loopId,
        title: `Execute "${trace.selectedStrategy.selected.name}" for "${body.query}"`,
        summary: `Simulated lift ${(trace.simulation.predictedRelativeLift * 100).toFixed(1)}% (dataOrigin=simulated); Factual Fidelity Gate ${trace.factualGate.score}/100.`,
        beforeSnapshot: { baselineText: body.baselineText ?? '' },
        afterSnapshot: {
          query: body.query,
          engine: body.engine ?? 'chatgpt',
          candidateText: body.candidateText,
          strategyKey: trace.selectedStrategy.selected.strategyKey,
        },
        status: 'pending_approval',
        requestedBy: `user:${req.tenantCtx.userId}`,
      });
    }

    return reply.code(201).send({ trace, approvalId });
  });

  // 8. Content Studio Documents + Diff + Brief + Factual Gate
  app.get('/api/projects/:projectId/content', async (req, reply) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const docs = await db
      .select()
      .from(contentDocuments)
      .where(and(eq(contentDocuments.tenantId, req.tenantCtx.tenantId), eq(contentDocuments.projectId, projectId)))
      .orderBy(desc(contentDocuments.updatedAt));

    return {
      documents: docs.map((d) => ({
        ...d,
        diff: d.previousBodyMarkdown ? computeLineDiff(d.previousBodyMarkdown, d.bodyMarkdown) : [],
      })),
    };
  });

  app.post('/api/projects/:projectId/content', async (req, reply) => {
    requirePermission(req, 'content:write');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const body = req.body as {
      title?: string;
      targetUrl?: string;
      targetQuery?: string;
      bodyMarkdown?: string;
      sourceEvidenceText?: string;
    };
    if (!body?.title || !body?.targetQuery || !body?.bodyMarkdown) {
      return reply.code(400).send({ error: 'title, targetQuery, and bodyMarkdown are required' });
    }

    const factualGate = evaluateFactualFidelity({
      candidateText: body.bodyMarkdown,
      sourceEvidenceText: body.sourceEvidenceText ?? '',
      brandName: project.name,
    });
    const brief = generateEvidenceLedBrief({
      targetQuery: body.targetQuery,
      targetUrl: body.targetUrl ?? `https://${project.primaryDomain}/`,
      intent: classifyKeywordIntent(body.targetQuery, project.brandAliases),
      brandName: project.name,
      competitorDomains: project.competitors.map((c) => c.domain),
    });

    const id = `doc_${crypto.randomUUID().slice(0, 10)}`;
    const [created] = await db
      .insert(contentDocuments)
      .values({
        id,
        tenantId: req.tenantCtx.tenantId,
        projectId,
        title: body.title,
        targetUrl: body.targetUrl ?? `https://${project.primaryDomain}/`,
        targetQuery: body.targetQuery,
        bodyMarkdown: body.bodyMarkdown,
        briefJson: brief as unknown as Record<string, unknown>,
        factualGateReport: factualGate as unknown as Record<string, unknown>,
        status: 'draft',
      })
      .returning();

    return reply.code(201).send({ document: created, factualGate, brief });
  });

  // 9. Approvals & Controlled Rollback + Strategy Learning (Stages 7-10)
  app.post('/api/approvals/:approvalId/decide', async (req, reply) => {
    requirePermission(req, 'content:approve');
    const { approvalId } = req.params as { approvalId: string };
    const body = req.body as { decision?: 'approved' | 'rejected' | 'rolled_back'; notes?: string };
    if (!body?.decision || !['approved', 'rejected', 'rolled_back'].includes(body.decision) ||
      (body.notes !== undefined && typeof body.notes !== 'string')) {
      return reply.code(400).send({ error: 'A supported decision and optional text note are required' });
    }
    const decision = body.decision;
    const result = await db.transaction(async tx => {

      const [existing] = await tx
        .select()
        .from(approvals)
        .where(and(eq(approvals.id, approvalId), eq(approvals.tenantId, req.tenantCtx.tenantId))).for('update');
      if (!existing) return { code: 404, body: { error: 'Approval not found' } };
      if (existing.status !== (decision === 'rolled_back' ? 'approved' : 'pending_approval')) {
        return { code: 409, body: { error: 'This decision is no longer available. Refresh the approval queue.' } };
      }

      // Approval is bound to the exact version that was reviewed. Without a configured publishing
      // connector nothing is executed, and the response says so rather than claiming publication.
      let publishResult: { published: false; executionStatus: 'awaiting_connector'; message: string } | null = null;
      let launchedExperimentId: string | null = null;
      if (existing.entityType === 'content_publish') {
        const [doc] = await tx
          .select()
          .from(contentDocuments)
          .where(and(eq(contentDocuments.id, existing.entityId), eq(contentDocuments.projectId, existing.projectId),
            eq(contentDocuments.tenantId, req.tenantCtx.tenantId))).for('update');
        const expectedVersion = existing.contentVersion ?? existing.afterSnapshot?.version;
        if (!doc || doc.version !== expectedVersion) {
          if (decision !== 'rejected') return { code: 409, body: {
            code: 'STALE_APPROVAL', error: 'The document version no longer matches this approval. Review the latest revision.',
          } };
        } else {
          if (decision === 'rolled_back' && !doc.previousBodyMarkdown) {
            return { code: 409, body: { error: 'No previous local version is available.' } };
          }
          await tx.update(contentDocuments).set({
            status: decision === 'rejected' ? 'draft' : decision,
            updatedAt: new Date(),
            ...(decision === 'rolled_back' ? {
              bodyMarkdown: doc.previousBodyMarkdown!, previousBodyMarkdown: doc.bodyMarkdown,
              version: doc.version + 1, factualGateReport: { passed: false, issues: ['Revalidate the restored document before publishing.'] },
            } : {}),
          }).where(eq(contentDocuments.id, doc.id));
          if (decision === 'approved') publishResult = {
            published: false, executionStatus: 'awaiting_connector',
            message: 'Approved this version. Publishing requires a separate action.',
          };
        }
      }

      if (decision === 'approved' && existing.entityType === 'experiment_launch') {
        const afterSnap = (existing.afterSnapshot ?? {}) as { query?: string; engine?: string; strategyKey?: string; targetUrl?: string };
        const [proj] = await tx.select().from(projects).where(eq(projects.id, existing.projectId));
        launchedExperimentId = `exp_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
        await tx.insert(experiments).values({
          id: launchedExperimentId,
          tenantId: req.tenantCtx.tenantId,
          projectId: existing.projectId,
          name: existing.title,
          strategyKey: afterSnap.strategyKey ?? 'answer_first_pricing_table',
          hypothesis: existing.title,
          targetEngine: afterSnap.engine ?? 'chatgpt',
          targetUrl: afterSnap.targetUrl ?? (proj ? `https://${proj.primaryDomain}/` : 'https://example.invalid/'),
          treatmentQueries: afterSnap.query ? [afterSnap.query] : [],
          controlQueries: [],
          status: 'running',
          dataOrigin: 'live_observed',
        });
      }

      const [updated] = await tx
        .update(approvals)
        .set({
          status: decision,
          decidedBy: req.tenantCtx.userId,
          decisionNotes: body.notes ?? '',
          decidedAt: new Date(),
        })
        .where(and(eq(approvals.id, approvalId), eq(approvals.tenantId, req.tenantCtx.tenantId)))
        .returning();

      await tx.insert(auditLogs).values({
        id: 'aud_' + crypto.randomUUID(), tenantId: req.tenantCtx.tenantId, actorId: req.tenantCtx.userId,
        action: 'approval.' + decision, resourceType: 'approval', resourceId: approvalId,
        metadata: { notes: body.notes, ...(launchedExperimentId ? { launchedExperimentId } : {}) },
      });
      return { code: 200, body: { approval: updated, publishResult, launchedExperimentId } };
    });
    return reply.code(result.code).send(result.body);
  });

  // Create controlled experiment (with treatment & holdout control queries)
  app.post('/api/projects/:projectId/experiments', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const body = (req.body ?? {}) as {
      name?: string;
      strategyKey?: string;
      hypothesis?: string;
      targetEngine?: EngineId;
      targetUrl?: string;
      treatmentQueries?: string[];
      controlQueries?: string[];
    };
    if (!body.strategyKey?.trim() || !body.hypothesis?.trim() || !Array.isArray(body.treatmentQueries) || body.treatmentQueries.length === 0) {
      return reply.code(400).send({ error: 'strategyKey, hypothesis, and non-empty treatmentQueries are required' });
    }
    const id = `exp_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const [created] = await db
      .insert(experiments)
      .values({
        id,
        tenantId: req.tenantCtx.tenantId,
        projectId,
        name: body.name?.trim() || body.hypothesis.trim().slice(0, 80),
        strategyKey: body.strategyKey.trim(),
        hypothesis: body.hypothesis.trim(),
        targetEngine: body.targetEngine ?? 'chatgpt',
        targetUrl: body.targetUrl?.trim() || `https://${project.primaryDomain}/`,
        treatmentQueries: body.treatmentQueries.map((q) => q.trim()).filter(Boolean),
        controlQueries: (body.controlQueries ?? []).map((q) => q.trim()).filter(Boolean),
        status: 'running',
        dataOrigin: 'live_observed',
      })
      .returning();
    await recordAudit(req.tenantCtx, 'experiment.created', 'experiment', id, { strategyKey: body.strategyKey });
    return reply.code(201).send({ experiment: created });
  });

  // Stage 9: Measure. Computed by Ownvero Rank from its own live observations; callers cannot supply a lift.
  async function measureExperimentById(tenantId: string, experimentId: string) {
    const [exp] = await db.select().from(experiments).where(and(eq(experiments.id, experimentId), eq(experiments.tenantId, tenantId)));
    if (!exp) return null;
    const queries = [...exp.treatmentQueries, ...exp.controlQueries];
    // Fail closed on an oversized cohort rather than making a decision on a truncated sample.
    if (queries.length > 12_000) throw httpError(422, 'This experiment exceeds the 12,000-query measurement limit.');
    const asOf = new Date();
    const start = new Date(exp.createdAt.getTime() - MEASUREMENT_WINDOW_MS);
    const end = new Date(exp.createdAt.getTime() + MEASUREMENT_WINDOW_MS);
    const rows = queries.length
      ? await db
          .select({
            query: visibilityObservations.query, cited: visibilityObservations.cited,
            observedAt: visibilityObservations.observedAt, costCents: visibilityObservations.costCents,
            providerVersion: visibilityObservations.providerVersion, market: visibilityObservations.market,
            language: visibilityObservations.language, collectionMethod: visibilityObservations.collectionMethod,
          })
          .from(visibilityObservations)
          .where(
            and(
              eq(visibilityObservations.tenantId, tenantId),
              eq(visibilityObservations.projectId, exp.projectId),
              eq(visibilityObservations.dataOrigin, 'live_observed'),
              eq(visibilityObservations.engine, exp.targetEngine),
              inArray(visibilityObservations.query, queries),
              sql`${visibilityObservations.observedAt} >= ${start.toISOString()}::timestamptz`,
              sql`${visibilityObservations.observedAt} < ${end.toISOString()}::timestamptz`,
            ),
          )
          .limit(100_001)
      : [];
    if (rows.length > 100_000) throw httpError(422, 'This experiment exceeds the 100,000-observation measurement limit.');
    const measurement = measureExperimentOutcome({
      interventionAt: exp.createdAt, asOf, holdoutQueries: exp.holdoutQueries,
      treatmentQueries: exp.treatmentQueries,
      controlQueries: exp.controlQueries,
      observations: rows.map((r) => ({ ...r, observedAt: new Date(r.observedAt) })),
    });
    return { exp, measurement };
  }

  app.post('/api/experiments/:experimentId/measure', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { experimentId } = req.params as { experimentId: string };
    const measured = await measureExperimentById(req.tenantCtx.tenantId, experimentId);
    if (!measured) return reply.code(404).send({ error: 'Experiment not found' });
    const { exp, measurement } = measured;
    if (measurement.controlled && exp.dataOrigin === 'live_observed') {
      await db
        .update(experiments)
        .set({ status: 'measured', baselineMetric: measurement.treatmentBefore.rate,
          observedLiveMetric: measurement.treatmentAfter.rate, confidenceInterval: measurement.confidenceInterval })
        .where(and(eq(experiments.tenantId, req.tenantCtx.tenantId), eq(experiments.id, exp.id),
          inArray(experiments.status, ['running', 'measured'])));
    }
    return { experimentId, measurement };
  });

  // Stage 10: Learn. Preserves versioned history for rollback and enforces regression guardrails.
  app.post('/api/strategies/:strategyId/learn', async (req, reply) => {
    requirePermission(req, 'content:approve');
    const { strategyId } = req.params as { strategyId: string };
    const body = (req.body ?? {}) as { experimentId?: string };
    if (!body.experimentId) {
      return reply.code(400).send({ error: 'experimentId is required. Outcomes are measured by Ownvero Rank; lift values are not accepted.' });
    }
    const [row] = await db
      .select()
      .from(strategyMemory)
      .where(and(eq(strategyMemory.id, strategyId), eq(strategyMemory.tenantId, req.tenantCtx.tenantId)));
    if (!row) return reply.code(404).send({ error: 'Strategy not found' });
    const measured = await measureExperimentById(req.tenantCtx.tenantId, body.experimentId);
    if (!measured) return reply.code(404).send({ error: 'Experiment not found' });
    const { exp, measurement } = measured;
    if (exp.strategyKey !== row.strategyKey) return reply.code(409).send({ error: 'Experiment did not test this strategy' });
    if (!['running', 'measured'].includes(exp.status) || exp.dataOrigin !== 'live_observed' || row.status !== 'active') {
      return reply.code(409).send({ error: 'Learning requires an active strategy and an unused live experiment.' });
    }
    if (!measurement.controlled || measurement.status === 'insufficient_sample' || measurement.status === 'inconclusive') {
      return reply.code(409).send({ error: 'Learning requires a complete controlled cohort and a confidence interval excluding zero.', measurement });
    }

    const currentRecord: StrategyRecord = {
      ...row,
      status: row.status as StrategyRecord['status'],
      expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    };
    const regression = detectStrategyRegression(currentRecord, {
      verifiedLiveLift: measurement.netLift,
      status: measurement.status,
    });
    const next = learnFromVerifiedOutcome(currentRecord, {
      verifiedLiveLift: measurement.netLift,
      actualCostCents: measurement.observationCostCents,
      succeeded: measurement.succeeded,
    });

    // A concurrent learner must not consume this outcome twice or promote a stale strategy version.
    return db.transaction(async tx => {
      const [claimed] = await tx.update(experiments).set({
        status: regression.shouldRollback ? 'rolled_back' : 'learned',
        baselineMetric: measurement.treatmentBefore.rate, observedLiveMetric: measurement.treatmentAfter.rate,
        confidenceInterval: measurement.confidenceInterval,
      }).where(and(eq(experiments.id, exp.id), eq(experiments.tenantId, row.tenantId),
        inArray(experiments.status, ['running', 'measured']))).returning();
      if (!claimed) throw httpError(409, 'This experiment was already consumed.');
      // Archive prior version snapshot (superseded) so rollback can always restore previous verified weights
      const snapshotId = `strat_v${row.version}_${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;
      await tx.insert(strategyMemory).values({
        id: snapshotId,
        tenantId: row.tenantId,
        strategyKey: row.strategyKey,
        name: row.name,
        description: row.description,
        applicableEngines: row.applicableEngines,
        applicableIntents: row.applicableIntents,
        limitations: row.limitations,
        version: row.version,
        status: 'superseded',
        successes: row.successes,
        failures: row.failures,
        avgLift: row.avgLift,
        avgCostCents: row.avgCostCents,
        confidence: row.confidence,
        expiresAt: row.expiresAt,
        updatedAt: row.updatedAt,
      });

      const [updated] = await tx
        .update(strategyMemory)
        .set({
          version: next.version,
          status: regression.shouldRollback ? 'rolled_back' : 'active',
          successes: next.successes,
          failures: next.failures,
          avgLift: next.avgLift,
          avgCostCents: next.avgCostCents,
          confidence: next.confidence,
          updatedAt: new Date(),
        })
        .where(and(eq(strategyMemory.id, strategyId), eq(strategyMemory.tenantId, row.tenantId),
          eq(strategyMemory.version, row.version), eq(strategyMemory.status, 'active')))
        .returning();
      if (!updated) throw httpError(409, 'The strategy changed during learning. Review its latest version.');
      await tx.insert(auditLogs).values({
        id: 'aud_' + crypto.randomUUID(), tenantId: row.tenantId, actorId: req.tenantCtx.userId,
        action: 'strategy.learned', resourceType: 'strategy_memory', resourceId: strategyId,
        metadata: {
          experimentId: exp.id, netLift: measurement.netLift, status: measurement.status,
          regressionBlocked: regression.shouldRollback, snapshotId, measurement,
        },
      });
      return { strategy: updated, measurement, regression, previousSnapshotId: snapshotId };
    });
  });

  // Reversible Strategy Rollback: restores prior superseded verified snapshot with full audit trail
  app.post('/api/strategies/:strategyId/rollback', async (req, reply) => {
    requirePermission(req, 'content:approve');
    const { strategyId } = req.params as { strategyId: string };
    const [current] = await db
      .select()
      .from(strategyMemory)
      .where(and(eq(strategyMemory.id, strategyId), eq(strategyMemory.tenantId, req.tenantCtx.tenantId)));
    if (!current) return reply.code(404).send({ error: 'Strategy not found' });

    const priorSnapshots = await db
      .select()
      .from(strategyMemory)
      .where(
        and(
          eq(strategyMemory.tenantId, req.tenantCtx.tenantId),
          eq(strategyMemory.strategyKey, current.strategyKey),
          eq(strategyMemory.status, 'superseded'),
        ),
      )
      .orderBy(desc(strategyMemory.version))
      .limit(1);

    const prior = priorSnapshots[0];
    if (!prior) {
      return reply.code(409).send({ error: 'No previous superseded strategy version exists to roll back to' });
    }

    const rolled = buildRolledBackStrategy(
      { ...current, status: current.status as StrategyRecord['status'], expiresAt: current.expiresAt ? current.expiresAt.toISOString() : null },
      {
        successes: prior.successes,
        failures: prior.failures,
        avgLift: prior.avgLift,
        avgCostCents: prior.avgCostCents,
        confidence: prior.confidence,
      },
    );

    const [updated] = await db
      .update(strategyMemory)
      .set({
        version: rolled.version,
        status: 'active',
        successes: rolled.successes,
        failures: rolled.failures,
        avgLift: rolled.avgLift,
        avgCostCents: rolled.avgCostCents,
        confidence: rolled.confidence,
        updatedAt: new Date(),
      })
      .where(eq(strategyMemory.id, strategyId))
      .returning();

    await recordAudit(req.tenantCtx, 'strategy.rolled_back', 'strategy_memory', strategyId, {
      restoredFromVersion: prior.version,
      restoredFromId: prior.id,
      newVersion: rolled.version,
    });
    return { strategy: updated, restoredFromVersion: prior.version };
  });

  app.get('/api/benchmarks/network', async (req) => {
    requirePermission(req, 'workspace:read');
    const allProjects = await db.select().from(projects);
    const optInTenants = new Set(allProjects.filter((p) => p.benchmarkOptIn).map((p) => p.tenantId));
    const allStrategies = await db.select().from(strategyMemory);

    const priors = aggregateAnonymisedBenchmarks(
      allStrategies.map((s) => ({
        tenantId: s.tenantId,
        benchmarkOptIn: optInTenants.has(s.tenantId),
        strategyKey: s.strategyKey,
        successes: s.successes,
        failures: s.failures,
        avgLift: s.avgLift,
        avgCostCents: s.avgCostCents,
      })),
      5,
    );
    return {
      minKThreshold: 5,
      optedInTenantCount: optInTenants.size,
      priors,
      privacyGuarantee: 'No domain, brand, URL, or query identifiers are shared. Priors emit only when k >= 5 opted-in tenants contribute.',
    };
  });

  // 10. Ownvero CRM Revenue Webhook Adapter
  type OwnveroCrmEventBody = {
    externalRef: string;
    eventType: 'referral' | 'enquiry' | 'qualified_lead' | 'conversion';
    referrer?: string;
    landingUrl: string;
    valuePence: number;
  };
  const OWNVERO_CRM_EVENT_TYPES = new Set(['referral', 'enquiry', 'qualified_lead', 'conversion']);

  /** Validates, normalises and idempotently stores one Ownvero CRM revenue event (dedup on externalRef). */
  async function ingestOwnveroCrmEvent(tenantId: string, projectId: string, raw: unknown, dataOrigin: 'imported' | 'live_observed') {
    const body = (raw ?? {}) as Partial<OwnveroCrmEventBody>;
    if (
      typeof body.externalRef !== 'string' || !body.externalRef ||
      !OWNVERO_CRM_EVENT_TYPES.has(String(body.eventType)) ||
      typeof body.landingUrl !== 'string' ||
      !Number.isSafeInteger(body.valuePence) || (body.valuePence as number) < 0
    ) {
      throw httpError(400, 'externalRef, eventType, landingUrl and a non-negative valuePence are required');
    }
    const [dupe] = await db
      .select()
      .from(revenueEvents)
      .where(and(eq(revenueEvents.tenantId, tenantId), eq(revenueEvents.projectId, projectId), eq(revenueEvents.externalRef, body.externalRef)));
    if (dupe) return { revenueEvent: dupe, duplicate: true };
    const norm = normalizeOwnveroCrmEvent(body as OwnveroCrmEventBody);
    const [created] = await db
      .insert(revenueEvents)
      .values({
        id: `rev_${crypto.randomUUID().slice(0, 10)}`,
        tenantId,
        projectId,
        sourceChannel: norm.sourceChannel,
        crmAdapter: norm.crmAdapter,
        externalRef: norm.externalRef,
        landingUrl: norm.landingUrl,
        eventType: norm.eventType,
        valueCents: norm.valueCents,
        dataOrigin,
        occurredAt: norm.occurredAt,
      })
      .returning();
    return { revenueEvent: created, duplicate: false };
  }

  const ownveroCrmSecretName = (projectId: string) => `webhook_signing_secret:${projectId}`;

  // Authenticated manual import (admins), e.g. backfills.
  app.post('/api/projects/:projectId/integrations/ownvero-crm/events', async (req, reply) => {
    requirePermission(req, 'integrations:manage');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const result = await ingestOwnveroCrmEvent(req.tenantCtx.tenantId, projectId, req.body, 'imported');
    return reply.code(result.duplicate ? 200 : 201).send(result);
  });

  // Rotates the per-project webhook signing secret. Returned once; stored encrypted.
  app.post('/api/projects/:projectId/integrations/ownvero-crm/webhook-secret', async (req, reply) => {
    requirePermission(req, 'integrations:manage');
    const { projectId } = req.params as { projectId: string };
    const project = await getScopedProject(req.tenantCtx.tenantId, projectId);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const secret = `whsec_${crypto.randomBytes(32).toString('base64url')}`;
    const enc = encryptSecret(secret, masterKey);
    await db
      .insert(encryptedSecrets)
      .values({
        id: `sec_${crypto.randomUUID().slice(0, 10)}`,
        tenantId: req.tenantCtx.tenantId,
        projectId,
        provider: 'ownvero_crm',
        keyName: ownveroCrmSecretName(projectId),
        ...enc,
      })
      .onConflictDoUpdate({
        target: [encryptedSecrets.tenantId, encryptedSecrets.provider, encryptedSecrets.keyName, encryptedSecrets.projectId],
        set: { ...enc, updatedAt: new Date() },
      });
    await recordAudit(req.tenantCtx, 'webhook_secret.rotated', 'project', projectId, { provider: 'ownvero_crm' });
    return reply.code(201).send({
      signingSecret: secret,
      endpoint: `/api/webhooks/ownvero-crm/${projectId}`,
      signature: 'x-ownvero-rank-signature: sha256=HMAC_SHA256(secret, `${x-ownvero-rank-timestamp}.${rawBody}`) (hex); timestamp in unix ms, ±5 min',
      notice: 'Store this secret now. It will not be shown again.',
    });
  });

  // Public, signature-authenticated webhook. Tenant is derived from the project, never the caller.
  app.post('/api/webhooks/ownvero-crm/:projectId', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    const reject = () => reply.code(401).send({ error: 'Invalid webhook signature' });
    const ts = Number(req.headers['x-ownvero-rank-timestamp']);
    const sig = String(req.headers['x-ownvero-rank-signature'] ?? '');
    if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > WEBHOOK_TOLERANCE_MS || !sig.startsWith('sha256=')) return reject();
    const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
    if (!project) return reject();
    const [stored] = await db
      .select()
      .from(encryptedSecrets)
      .where(and(eq(encryptedSecrets.tenantId, project.tenantId), eq(encryptedSecrets.projectId, projectId), eq(encryptedSecrets.provider, 'ownvero_crm'), eq(encryptedSecrets.keyName, ownveroCrmSecretName(projectId))));
    if (!stored) return reject();
    const secret = decryptSecret(stored, masterKey);
    const expected = crypto.createHmac('sha256', secret).update(`${ts}.${req.rawBody ?? ''}`).digest();
    const provided = Buffer.from(sig.slice(7), 'hex');
    if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) return reject();
    const result = await ingestOwnveroCrmEvent(project.tenantId, projectId, req.body, 'live_observed');
    return reply.code(result.duplicate ? 200 : 201).send({ accepted: true, duplicate: result.duplicate, id: result.revenueEvent?.id });
  });

  // 11. Encrypted Credentials Vault (never returns plaintext)
  app.post('/api/secrets', async (req, reply) => {
    requirePermission(req, 'integrations:manage');
    const body = req.body as { provider?: string; keyName?: string; value?: string; projectId?: string; destination?: string };
    if (typeof body?.provider !== 'string' || !body.provider.trim() || typeof body?.keyName !== 'string'
      || !body.keyName.trim() || typeof body?.value !== 'string' || !body.value.trim()
      || (body.projectId != null && (typeof body.projectId !== 'string' || !body.projectId.trim()))) {
      return reply.code(400).send({ error: 'provider, keyName, and value are required' });
    }
    if (body.projectId && !(await getScopedProject(req.tenantCtx.tenantId, body.projectId))) {
      return reply.code(404).send({ error: 'Project not found' });
    }
    let destination: string | null = null;
    if (['wordpress', 'github', 'webhook'].includes(body.provider)) {
      if (!body.projectId) return reply.code(400).send({ error: 'Publishing keys require a project.' });
      try {
        destination = publicationDestination(body.provider, body.destination);
      } catch {
        return reply.code(400).send({ error: 'Enter the trusted HTTPS installation, exact webhook URL or GitHub owner/repository. Omit query strings and credentials.' });
      }
    }
    const scope = {
      tenantId: req.tenantCtx.tenantId, projectId: body.projectId ?? null,
      provider: body.provider, keyName: body.keyName, destination,
    };
    const enc = encryptSecret(body.value, vaultKey(masterKey, scope));
    const id = `sec_${crypto.randomUUID().slice(0, 10)}`;
    await db
      .insert(encryptedSecrets)
      .values({
        id,
        ...scope,
        ...enc,
      })
      .onConflictDoUpdate({
        target: [encryptedSecrets.tenantId, encryptedSecrets.provider, encryptedSecrets.keyName, encryptedSecrets.projectId],
        set: { ...enc, destination, updatedAt: new Date() },
      });

    await recordAudit(req.tenantCtx, 'secret.stored', 'encrypted_secret', `${body.provider}:${body.keyName}`, { projectId: body.projectId ?? null });
    return reply.code(201).send({ stored: true, provider: body.provider, keyName: body.keyName });
  });

  app.get('/api/secrets', async (req) => {
    requirePermission(req, 'integrations:manage');
    const rows = await db
      .select({
        id: encryptedSecrets.id,
        projectId: encryptedSecrets.projectId,
        provider: encryptedSecrets.provider,
        keyName: encryptedSecrets.keyName,
        updatedAt: encryptedSecrets.updatedAt,
      })
      .from(encryptedSecrets)
      .where(eq(encryptedSecrets.tenantId, req.tenantCtx.tenantId));
    return { secrets: rows };
  });

  // 12. Tenant Backup, Restore, Offline License Activation & Erasure
  app.post('/api/admin/license', async (req, reply) => {
    requirePermission(req, 'tenant:admin');
    const body = (req.body ?? {}) as { licenseKey?: string };
    const key = body.licenseKey?.trim() ?? '';
    if (!key) return reply.code(400).send({ error: 'licenseKey is required' });
    const evaluated = evaluateLicense(null, key);
    if (!evaluated.valid) {
      return reply.code(400).send({ error: evaluated.reason ?? 'Invalid perpetual license key', license: evaluated });
    }
    const [updated] = await db
      .update(tenants)
      .set({ licenseKey: key, licenseTier: evaluated.tier })
      .where(eq(tenants.id, req.tenantCtx.tenantId))
      .returning();
    await recordAudit(req.tenantCtx, 'tenant.license_activated', 'tenant', req.tenantCtx.tenantId, {
      tier: evaluated.tier,
      verificationMode: evaluated.verificationMode,
    });
    return { tenant: updated, license: evaluated };
  });

  registerDeletion(app, db);
  registerGovernanceRoutes(app, db);
  registerBackups(app, db, masterKey);
  registerClientPortal(app, db);

  // 13. Audit Trail
  app.get('/api/audit-logs', async (req) => {
    requirePermission(req, 'members:manage');
    const rows = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.tenantId, req.tenantCtx.tenantId))
      .orderBy(desc(auditLogs.createdAt))
      .limit(100);
    return { auditLogs: rows };
  });

  registerSearchPerformance(app, db);
  registerWebsiteInvestigation(app, db);
  registerTechnicalDepthRoutes(app, db);
  registerSearchIntelligenceV21(app, { db, masterKey, fetchImpl: options.fetchImpl });
  registerAiVisibilityV21(app, { db, fetchImpl: options.fetchImpl });
  registerPlatformDepthV21(app, db);
  registerAgencyV21(app, db);
  registerFinalWorkflowsV21Routes(app, db, masterKey);
  registerPageIntelligence(app, db);
  registerEditorialRoutes(app, db);
  registerCompletionRoutes(app, { db, queue, masterKey, fetchImpl: options.fetchImpl, recordAudit });

  return app;
}
