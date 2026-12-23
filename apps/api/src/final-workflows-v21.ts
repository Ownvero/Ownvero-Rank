import crypto from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  agencyBillingProfiles,
  agencyWorkLogs,
  and,
  auditLogs,
  automationTasks,
  backlinks,
  contentDocuments,
  decryptSecret,
  desc,
  ecommerceProducts,
  encryptSecret,
  encryptedSecrets,
  eq,
  externalIntegrationReceipts,
  inArray,
  keywords,
  knowledgeGraphEdges,
  knowledgeGraphNodes,
  kpiDashboards,
  linkProspects,
  napListings,
  opportunities,
  pageAudits,
  projects,
  researchSnapshots,
  revenueEvents,
  searchPerformance,
  sql,
  visibilityObservations,
  type OwnveroRankDb,
} from '@ownvero-rank/db';
import {
  computeOwnveroCrmMultiTouchAttribution,
  dispatchSignedSiblingWebhook,
  fetchWorkforceOsTask,
  mapWorkforceOsTaskState,
  WORKFORCE_OS_MIN_SECRET_LENGTH,
  verifySignedWebhookEnvelope,
  type OwnveroCrmAttributionModel,
} from '@ownvero-rank/content-execution';
import { syncEcommerceCatalogue, type EcommercePlatform } from '@ownvero-rank/search-infra';
import { httpError, requirePermission } from './auth.js';
import { assertSafeOutboundUrl } from '@ownvero-rank/contracts';

const loopbackSiblingsForTests = () => process.env.OWNVERO_RANK_ALLOW_LOOPBACK_INTEGRATIONS_FOR_TESTS === '1';

/**
 * Sibling deliveries carry signatures or bearers: refuse internal or plain-HTTP destinations
 * before anything is recorded. Hostnames that resolve to internal addresses are refused again
 * at connect time by the guarded transport.
 */
function assertSiblingEndpoint(raw: string, label: string): URL {
  const url = new URL(raw);
  if (loopbackSiblingsForTests() && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)) return url;
  try {
    assertSafeOutboundUrl(raw);
  } catch (err) {
    throw httpError(400, `${label}: ${(err as Error).message}`);
  }
  if (url.protocol !== 'https:') throw httpError(400, `${label} must use HTTPS.`);
  if (url.username || url.password) throw httpError(400, `${label} must not contain credentials.`);
  return url;
}

/** Records a refused or unreachable sibling delivery as failed instead of a server error. */
function failedDispatch(err: unknown, deliveryKey: string, endpoint: string) {
  return { ok: false, httpStatus: 0, deliveryKey, endpoint, responseBody: { error: (err as Error).message } };
}
import { computeExecutiveSummarySql } from './executive-summary.js';

interface KpiWidgetSpec {
  id: string;
  label: string;
  metric:
    | 'avg_readiness'
    | 'pages_audited'
    | 'total_defects'
    | 'tracked_keywords'
    | 'top10_keywords'
    | 'ai_mention_rate'
    | 'ai_citation_rate'
    | 'referring_domains'
    | 'gsc_clicks_30d'
    | 'gsc_impressions_30d'
    | 'conversions_30d'
    | 'revenue_cents_30d'
    | 'open_opportunities'
    | 'published_docs';
  targetValue?: number | null;
  unit?: string;
}

const VALID_KPI_METRICS = new Set<KpiWidgetSpec['metric']>([
  'avg_readiness',
  'pages_audited',
  'total_defects',
  'tracked_keywords',
  'top10_keywords',
  'ai_mention_rate',
  'ai_citation_rate',
  'referring_domains',
  'gsc_clicks_30d',
  'gsc_impressions_30d',
  'conversions_30d',
  'revenue_cents_30d',
  'open_opportunities',
  'published_docs',
]);

async function assertProjectInScope(db: OwnveroRankDb, req: FastifyRequest, projectId: string) {
  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.tenantId, req.tenantCtx.tenantId)));
  if (!project) throw httpError(404, 'Project not found.');
  return project;
}

async function getScopedSecret(
  db: OwnveroRankDb,
  masterKey: string,
  tenantId: string,
  projectId: string,
  provider: string,
  keyName: string,
): Promise<string | null> {
  const rows = await db
    .select()
    .from(encryptedSecrets)
    .where(
      and(
        eq(encryptedSecrets.tenantId, tenantId),
        eq(encryptedSecrets.provider, provider),
        eq(encryptedSecrets.keyName, keyName),
      ),
    );
  const exact = rows.find((r) => r.projectId === projectId) ?? rows.find((r) => r.projectId === null);
  if (!exact) return null;
  return decryptSecret({ ciphertext: exact.ciphertext, iv: exact.iv, authTag: exact.authTag }, masterKey);
}

export function registerFinalWorkflowsV21Routes(app: FastifyInstance, db: OwnveroRankDb, masterKey: string) {
  // =========================================================================
  // 1. EXECUTIVE KPI BUILDER & ANNOTATIONS
  // =========================================================================
  app.get('/api/projects/:projectId/kpi-dashboards', async (req) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    await assertProjectInScope(db, req, projectId);
    const items = await db
      .select()
      .from(kpiDashboards)
      .where(and(eq(kpiDashboards.tenantId, req.tenantCtx.tenantId), eq(kpiDashboards.projectId, projectId)))
      .orderBy(desc(kpiDashboards.updatedAt));
    return { dashboards: items };
  });

  app.post('/api/projects/:projectId/kpi-dashboards', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    await assertProjectInScope(db, req, projectId);
    const body = (req.body ?? {}) as {
      name?: string;
      description?: string;
      widgets?: Array<Partial<KpiWidgetSpec>>;
    };
    const name = (body.name ?? '').trim();
    if (!name || name.length > 120) throw httpError(400, 'Dashboard name (1–120 chars) is required.');
    const rawWidgets = Array.isArray(body.widgets) ? body.widgets.slice(0, 16) : [];
    if (!rawWidgets.length) throw httpError(400, 'At least one KPI widget is required.');

    const widgets: KpiWidgetSpec[] = rawWidgets.map((w, i) => {
      const metric = w.metric as KpiWidgetSpec['metric'];
      if (!VALID_KPI_METRICS.has(metric)) throw httpError(400, `Unsupported KPI metric: ${String(w.metric)}`);
      return {
        id: w.id && typeof w.id === 'string' ? w.id.slice(0, 64) : `w_${i + 1}`,
        label: (w.label ?? metric.replaceAll('_', ' ')).trim().slice(0, 80),
        metric,
        targetValue: typeof w.targetValue === 'number' && Number.isFinite(w.targetValue) ? w.targetValue : null,
        unit: typeof w.unit === 'string' ? w.unit.slice(0, 16) : undefined,
      };
    });

    const id = `kpi_${crypto.randomUUID()}`;
    await db.insert(kpiDashboards).values({
      id,
      tenantId: req.tenantCtx.tenantId,
      projectId,
      name,
      description: body.description?.trim().slice(0, 400) || null,
      widgets: widgets as unknown as Array<Record<string, unknown>>,
      annotations: [],
      createdBy: req.tenantCtx.userId,
    });
    const [created] = await db.select().from(kpiDashboards).where(eq(kpiDashboards.id, id));
    return reply.code(201).send({ dashboard: created });
  });

  app.post('/api/projects/:projectId/kpi-dashboards/:dashboardId/annotations', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId, dashboardId } = req.params as { projectId: string; dashboardId: string };
    await assertProjectInScope(db, req, projectId);
    const [dash] = await db
      .select()
      .from(kpiDashboards)
      .where(
        and(
          eq(kpiDashboards.id, dashboardId),
          eq(kpiDashboards.tenantId, req.tenantCtx.tenantId),
          eq(kpiDashboards.projectId, projectId),
        ),
      );
    if (!dash) throw httpError(404, 'KPI dashboard not found.');

    const body = (req.body ?? {}) as { day?: string; note?: string; category?: string };
    const day = (body.day ?? new Date().toISOString().slice(0, 10)).trim();
    const note = (body.note ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw httpError(400, 'day must be YYYY-MM-DD.');
    if (!note || note.length > 300) throw httpError(400, 'Annotation note (1–300 chars) is required.');

    const nextAnnotations = [
      ...(dash.annotations ?? []),
      {
        id: `ann_${crypto.randomUUID().slice(0, 8)}`,
        day,
        note,
        category: (body.category ?? 'change').trim().slice(0, 40),
        authorId: req.tenantCtx.userId,
        createdAt: new Date().toISOString(),
      },
    ].slice(-100);

    await db
      .update(kpiDashboards)
      .set({ annotations: nextAnnotations, updatedAt: new Date() })
      .where(eq(kpiDashboards.id, dashboardId));
    return reply.code(201).send({ annotations: nextAnnotations });
  });

  app.delete('/api/projects/:projectId/kpi-dashboards/:dashboardId', async (req) => {
    requirePermission(req, 'research:run');
    const { projectId, dashboardId } = req.params as { projectId: string; dashboardId: string };
    await assertProjectInScope(db, req, projectId);
    await db
      .delete(kpiDashboards)
      .where(
        and(
          eq(kpiDashboards.id, dashboardId),
          eq(kpiDashboards.tenantId, req.tenantCtx.tenantId),
          eq(kpiDashboards.projectId, projectId),
        ),
      );
    return { deleted: true };
  });

  app.get('/api/projects/:projectId/kpi-dashboards/:dashboardId/evaluate', async (req) => {
    requirePermission(req, 'workspace:read');
    const { projectId, dashboardId } = req.params as { projectId: string; dashboardId: string };
    const project = await assertProjectInScope(db, req, projectId);
    const [dash] = await db
      .select()
      .from(kpiDashboards)
      .where(
        and(
          eq(kpiDashboards.id, dashboardId),
          eq(kpiDashboards.tenantId, req.tenantCtx.tenantId),
          eq(kpiDashboards.projectId, projectId),
        ),
      );
    if (!dash) throw httpError(404, 'KPI dashboard not found.');

    const tid = req.tenantCtx.tenantId;
    const summary = await computeExecutiveSummarySql(db, tid, project);
    const extraRes = await db.execute(sql`
      select
        (select coalesce(sum(jsonb_array_length(defects)), 0)::int from page_audits where tenant_id = ${tid} and project_id = ${projectId}) as total_defects,
        (select count(*)::int from keywords where tenant_id = ${tid} and project_id = ${projectId}) as tracked_kw,
        (select count(*)::int from keywords where tenant_id = ${tid} and project_id = ${projectId} and current_rank between 1 and 10) as top10_kw,
        (select count(*)::int from visibility_observations where tenant_id = ${tid} and project_id = ${projectId}) as ai_total,
        (select count(*) filter (where mentioned)::int from visibility_observations where tenant_id = ${tid} and project_id = ${projectId}) as ai_mentioned,
        (select count(distinct lower(source_domain))::int from backlinks where tenant_id = ${tid} and project_id = ${projectId} and not is_lost) as ref_domains,
        (select coalesce(sum(clicks), 0)::float8 from search_performance where tenant_id = ${tid} and project_id = ${projectId} and day >= current_date - 30) as gsc_clicks,
        (select coalesce(sum(impressions), 0)::float8 from search_performance where tenant_id = ${tid} and project_id = ${projectId} and day >= current_date - 30) as gsc_impressions,
        (select count(*)::int from search_performance where tenant_id = ${tid} and project_id = ${projectId} and day >= current_date - 30) as gsc_rows,
        (select count(*)::int from revenue_events where tenant_id = ${tid} and project_id = ${projectId} and event_type = 'conversion' and occurred_at >= now() - interval '30 days') as conv_30d,
        (select coalesce(sum(value_cents), 0)::float8 from revenue_events where tenant_id = ${tid} and project_id = ${projectId} and event_type = 'conversion' and occurred_at >= now() - interval '30 days') as rev_30d,
        (select count(*)::int from content_documents where tenant_id = ${tid} and project_id = ${projectId} and status = 'published') as pub_docs,
        (select count(*)::int from opportunities where tenant_id = ${tid} and project_id = ${projectId} and status in ('open','in_progress','approved','awaiting_approval')) as open_opps
    `);
    const ex = (extraRes.rows[0] ?? {}) as Record<string, unknown>;
    const gscHasRows = Number(ex.gsc_rows ?? 0) > 0;
    const conv30d = Number(ex.conv_30d ?? 0);
    const aiTotal = Number(ex.ai_total ?? 0);
    const aiMentionRate = aiTotal > 0 ? Number(((Number(ex.ai_mentioned ?? 0) / aiTotal) * 100).toFixed(1)) : null;

    const values: Record<KpiWidgetSpec['metric'], { value: number | null; source: string }> = {
      avg_readiness: { value: summary.kpis.auditedPages > 0 ? summary.kpis.avgReadinessScore : null, source: 'page_audits' },
      pages_audited: { value: summary.kpis.auditedPages, source: 'page_audits' },
      total_defects: { value: Number(ex.total_defects ?? 0), source: 'page_audits' },
      tracked_keywords: { value: Number(ex.tracked_kw ?? 0), source: 'keywords' },
      top10_keywords: { value: Number(ex.top10_kw ?? 0), source: 'keywords' },
      ai_mention_rate: { value: aiMentionRate, source: 'visibility_observations' },
      ai_citation_rate: { value: summary.kpis.citationSampleSize > 0 ? summary.kpis.citationRatePct : null, source: 'visibility_observations' },
      referring_domains: { value: Number(ex.ref_domains ?? 0), source: 'backlinks' },
      gsc_clicks_30d: { value: gscHasRows ? Number(ex.gsc_clicks ?? 0) : null, source: 'search_performance' },
      gsc_impressions_30d: { value: gscHasRows ? Number(ex.gsc_impressions ?? 0) : null, source: 'search_performance' },
      conversions_30d: { value: conv30d, source: 'revenue_events' },
      revenue_cents_30d: { value: conv30d > 0 ? Number(ex.rev_30d ?? 0) : null, source: 'revenue_events' },
      open_opportunities: { value: Number(ex.open_opps ?? 0), source: 'opportunities' },
      published_docs: { value: Number(ex.pub_docs ?? 0), source: 'content_documents' },
    };

    const evaluatedWidgets = (dash.widgets as unknown as KpiWidgetSpec[]).map((w) => {
      const m = values[w.metric] ?? { value: null, source: 'unknown' };
      const targetMet =
        w.targetValue != null && m.value !== null ? m.value >= w.targetValue : null;
      return {
        ...w,
        value: m.value,
        source: m.source,
        targetMet,
      };
    });

    return {
      dashboard: { id: dash.id, name: dash.name, description: dash.description },
      evaluatedAt: new Date().toISOString(),
      widgets: evaluatedWidgets,
      annotations: dash.annotations ?? [],
    };
  });

  // =========================================================================
  // 2. STRATEGY KNOWLEDGE GRAPH (Persisted Nodes, Edges & Authority Scoring)
  // =========================================================================
  app.post('/api/projects/:projectId/intelligence/knowledge-graph/rebuild', async (req) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    await assertProjectInScope(db, req, projectId);
    const tenantId = req.tenantCtx.tenantId;

    const [audits, kws, links, obs, opps] = await Promise.all([
      db.select().from(pageAudits).where(and(eq(pageAudits.tenantId, tenantId), eq(pageAudits.projectId, projectId))).orderBy(desc(pageAudits.fetchedAt)).limit(500),
      db.select().from(keywords).where(and(eq(keywords.tenantId, tenantId), eq(keywords.projectId, projectId))).limit(500),
      db.select().from(backlinks).where(and(eq(backlinks.tenantId, tenantId), eq(backlinks.projectId, projectId), eq(backlinks.isLost, false))).limit(1000),
      db.select().from(visibilityObservations).where(and(eq(visibilityObservations.tenantId, tenantId), eq(visibilityObservations.projectId, projectId))).orderBy(desc(visibilityObservations.observedAt)).limit(500),
      db.select().from(opportunities).where(and(eq(opportunities.tenantId, tenantId), eq(opportunities.projectId, projectId))).limit(200),
    ]);

    const nodeMap = new Map<string, { id: string; nodeType: string; nodeKey: string; label: string; authorityScore: number; metrics: Record<string, unknown> }>();
    const edgeMap = new Map<string, { id: string; sourceNodeId: string; targetNodeId: string; edgeType: string; weight: number; evidence: Record<string, unknown> }>();

    const ensureNode = (nodeType: string, nodeKey: string, label: string, scoreDelta = 0, metrics: Record<string, unknown> = {}) => {
      const composite = `${nodeType}:${nodeKey}`;
      let existing = nodeMap.get(composite);
      if (!existing) {
        const digest = crypto.createHash('sha256').update(`${tenantId}:${projectId}:${composite}`).digest('hex').slice(0, 20);
        existing = {
          id: `kgn_${digest}`,
          nodeType,
          nodeKey,
          label: label.slice(0, 240),
          authorityScore: 0,
          metrics: {},
        };
        nodeMap.set(composite, existing);
      }
      existing.authorityScore += scoreDelta;
      existing.metrics = { ...existing.metrics, ...metrics };
      return existing;
    };

    const ensureEdge = (srcId: string, dstId: string, edgeType: string, weight: number, evidence: Record<string, unknown> = {}) => {
      const k = `${srcId}|${dstId}|${edgeType}`;
      const existing = edgeMap.get(k);
      if (existing) {
        existing.weight += weight;
      } else {
        const digest = crypto.createHash('sha256').update(`${tenantId}:${projectId}:${k}`).digest('hex').slice(0, 20);
        edgeMap.set(k, { id: `kge_${digest}`, sourceNodeId: srcId, targetNodeId: dstId, edgeType, weight, evidence });
      }
    };

    const seenPages = new Set<string>();
    for (const a of audits) {
      if (seenPages.has(a.url)) continue;
      seenPages.add(a.url);
      ensureNode('page', a.url, a.title || a.url, Math.max(1, a.readinessScore / 20), {
        readinessScore: a.readinessScore,
        statusCode: a.statusCode,
        defectCount: (a.defects ?? []).length,
      });
    }

    for (const k of kws) {
      const kwNode = ensureNode('keyword', k.term.toLowerCase(), k.term, k.currentRank && k.currentRank <= 10 ? 5 : 2, {
        currentRank: k.currentRank,
        monthlyVolume: k.monthlyVolume,
        intent: k.intent,
      });
      if (k.cluster) {
        const topicNode = ensureNode('topic', k.cluster.toLowerCase(), k.cluster, 2);
        ensureEdge(kwNode.id, topicNode.id, 'belongs_to_topic', 1);
      }
      if (k.targetUrl) {
        const pageNode = ensureNode('page', k.targetUrl, k.targetUrl, 1);
        ensureEdge(kwNode.id, pageNode.id, 'targets', k.currentRank ? Math.max(1, 20 - Math.min(19, k.currentRank)) : 1, {
          currentRank: k.currentRank,
        });
      }
    }

    for (const bl of links) {
      // Provider-reported domain rank only; no invented authority. Unknown rank keeps the neutral base weight.
      const domNode = ensureNode('referring_domain', bl.sourceDomain.toLowerCase(), bl.sourceDomain, 1 + (bl.domainRank ?? 0) / 25, {
        domainRank: bl.domainRank,
        dataOrigin: bl.dataOrigin,
      });
      const pageNode = ensureNode('page', bl.targetUrl, bl.targetUrl, 2 + (bl.domainRank ?? 0) / 30);
      ensureEdge(domNode.id, pageNode.id, 'links_to', bl.isDofollow ? 1.0 : 0.4, {
        anchor: bl.anchorText,
        dofollow: bl.isDofollow,
        lost: bl.isLost,
      });
    }

    for (const o of obs) {
      const engNode = ensureNode('ai_engine', o.engine, o.engine, o.cited ? 2 : 0.5);
      for (const c of o.citations ?? []) {
        if (c.belongsToBrand && typeof c.url === 'string' && c.url) {
          const pageNode = ensureNode('page', c.url, c.url, 4);
          ensureEdge(engNode.id, pageNode.id, 'cites', 2, { query: o.query });
        }
      }
    }

    for (const opp of opps) {
      const oppNode = ensureNode('opportunity', opp.id, opp.title, opp.priorityScore / 10, {
        status: opp.status,
        category: opp.category,
        priorityScore: opp.priorityScore,
      });
      if (opp.targetUrl) {
        const pageNode = ensureNode('page', opp.targetUrl, opp.targetUrl, 1);
        ensureEdge(oppNode.id, pageNode.id, 'recommends_action', Math.max(1, opp.priorityScore / 20));
      }
    }

    const nodes = [...nodeMap.values()];
    const edges = [...edgeMap.values()];

    await db.transaction(async (tx) => {
      await tx.delete(knowledgeGraphEdges).where(and(eq(knowledgeGraphEdges.tenantId, tenantId), eq(knowledgeGraphEdges.projectId, projectId)));
      await tx.delete(knowledgeGraphNodes).where(and(eq(knowledgeGraphNodes.tenantId, tenantId), eq(knowledgeGraphNodes.projectId, projectId)));
      if (nodes.length) {
        await tx.insert(knowledgeGraphNodes).values(
          nodes.map((n) => ({
            ...n,
            tenantId,
            projectId,
            authorityScore: Number(n.authorityScore.toFixed(2)),
          })),
        );
      }
      if (edges.length) {
        await tx.insert(knowledgeGraphEdges).values(
          edges.map((e) => ({
            ...e,
            tenantId,
            projectId,
            weight: Number(e.weight.toFixed(2)),
          })),
        );
      }
    });

    return {
      rebuilt: true,
      nodeCount: nodes.length,
      edgeCount: edges.length,
      topAuthorityPages: nodes
        .filter((n) => n.nodeType === 'page')
        .sort((a, b) => b.authorityScore - a.authorityScore)
        .slice(0, 10),
    };
  });

  app.get('/api/projects/:projectId/intelligence/knowledge-graph', async (req) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    await assertProjectInScope(db, req, projectId);
    const tenantId = req.tenantCtx.tenantId;
    const [nodes, edges] = await Promise.all([
      db.select().from(knowledgeGraphNodes).where(and(eq(knowledgeGraphNodes.tenantId, tenantId), eq(knowledgeGraphNodes.projectId, projectId))).orderBy(desc(knowledgeGraphNodes.authorityScore)).limit(300),
      db.select().from(knowledgeGraphEdges).where(and(eq(knowledgeGraphEdges.tenantId, tenantId), eq(knowledgeGraphEdges.projectId, projectId))).limit(600),
    ]);
    const countsByType: Record<string, number> = {};
    for (const n of nodes) countsByType[n.nodeType] = (countsByType[n.nodeType] ?? 0) + 1;
    return {
      nodeCount: nodes.length,
      edgeCount: edges.length,
      countsByType,
      nodes,
      edges,
    };
  });

  // =========================================================================
  // 3. AGENCY PROFITABILITY & BILLING LEDGER (Strictly Project-Scoped)
  // =========================================================================
  app.get('/api/projects/:projectId/agency/billing', async (req) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    await assertProjectInScope(db, req, projectId);
    const [profile] = await db
      .select()
      .from(agencyBillingProfiles)
      .where(and(eq(agencyBillingProfiles.tenantId, req.tenantCtx.tenantId), eq(agencyBillingProfiles.projectId, projectId)));
    const logs = await db
      .select()
      .from(agencyWorkLogs)
      .where(and(eq(agencyWorkLogs.tenantId, req.tenantCtx.tenantId), eq(agencyWorkLogs.projectId, projectId)))
      .orderBy(desc(agencyWorkLogs.loggedDay), desc(agencyWorkLogs.createdAt))
      .limit(100);
    return { profile: profile ?? null, workLogs: logs };
  });

  app.put('/api/projects/:projectId/agency/billing', async (req) => {
    requirePermission(req, 'projects:manage');
    const { projectId } = req.params as { projectId: string };
    await assertProjectInScope(db, req, projectId);
    const body = (req.body ?? {}) as {
      monthlyRetainerCents?: number;
      hourlyCostCents?: number;
      currency?: string;
      targetMarginPct?: number;
      notes?: string;
    };
    const retainer = Math.round(Number(body.monthlyRetainerCents ?? 0));
    const hourly = Math.round(Number(body.hourlyCostCents ?? 0));
    if (!Number.isFinite(retainer) || retainer < 0 || !Number.isFinite(hourly) || hourly < 0) {
      throw httpError(400, 'monthlyRetainerCents and hourlyCostCents must be non-negative integers.');
    }
    const currency = (body.currency ?? 'GBP').trim().toUpperCase().slice(0, 6);
    const targetMarginPct = Math.max(0, Math.min(99, Number(body.targetMarginPct ?? 50)));
    const [existing] = await db
      .select()
      .from(agencyBillingProfiles)
      .where(and(eq(agencyBillingProfiles.tenantId, req.tenantCtx.tenantId), eq(agencyBillingProfiles.projectId, projectId)));

    if (existing) {
      await db
        .update(agencyBillingProfiles)
        .set({
          monthlyRetainerCents: retainer,
          hourlyCostCents: hourly,
          currency,
          targetMarginPct,
          notes: body.notes?.trim().slice(0, 500) || null,
          updatedBy: req.tenantCtx.userId,
          updatedAt: new Date(),
        })
        .where(eq(agencyBillingProfiles.id, existing.id));
    } else {
      await db.insert(agencyBillingProfiles).values({
        id: `abp_${crypto.randomUUID()}`,
        tenantId: req.tenantCtx.tenantId,
        projectId,
        monthlyRetainerCents: retainer,
        hourlyCostCents: hourly,
        currency,
        targetMarginPct,
        notes: body.notes?.trim().slice(0, 500) || null,
        updatedBy: req.tenantCtx.userId,
      });
    }
    const [saved] = await db
      .select()
      .from(agencyBillingProfiles)
      .where(and(eq(agencyBillingProfiles.tenantId, req.tenantCtx.tenantId), eq(agencyBillingProfiles.projectId, projectId)));
    return { profile: saved };
  });

  app.post('/api/projects/:projectId/agency/work-logs', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    await assertProjectInScope(db, req, projectId);
    const body = (req.body ?? {}) as {
      minutes?: number;
      category?: string;
      note?: string;
      directCostCents?: number;
      loggedDay?: string;
    };
    const minutes = Math.round(Number(body.minutes ?? 0));
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 1440) {
      throw httpError(400, 'minutes must be between 1 and 1440.');
    }
    const directCostCents = Math.max(0, Math.round(Number(body.directCostCents ?? 0)));
    const loggedDay = body.loggedDay && /^\d{4}-\d{2}-\d{2}$/.test(body.loggedDay)
      ? body.loggedDay
      : new Date().toISOString().slice(0, 10);

    const id = `awl_${crypto.randomUUID()}`;
    await db.insert(agencyWorkLogs).values({
      id,
      tenantId: req.tenantCtx.tenantId,
      projectId,
      userId: req.tenantCtx.userId,
      minutes,
      category: (body.category ?? 'seo_execution').trim().slice(0, 60),
      note: body.note?.trim().slice(0, 400) || null,
      directCostCents,
      loggedDay,
    });
    const [created] = await db.select().from(agencyWorkLogs).where(eq(agencyWorkLogs.id, id));
    return reply.code(201).send({ workLog: created });
  });

  app.get('/api/agency/profitability', async (req) => {
    requirePermission(req, 'workspace:read');
    const tenantId = req.tenantCtx.tenantId;
    const allowed = req.tenantCtx.allowedProjectIds;
    const tenantProjects = await db.select().from(projects).where(eq(projects.tenantId, tenantId));
    const visibleProjects = allowed
      ? tenantProjects.filter((p) => allowed.includes(p.id))
      : tenantProjects;
    const visibleIds = visibleProjects.map((p) => p.id);
    if (!visibleIds.length) return { projects: [], totalsByCurrency: {} };

    const [profiles, logs] = await Promise.all([
      db.select().from(agencyBillingProfiles).where(and(eq(agencyBillingProfiles.tenantId, tenantId), inArray(agencyBillingProfiles.projectId, visibleIds))),
      db.select().from(agencyWorkLogs).where(and(eq(agencyWorkLogs.tenantId, tenantId), inArray(agencyWorkLogs.projectId, visibleIds))),
    ]);

    const profileByProject = new Map(profiles.map((p) => [p.projectId, p]));
    const rows = visibleProjects.map((proj) => {
      const prof = profileByProject.get(proj.id);
      const projLogs = logs.filter((l) => l.projectId === proj.id);
      const loggedMinutes = projLogs.reduce((s, l) => s + l.minutes, 0);
      const directCostCents = projLogs.reduce((s, l) => s + l.directCostCents, 0);
      const providerSpendCents = Math.round(proj.monthlySpendCents ?? 0);
      const hourlyCostCents = prof?.hourlyCostCents ?? 0;
      const laborCostCents = Math.round((loggedMinutes / 60) * hourlyCostCents);
      const totalCostCents = laborCostCents + directCostCents + providerSpendCents;
      const retainerCents = prof ? prof.monthlyRetainerCents : null;
      const grossProfitCents = retainerCents !== null ? retainerCents - totalCostCents : null;
      const grossMarginPct =
        retainerCents !== null && retainerCents > 0 && grossProfitCents !== null
          ? Number(((grossProfitCents / retainerCents) * 100).toFixed(1))
          : null;

      return {
        projectId: proj.id,
        projectName: proj.name,
        currency: prof?.currency ?? proj.currency,
        monthlyRetainerCents: retainerCents,
        hourlyCostCents: prof ? prof.hourlyCostCents : null,
        loggedMinutes,
        laborCostCents,
        directCostCents,
        providerSpendCents,
        totalCostCents,
        grossProfitCents,
        grossMarginPct,
        targetMarginPct: prof?.targetMarginPct ?? null,
        onTarget: grossMarginPct !== null && prof ? grossMarginPct >= prof.targetMarginPct : null,
      };
    });

    const totalsByCurrency: Record<string, { retainerCents: number; totalCostCents: number; grossProfitCents: number }> = {};
    for (const r of rows) {
      if (r.monthlyRetainerCents === null) continue;
      const cur = totalsByCurrency[r.currency] ?? { retainerCents: 0, totalCostCents: 0, grossProfitCents: 0 };
      cur.retainerCents += r.monthlyRetainerCents;
      cur.totalCostCents += r.totalCostCents;
      cur.grossProfitCents += r.grossProfitCents ?? 0;
      totalsByCurrency[r.currency] = cur;
    }

    return { projects: rows, totalsByCurrency };
  });

  // =========================================================================
  // 4. ECOMMERCE CATALOGUE SYNCHRONISATION (Shopify & WooCommerce)
  // =========================================================================
  app.get('/api/projects/:projectId/ecommerce/products', async (req) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    await assertProjectInScope(db, req, projectId);
    const items = await db
      .select()
      .from(ecommerceProducts)
      .where(and(eq(ecommerceProducts.tenantId, req.tenantCtx.tenantId), eq(ecommerceProducts.projectId, projectId)))
      .orderBy(desc(ecommerceProducts.syncedAt))
      .limit(500);
    return { products: items };
  });

  app.post('/api/projects/:projectId/ecommerce/sync-catalogue', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const project = await assertProjectInScope(db, req, projectId);
    const body = (req.body ?? {}) as {
      platform?: EcommercePlatform;
      storeBaseUrl?: string;
      currency?: string;
      limit?: number;
    };
    const platform = body.platform;
    if (platform !== 'shopify' && platform !== 'woocommerce') {
      throw httpError(400, 'platform must be "shopify" or "woocommerce".');
    }
    const storeBaseUrl = (body.storeBaseUrl ?? '').trim();
    if (!storeBaseUrl || !URL.canParse(storeBaseUrl)) {
      throw httpError(400, 'Valid storeBaseUrl is required.');
    }
    const credential =
      (await getScopedSecret(db, masterKey, req.tenantCtx.tenantId, projectId, platform, 'api_key')) ??
      (await getScopedSecret(db, masterKey, req.tenantCtx.tenantId, projectId, platform, 'access_token'));
    if (!credential) {
      throw httpError(400, `No encrypted ${platform} credential configured for this project in Settings.`);
    }

    const allowLoopback = process.env.OWNVERO_RANK_ALLOW_LOOPBACK_INTEGRATIONS_FOR_TESTS === '1';
    let synced;
    try {
      synced = await syncEcommerceCatalogue({
        platform,
        storeBaseUrl,
        credential,
        currency: body.currency ?? project.currency,
        limit: body.limit,
        allowLoopbackForTests: allowLoopback,
      });
    } catch (err) {
      throw httpError(502, err instanceof Error ? err.message : 'Ecommerce catalogue sync failed.');
    }

    const now = new Date();
    for (const p of synced.products) {
      const id = `ecp_${crypto.createHash('sha256').update(`${req.tenantCtx.tenantId}:${projectId}:${platform}:${p.sku}:${p.variant}`).digest('hex').slice(0, 20)}`;
      await db
        .insert(ecommerceProducts)
        .values({
          id,
          tenantId: req.tenantCtx.tenantId,
          projectId,
          platform: p.platform,
          externalProductId: p.externalProductId,
          sku: p.sku,
          variant: p.variant,
          title: p.title,
          productUrl: p.productUrl,
          priceAmount: p.priceAmount,
          currency: p.currency,
          availability: p.availability,
          inventoryQuantity: p.inventoryQuantity,
          dataOrigin: 'live_observed',
          syncedAt: now,
        })
        .onConflictDoUpdate({
          target: [ecommerceProducts.id],
          set: {
            title: p.title,
            productUrl: p.productUrl,
            priceAmount: p.priceAmount,
            currency: p.currency,
            availability: p.availability,
            inventoryQuantity: p.inventoryQuantity,
            syncedAt: now,
          },
        });
    }

    return reply.code(201).send({
      platform,
      endpoint: synced.endpoint,
      syncedCount: synced.products.length,
      products: synced.products,
    });
  });

  // =========================================================================
  // 5. FULL BACKLINK GRAPH (Domains, Anchors, Velocity & Targets)
  // =========================================================================
  app.get('/api/projects/:projectId/authority/backlink-graph', async (req) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    await assertProjectInScope(db, req, projectId);
    const tenantId = req.tenantCtx.tenantId;

    const [links, snaps] = await Promise.all([
      db.select().from(backlinks).where(and(eq(backlinks.tenantId, tenantId), eq(backlinks.projectId, projectId))).limit(5000),
      db
        .select()
        .from(researchSnapshots)
        .where(and(eq(researchSnapshots.tenantId, tenantId), eq(researchSnapshots.projectId, projectId), eq(researchSnapshots.kind, 'links')))
        .orderBy(desc(researchSnapshots.day))
        .limit(10),
    ]);

    const domainStats = new Map<string, { domain: string; activeLinks: number; lostLinks: number; dofollowLinks: number; maxDa: number | null; targets: Set<string> }>();
    const targetStats = new Map<string, { targetUrl: string; activeLinks: number; referringDomains: Set<string>; dofollowLinks: number }>();
    const anchorCounts = new Map<string, number>();

    let activeCount = 0;
    let lostCount = 0;
    let dofollowCount = 0;

    for (const l of links) {
      const dom = l.sourceDomain.toLowerCase();
      const d = domainStats.get(dom) ?? { domain: dom, activeLinks: 0, lostLinks: 0, dofollowLinks: 0, maxDa: null, targets: new Set<string>() };
      if (l.isLost) {
        lostCount++;
        d.lostLinks++;
      } else {
        activeCount++;
        d.activeLinks++;
        const isDofollow = l.isDofollow;
        if (isDofollow) {
          dofollowCount++;
          d.dofollowLinks++;
        }
        d.targets.add(l.targetUrl);
        const t = targetStats.get(l.targetUrl) ?? { targetUrl: l.targetUrl, activeLinks: 0, referringDomains: new Set<string>(), dofollowLinks: 0 };
        t.activeLinks++;
        t.referringDomains.add(dom);
        if (isDofollow) t.dofollowLinks++;
        targetStats.set(l.targetUrl, t);
        const anchor = (l.anchorText || '(empty)').trim().slice(0, 80);
        anchorCounts.set(anchor, (anchorCounts.get(anchor) ?? 0) + 1);
      }
      if (typeof l.domainRank === 'number' && (d.maxDa === null || l.domainRank > d.maxDa)) {
        d.maxDa = l.domainRank;
      }
      domainStats.set(dom, d);
    }

    const velocity = snaps
      .slice()
      .reverse()
      .map((s) => ({
        day: s.day,
        source: s.source,
        cohort: s.cohort,
        coverage: s.coverage,
        pairCount: Array.isArray(s.records) ? s.records.length : 0,
      }));

    return {
      summary: {
        totalActiveLinks: activeCount,
        totalLostLinks: lostCount,
        referringDomains: [...domainStats.values()].filter((d) => d.activeLinks > 0).length,
        dofollowRatioPct: activeCount > 0 ? Number(((dofollowCount / activeCount) * 100).toFixed(1)) : null,
      },
      topReferringDomains: [...domainStats.values()]
        .sort((a, b) => b.activeLinks - a.activeLinks || (b.maxDa ?? 0) - (a.maxDa ?? 0))
        .slice(0, 50)
        .map((d) => ({
          domain: d.domain,
          activeLinks: d.activeLinks,
          lostLinks: d.lostLinks,
          dofollowLinks: d.dofollowLinks,
          maxDomainRank: d.maxDa,
          uniqueTargets: d.targets.size,
        })),
      topTargetPages: [...targetStats.values()]
        .sort((a, b) => b.referringDomains.size - a.referringDomains.size || b.activeLinks - a.activeLinks)
        .slice(0, 50)
        .map((t) => ({
          targetUrl: t.targetUrl,
          activeLinks: t.activeLinks,
          referringDomains: t.referringDomains.size,
          dofollowLinks: t.dofollowLinks,
        })),
      anchorDistribution: [...anchorCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 30)
        .map(([anchor, count]) => ({
          anchor,
          count,
          sharePct: activeCount > 0 ? Number(((count / activeCount) * 100).toFixed(1)) : 0,
        })),
      snapshotVelocity: velocity,
    };
  });

  // =========================================================================
  // 6. UNIVERSAL ACTION CLOSURE VERIFICATION WORKFLOW
  // =========================================================================
  app.post('/api/projects/:projectId/opportunities/:opportunityId/verify-closure', async (req) => {
    requirePermission(req, 'content:write');
    const { projectId, opportunityId } = req.params as { projectId: string; opportunityId: string };
    await assertProjectInScope(db, req, projectId);
    const tenantId = req.tenantCtx.tenantId;

    const [opp] = await db
      .select()
      .from(opportunities)
      .where(and(eq(opportunities.id, opportunityId), eq(opportunities.tenantId, tenantId), eq(opportunities.projectId, projectId)));
    if (!opp) throw httpError(404, 'Opportunity not found.');

    const since = opp.createdAt;
    const checks: Array<{ rule: string; passed: boolean; detail: string }> = [];

    if (opp.category === 'technical_fix' || opp.category === 'schema_markup') {
      const recentAudits = opp.targetUrl
        ? await db
            .select()
            .from(pageAudits)
            .where(and(eq(pageAudits.tenantId, tenantId), eq(pageAudits.projectId, projectId), eq(pageAudits.url, opp.targetUrl)))
            .orderBy(desc(pageAudits.fetchedAt))
            .limit(2)
        : [];
      const latest = recentAudits[0];
      const freshAfterStart = Boolean(latest && latest.fetchedAt.getTime() >= opp.createdAt.getTime());
      const cleanStatus = Boolean(latest && latest.statusCode >= 200 && latest.statusCode < 300);
      const defectCount = (latest?.defects ?? []).length;
      checks.push({
        rule: 'post_action_audit_exists',
        passed: freshAfterStart,
        detail: latest ? `Latest audit ${latest.id} at ${latest.fetchedAt.toISOString()}` : 'No audit recorded for target URL.',
      });
      checks.push({
        rule: 'http_2xx_and_zero_critical_defects',
        passed: cleanStatus && defectCount === 0,
        detail: latest ? `HTTP ${latest.statusCode}, ${defectCount} remaining defect(s).` : 'Missing audit.',
      });
    } else if (opp.category === 'content_publish' || opp.category === 'content_refresh') {
      const docs = opp.targetUrl
        ? await db
            .select()
            .from(contentDocuments)
            .where(and(eq(contentDocuments.tenantId, tenantId), eq(contentDocuments.projectId, projectId), eq(contentDocuments.targetUrl, opp.targetUrl)))
            .orderBy(desc(contentDocuments.updatedAt))
            .limit(3)
        : [];
      const published = docs.find((d) => d.status === 'published');
      checks.push({
        rule: 'published_content_revision_exists',
        passed: Boolean(published),
        detail: published ? `Published document ${published.id} v${published.version}` : 'No published revision found for target URL.',
      });
    } else if (opp.category === 'ai_citation' || opp.category === 'ai_visibility') {
      const recentObs = await db
        .select()
        .from(visibilityObservations)
        .where(and(eq(visibilityObservations.tenantId, tenantId), eq(visibilityObservations.projectId, projectId)))
        .orderBy(desc(visibilityObservations.observedAt))
        .limit(25);
      const citedMatch = recentObs.find(
        (o) =>
          o.cited &&
          o.observedAt.getTime() >= opp.createdAt.getTime() &&
          (!opp.targetUrl || (o.citations ?? []).some((c) => c.belongsToBrand && c.url === opp.targetUrl)),
      );
      checks.push({
        rule: 'post_action_displayed_ai_citation',
        passed: Boolean(citedMatch),
        detail: citedMatch
          ? `Verified displayed citation in observation ${citedMatch.id} (${citedMatch.engine}).`
          : 'No post-action AI observation displaying brand citation for target URL.',
      });
    } else if (opp.category === 'local_nap') {
      const mismatches = await db
        .select()
        .from(napListings)
        .where(and(eq(napListings.tenantId, tenantId), eq(napListings.projectId, projectId), eq(napListings.status, 'mismatch')));
      checks.push({
        rule: 'zero_open_nap_mismatches',
        passed: mismatches.length === 0,
        detail: mismatches.length === 0 ? 'All tracked NAP directories consistent.' : `${mismatches.length} NAP mismatch(es) still open.`,
      });
    } else {
      const latestAudit = opp.targetUrl
        ? (
            await db
              .select()
              .from(pageAudits)
              .where(and(eq(pageAudits.tenantId, tenantId), eq(pageAudits.projectId, projectId), eq(pageAudits.url, opp.targetUrl)))
              .orderBy(desc(pageAudits.fetchedAt))
              .limit(1)
          )[0]
        : undefined;
      checks.push({
        rule: 'post_action_evidence_recorded',
        passed: Boolean(latestAudit && latestAudit.fetchedAt.getTime() >= since.getTime() - 1_000),
        detail: latestAudit ? `Verified against audit ${latestAudit.id}` : 'Record fresh post-action evidence before verifying closure.',
      });
    }

    const allPassed = checks.length > 0 && checks.every((c) => c.passed);
    if (!allPassed) {
      throw httpError(
        409,
        `CLOSURE_VERIFICATION_FAILED: ${checks.filter((c) => !c.passed).map((c) => `${c.rule} (${c.detail})`).join('; ')}`,
      );
    }

    const updatedEvidence = [
      ...(opp.evidenceRefs ?? []),
      {
        type: 'closure_verification',
        ref: new Date().toISOString(),
        detail: checks.map((c) => `${c.rule}: ${c.detail}`).join(' | '),
      },
    ];
    await db
      .update(opportunities)
      .set({ status: 'verified', evidenceRefs: updatedEvidence })
      .where(eq(opportunities.id, opp.id));

    await db.insert(auditLogs).values({
      id: `al_${crypto.randomUUID()}`,
      tenantId,
      actorId: req.tenantCtx.userId,
      action: 'opportunity.closure_verified',
      resourceType: 'opportunity',
      resourceId: opp.id,
      metadata: { category: opp.category, checks },
    });

    return { verified: true, opportunityId: opp.id, status: 'verified', checks };
  });

  // =========================================================================
  // 7. SIBLING PRODUCT CONTRACTS: Ownvero CRM, Ownvero Leads & AI WORKFORCE OS
  // =========================================================================

  // 7a. Ownvero CRM Multi-Touch Attribution (matched to Ownvero/Ownvero-CRM attribution.ts)
  app.get('/api/projects/:projectId/integrations/ownvero-crm/attribution', async (req) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    const project = await assertProjectInScope(db, req, projectId);
    const { model = 'u_shaped' } = req.query as { model?: string };
    const validModels: OwnveroCrmAttributionModel[] = ['first_touch', 'last_touch', 'linear', 'u_shaped'];
    const chosen: OwnveroCrmAttributionModel = validModels.includes(model as OwnveroCrmAttributionModel)
      ? (model as OwnveroCrmAttributionModel)
      : 'u_shaped';

    const events = await db
      .select()
      .from(revenueEvents)
      .where(and(eq(revenueEvents.tenantId, req.tenantCtx.tenantId), eq(revenueEvents.projectId, projectId)))
      .orderBy(revenueEvents.occurredAt)
      .limit(2000);

    const conversions = events.filter((e) => e.eventType === 'conversion');
    const touches = events.filter((e) => e.eventType !== 'conversion');

    const deals = conversions.map((conv) => {
      const convTime = conv.occurredAt.getTime();
      const windowStart = convTime - 90 * 86_400_000;
      const relatedTouches = touches
        .filter((t) => {
          const tt = t.occurredAt.getTime();
          if (tt > convTime || tt < windowStart) return false;
          if (conv.externalRef && t.externalRef && conv.externalRef === t.externalRef) return true;
          if (conv.landingUrl && t.landingUrl && conv.landingUrl === t.landingUrl) return true;
          return false;
        })
        .map((t) => ({ channel: t.sourceChannel, landingUrl: t.landingUrl, occurredAt: t.occurredAt.toISOString() }));

      const finalTouches = relatedTouches.length
        ? relatedTouches
        : conv.sourceChannel
          ? [{ channel: conv.sourceChannel, landingUrl: conv.landingUrl, occurredAt: conv.occurredAt.toISOString() }]
          : [];

      return {
        conversionId: conv.id,
        valueCents: conv.valueCents,
        currency: project.currency || 'GBP',
        touchpoints: finalTouches,
      };
    });

    return computeOwnveroCrmMultiTouchAttribution(deals, chosen);
  });

  // 7b. Ownvero CRM Outbound Signed Hook Sync (matched to Ownvero/Ownvero-CRM POST /api/public/hooks/:id)
  app.post('/api/projects/:projectId/integrations/ownvero-crm/sync-outbound', async (req, reply) => {
    requirePermission(req, 'content:approve');
    const { projectId } = req.params as { projectId: string };
    await assertProjectInScope(db, req, projectId);
    const body = (req.body ?? {}) as {
      hookUrl?: string;
      deliveryKey?: string;
      contact?: { email?: string; firstName?: string; lastName?: string; amount?: number; currency?: string; landingUrl?: string; sourceChannel?: string };
    };
    const hookUrl = (body.hookUrl ?? '').trim();
    if (!hookUrl || !URL.canParse(hookUrl)) throw httpError(400, 'Valid Ownvero CRM hookUrl is required.');
    assertSiblingEndpoint(hookUrl, 'Ownvero CRM hookUrl');
    if (!body.contact?.email) throw httpError(400, 'contact.email is required.');

    const secret =
      (await getScopedSecret(db, masterKey, req.tenantCtx.tenantId, projectId, 'ownvero_crm', `webhook_signing_secret:${projectId}`)) ??
      (await getScopedSecret(db, masterKey, req.tenantCtx.tenantId, projectId, 'ownvero_crm', 'webhook_secret'));
    if (!secret) throw httpError(409, 'INTEGRATION_NOT_CONFIGURED: Generate an Ownvero CRM signing secret in Settings first.');

    const deliveryKey = (body.deliveryKey ?? `ov_${crypto.randomUUID()}`).trim().slice(0, 120);
    const payload = {
      email: body.contact.email,
      first_name: body.contact.firstName ?? '',
      last_name: body.contact.lastName ?? '',
      amount: body.contact.amount ?? 0,
      currency: (body.contact.currency ?? 'GBP').toUpperCase(),
      source: 'ownvero-rank',
      project_id: projectId,
      landing_url: body.contact.landingUrl ?? null,
      source_channel: body.contact.sourceChannel ?? 'organic_search',
    };

    const result = await dispatchSignedSiblingWebhook({
      provider: 'ownvero_crm',
      endpointUrl: hookUrl,
      secret,
      deliveryKey,
      payload,
      allowLoopbackForTests: loopbackSiblingsForTests(),
    }).catch((err) => failedDispatch(err, deliveryKey, hookUrl));

    const receiptId = `rcp_${crypto.randomUUID()}`;
    await db
      .insert(externalIntegrationReceipts)
      .values({
        id: receiptId,
        tenantId: req.tenantCtx.tenantId,
        projectId,
        provider: 'ownvero_crm',
        direction: 'outbound',
        deliveryKey,
        endpoint: hookUrl,
        status: result.ok ? 'delivered' : 'failed',
        httpStatus: result.httpStatus,
        payload,
        response: typeof result.responseBody === 'object' && result.responseBody ? (result.responseBody as Record<string, unknown>) : { body: result.responseBody },
        createdBy: req.tenantCtx.userId,
      })
      .onConflictDoNothing();

    return reply.code(result.ok ? 201 : 502).send({ receiptId, ...result });
  });

  // 7c. Ownvero Leads Human-Approved Prospect Handoff + Signed Status/Suppression Webhook
  app.post('/api/projects/:projectId/integrations/ownvero-leads/handoff', async (req, reply) => {
    requirePermission(req, 'content:approve');
    const { projectId } = req.params as { projectId: string };
    await assertProjectInScope(db, req, projectId);
    const body = (req.body ?? {}) as { prospectId?: string; endpointUrl?: string };
    if (!body.prospectId || !body.endpointUrl || !URL.canParse(body.endpointUrl)) {
      throw httpError(400, 'prospectId and valid Ownvero Leads endpointUrl are required.');
    }
    assertSiblingEndpoint(body.endpointUrl, 'Ownvero Leads endpointUrl');

    const [prospect] = await db
      .select()
      .from(linkProspects)
      .where(
        and(
          eq(linkProspects.id, body.prospectId),
          eq(linkProspects.tenantId, req.tenantCtx.tenantId),
          eq(linkProspects.projectId, projectId),
        ),
      );
    if (!prospect) throw httpError(404, 'Link prospect not found.');
    if (prospect.status !== 'approved') {
      throw httpError(409, `PROSPECT_APPROVAL_REQUIRED: Prospect must be human-approved before Ownvero Leads handoff (current status: ${prospect.status}).`);
    }

    const secret =
      (await getScopedSecret(db, masterKey, req.tenantCtx.tenantId, projectId, 'ownvero_leads', 'webhook_secret')) ??
      (await getScopedSecret(db, masterKey, req.tenantCtx.tenantId, projectId, 'ownvero_leads', 'api_key'));
    if (!secret) throw httpError(409, 'INTEGRATION_NOT_CONFIGURED: Generate an Ownvero Leads relay signing secret in Settings first.');

    const deliveryKey = `prs_${prospect.id}_${Date.now()}`;
    const payload = {
      prospectId: prospect.id,
      projectId,
      kind: prospect.kind,
      referringDomain: prospect.referringDomain,
      referringUrl: prospect.referringUrl,
      targetUrl: prospect.targetUrl,
      contactHint: prospect.contactHint,
      draftPitch: prospect.draftPitch,
      approvedBy: prospect.approvedBy,
      approvedAt: prospect.approvedAt?.toISOString() ?? null,
    };

    const endpointUrl = body.endpointUrl;
    const result = await dispatchSignedSiblingWebhook({
      provider: 'ownvero_leads',
      endpointUrl,
      secret,
      deliveryKey,
      payload,
      allowLoopbackForTests: loopbackSiblingsForTests(),
    }).catch((err) => failedDispatch(err, deliveryKey, endpointUrl));

    if (result.ok) {
      await db
        .update(linkProspects)
        .set({ status: 'sent_manual', updatedAt: new Date() })
        .where(eq(linkProspects.id, prospect.id));
    }

    const receiptId = `rcp_${crypto.randomUUID()}`;
    await db.insert(externalIntegrationReceipts).values({
      id: receiptId,
      tenantId: req.tenantCtx.tenantId,
      projectId,
      provider: 'ownvero_leads',
      direction: 'outbound',
      deliveryKey,
      endpoint: body.endpointUrl,
      status: result.ok ? 'delivered' : 'failed',
      httpStatus: result.httpStatus,
      payload,
      response: typeof result.responseBody === 'object' && result.responseBody ? (result.responseBody as Record<string, unknown>) : { body: result.responseBody },
      createdBy: req.tenantCtx.userId,
    });

    return reply.code(result.ok ? 201 : 502).send({ receiptId, ...result });
  });

  // 7c-ii. Ownvero Leads file interchange: CSV accepted by Ownvero Leads `import-preview` / `import`
  // (Ownvero/Ownvero-Leads `contact_data.csv_rows`, verified against a483a7d). Ownvero Leads is a local-first
  // desktop workspace with no network receiver, so this is the interoperable path for real installations.
  app.get('/api/projects/:projectId/integrations/ownvero-leads/export.csv', async (req, reply) => {
    requirePermission(req, 'content:approve');
    const { projectId } = req.params as { projectId: string };
    await assertProjectInScope(db, req, projectId);
    const rows = await db
      .select()
      .from(linkProspects)
      .where(
        and(
          eq(linkProspects.tenantId, req.tenantCtx.tenantId),
          eq(linkProspects.projectId, projectId),
          inArray(linkProspects.status, ['approved', 'sent_manual', 'in_review']),
          sql`${linkProspects.approvedAt} IS NOT NULL`,
        ),
      )
      .orderBy(desc(linkProspects.approvedAt))
      .limit(10_000);
    const cell = (v: unknown) => {
      let t = String(v ?? '').replace(/[\r\n]+/g, ' ').trim();
      if (/^[=+\-@]/.test(t)) t = `'${t}`; // spreadsheet-formula guard; Ownvero Leads strips this prefix on import
      return /[",]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
    };
    const header = ['company', 'website', 'source_url', 'relationship_type', 'relationship_status', 'permission_status', 'lead_id', 'date_observed'];
    const lines = [header.join(',')];
    for (const p of rows) {
      const domain = p.referringDomain.toLowerCase();
      lines.push(
        [
          domain,
          `https://${domain}`,
          p.referringUrl ?? '',
          `Ownvero Rank ${p.kind.replace(/_/g, ' ')}`,
          p.status === 'sent_manual' ? 'Handed off' : 'Approved for outreach',
          'Human-approved in Ownvero Rank',
          p.id,
          (p.approvedAt ?? p.updatedAt).toISOString().slice(0, 10),
        ]
          .map(cell)
          .join(','),
      );
    }
    await db.insert(auditLogs).values({
      id: `aud_${crypto.randomUUID()}`,
      tenantId: req.tenantCtx.tenantId,
      actorId: req.tenantCtx.userId,
      action: 'ownvero_leads.csv_exported',
      resourceType: 'project',
      resourceId: projectId,
      metadata: { rows: rows.length },
    });
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="ownvero-rank-ownvero-leads-${projectId}.csv"`)
      .header('cache-control', 'private, no-store')
      .send(lines.join('\r\n') + '\r\n');
  });

  app.post('/api/webhooks/ownvero-leads/:projectId', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
    if (!project) throw httpError(404, 'Project not found.');
    const secret = await getScopedSecret(db, masterKey, project.tenantId, projectId, 'ownvero_leads', 'webhook_secret');
    if (!secret) throw httpError(401, 'Ownvero Leads webhook secret not configured.');

    const rawBody = req.rawBody ?? (typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}));
    if (!req.headers['x-ownvero-rank-timestamp']) throw httpError(401, 'Missing x-ownvero-rank-timestamp header.');
    const check = verifySignedWebhookEnvelope({
      rawBody,
      signatureHeader: req.headers['x-ownvero-rank-signature'] as string | undefined,
      timestampHeader: req.headers['x-ownvero-rank-timestamp'] as string | undefined,
      secret,
    });
    if (!check.ok) throw httpError(401, check.reason ?? 'Invalid signature.');

    const body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) as {
      deliveryKey?: string;
      prospectId?: string;
      outcome?: 'replied' | 'won' | 'declined' | 'suppressed';
      note?: string;
    };
    if (!body.prospectId || !body.outcome) throw httpError(400, 'prospectId and outcome are required.');
    // Replay rejection: each delivery (explicit key, or the exact signature) is accepted once.
    const inboundKey = typeof body.deliveryKey === 'string' && body.deliveryKey.trim()
      ? body.deliveryKey.trim().slice(0, 160)
      : `sig_${crypto.createHash('sha256').update(String(req.headers['x-ownvero-rank-signature'])).digest('hex')}`;
    const accepted = await db
      .insert(externalIntegrationReceipts)
      .values({
        id: `rcp_${crypto.randomUUID()}`,
        tenantId: project.tenantId,
        projectId,
        provider: 'ownvero_leads',
        direction: 'inbound',
        deliveryKey: inboundKey,
        endpoint: `/api/webhooks/ownvero-leads/${projectId}`,
        status: 'accepted',
        httpStatus: 200,
        payload: body as unknown as Record<string, unknown>,
      })
      .onConflictDoNothing()
      .returning();
    if (!accepted.length) throw httpError(409, 'REPLAY_REJECTED: This delivery was already processed.');
    const mappedStatus =
      body.outcome === 'won'
        ? 'reclaimed'
        : body.outcome === 'replied'
          ? 'in_review'
          : 'dismissed';
    await db
      .update(linkProspects)
      .set({
        status: mappedStatus,
        notes: body.outcome === 'suppressed' ? `[SUPPRESSED_BY_OWNVERO_LEADS] ${body.note ?? ''}`.trim() : body.note ?? undefined,
        updatedAt: new Date(),
      })
      .where(and(eq(linkProspects.id, body.prospectId), eq(linkProspects.tenantId, project.tenantId), eq(linkProspects.projectId, projectId)));

    return reply.send({ accepted: true, status: mappedStatus });
  });

  // 7d. Ownvero Automate Scoped External Task Delegation (Ownvero/AI-WORKFORCE-OPERATING-SYSTEM `POST /api/webhook` run command)
  app.post('/api/projects/:projectId/integrations/workforce-os/delegate', async (req, reply) => {
    requirePermission(req, 'content:approve');
    const { projectId } = req.params as { projectId: string };
    await assertProjectInScope(db, req, projectId);
    const body = (req.body ?? {}) as {
      endpointUrl?: string;
      agentId?: string;
      channel?: string;
      objective?: string;
      allowedCapabilities?: string[];
      budgetCeilingCents?: number;
      dryRun?: boolean;
      idempotencyKey?: string;
    };
    if (!body.endpointUrl || !URL.canParse(body.endpointUrl) || !body.objective?.trim()) {
      throw httpError(400, 'Valid Ownvero Automate webhook URL and objective are required.');
    }
    const endpoint = assertSiblingEndpoint(body.endpointUrl, 'Ownvero Automate webhook URL');
    if (endpoint.pathname !== '/api/webhook' || endpoint.search || endpoint.username || endpoint.password) {
      throw httpError(400, 'Use the Ownvero Automate installation webhook URL ending in /api/webhook, without query strings or credentials.');
    }
    if (!body.agentId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.agentId)) {
      throw httpError(400, 'agentId must be the UUID of an Ownvero Automate assignment owned by the service account.');
    }
    const channel = (body.channel ?? 'ownvero-rank').trim();
    if (!channel || channel.length > 180) throw httpError(400, 'channel must be 1–180 characters.');
    const objective = body.objective.trim().slice(0, 500);

    const secret = await getScopedSecret(db, masterKey, req.tenantCtx.tenantId, projectId, 'workforce_os', 'webhook_secret');
    const serviceToken = await getScopedSecret(db, masterKey, req.tenantCtx.tenantId, projectId, 'workforce_os', 'api_key');
    if (!secret || secret.length < WORKFORCE_OS_MIN_SECRET_LENGTH) {
      throw httpError(409, 'INTEGRATION_NOT_CONFIGURED: Generate an Ownvero Automate signing secret in Settings and set it as WEBHOOK_SECRET on the Ownvero Automate installation.');
    }
    if (!serviceToken) {
      throw httpError(409, 'INTEGRATION_NOT_CONFIGURED: Store the Ownvero Automate service key (provider workforce_os, key api_key) in Settings first.');
    }

    // Idempotency: a repeated request key returns the original delegation instead of dispatching twice.
    const requestKey = typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim() ? body.idempotencyKey.trim().slice(0, 120) : null;
    const deliveryKey = requestKey
      ? `wfos_k_${crypto.createHash('sha256').update(`${projectId}\0${requestKey}`).digest('hex').slice(0, 40)}`
      : `wfos_${crypto.randomUUID()}`;
    if (requestKey) {
      const [prior] = await db
        .select()
        .from(externalIntegrationReceipts)
        .where(
          and(
            eq(externalIntegrationReceipts.tenantId, req.tenantCtx.tenantId),
            eq(externalIntegrationReceipts.projectId, projectId),
            eq(externalIntegrationReceipts.provider, 'workforce_os'),
            eq(externalIntegrationReceipts.direction, 'outbound'),
            eq(externalIntegrationReceipts.deliveryKey, deliveryKey),
          ),
        );
      if (prior) {
        return reply.code(200).send({
          duplicate: true,
          taskId: (prior.payload as { input?: { ownveroRankTaskId?: string } }).input?.ownveroRankTaskId ?? null,
          receiptId: prior.id,
          externalTaskId: (prior.response as { result?: { id?: string } } | null)?.result?.id ?? null,
          ok: prior.status === 'delegated',
          httpStatus: prior.httpStatus,
        });
      }
    }

    const taskId = `wft_${crypto.randomUUID()}`;
    const budgetCeilingCents = Math.max(0, Math.min(50_000, Math.round(Number(body.budgetCeilingCents ?? 0)) || 0));
    const allowedCapabilities = Array.isArray(body.allowedCapabilities)
      ? body.allowedCapabilities.filter((c) => typeof c === 'string' && /^[a-z0-9_:-]{1,64}$/.test(c)).slice(0, 10)
      : ['read_project_evidence', 'draft_brief'];

    await db.insert(automationTasks).values({
      id: taskId,
      tenantId: req.tenantCtx.tenantId,
      projectId,
      agentId: `workforce_os:${body.agentId.toLowerCase()}`,
      title: `Ownvero Automate: ${objective.slice(0, 80)}`,
      prompt: objective,
      status: 'running',
      allowedTools: allowedCapabilities,
      requestedBy: req.tenantCtx.userId,
    });

    // Exact Ownvero Automate `run` action (strict schema in lib/contracts.ts): no extra top-level keys.
    const payload = {
      type: 'run',
      id: body.agentId.toLowerCase(),
      channel,
      key: deliveryKey,
      input: {
        source: 'ownvero-rank',
        ownveroRankTaskId: taskId,
        projectId,
        objective,
        allowedCapabilities,
        budgetCeilingCents,
      },
      dryRun: body.dryRun === true,
    };

    let result: Awaited<ReturnType<typeof dispatchSignedSiblingWebhook>>;
    try {
      result = await dispatchSignedSiblingWebhook({
        provider: 'workforce_os',
        endpointUrl: endpoint.toString(),
        secret,
        serviceToken,
        deliveryKey,
        payload,
        allowLoopbackForTests: process.env.OWNVERO_RANK_ALLOW_LOOPBACK_INTEGRATIONS_FOR_TESTS === '1',
      });
    } catch (err) {
      result = { ok: false, httpStatus: 0, deliveryKey, endpoint: endpoint.toString(), responseBody: { error: (err as Error).message } };
    }
    const remote = (result.responseBody ?? {}) as { ok?: boolean; result?: { id?: string; duplicate?: boolean } };
    const externalTaskId = result.ok && typeof remote.result?.id === 'string' ? remote.result.id : null;
    const delegated = result.ok && Boolean(externalTaskId);

    if (!delegated) {
      await db
        .update(automationTasks)
        .set({ status: 'failed', summary: `Ownvero Automate rejected or did not acknowledge the run (HTTP ${result.httpStatus}).`, finishedAt: new Date() })
        .where(eq(automationTasks.id, taskId));
    } else {
      await db
        .update(automationTasks)
        .set({ evidence: [{ provider: 'workforce_os', externalTaskId, endpoint: endpoint.origin }] })
        .where(eq(automationTasks.id, taskId));
    }

    const receiptId = `rcp_${crypto.randomUUID()}`;
    await db.insert(externalIntegrationReceipts).values({
      id: receiptId,
      tenantId: req.tenantCtx.tenantId,
      projectId,
      provider: 'workforce_os',
      direction: 'outbound',
      deliveryKey,
      endpoint: endpoint.toString(),
      status: delegated ? 'delegated' : 'failed',
      httpStatus: result.httpStatus,
      payload,
      response: typeof result.responseBody === 'object' && result.responseBody ? (result.responseBody as Record<string, unknown>) : { body: result.responseBody },
      createdBy: req.tenantCtx.userId,
    });

    return reply.code(delegated ? 201 : 502).send({ taskId, receiptId, externalTaskId, ...result });
  });

  // 7e. Poll a delegated Ownvero Automate task (`GET /api/tasks/:id`, A2A task view) and close the Ownvero Rank task.
  app.post('/api/projects/:projectId/integrations/workforce-os/tasks/:taskId/sync', async (req, reply) => {
    requirePermission(req, 'workspace:read');
    const { projectId, taskId } = req.params as { projectId: string; taskId: string };
    await assertProjectInScope(db, req, projectId);
    const [task] = await db
      .select()
      .from(automationTasks)
      .where(and(eq(automationTasks.id, taskId), eq(automationTasks.tenantId, req.tenantCtx.tenantId), eq(automationTasks.projectId, projectId)));
    if (!task || !task.agentId.startsWith('workforce_os:')) throw httpError(404, 'Delegated Ownvero Automate task not found.');
    const link = (task.evidence ?? []).find((e) => (e as { provider?: string }).provider === 'workforce_os') as
      | { externalTaskId?: string }
      | undefined;
    const [receipt] = await db
      .select()
      .from(externalIntegrationReceipts)
      .where(
        and(
          eq(externalIntegrationReceipts.tenantId, req.tenantCtx.tenantId),
          eq(externalIntegrationReceipts.projectId, projectId),
          eq(externalIntegrationReceipts.provider, 'workforce_os'),
          eq(externalIntegrationReceipts.direction, 'outbound'),
          eq(externalIntegrationReceipts.status, 'delegated'),
          sql`${externalIntegrationReceipts.payload} -> 'input' ->> 'ownveroRankTaskId' = ${taskId}`,
        ),
      );
    if (!link?.externalTaskId || !receipt) throw httpError(409, 'This task was never acknowledged by Ownvero Automate.');
    if (['completed', 'failed', 'cancelled'].includes(task.status)) {
      return reply.send({ taskId, status: task.status, externalTaskId: link.externalTaskId, final: true });
    }
    const serviceToken = await getScopedSecret(db, masterKey, req.tenantCtx.tenantId, projectId, 'workforce_os', 'api_key');
    if (!serviceToken) throw httpError(409, 'INTEGRATION_NOT_CONFIGURED: The Ownvero Automate service key was removed.');
    let remote: Awaited<ReturnType<typeof fetchWorkforceOsTask>>;
    try {
      remote = await fetchWorkforceOsTask({
        webhookUrl: receipt.endpoint,
        externalTaskId: link.externalTaskId,
        serviceToken,
        allowLoopbackForTests: process.env.OWNVERO_RANK_ALLOW_LOOPBACK_INTEGRATIONS_FOR_TESTS === '1',
      });
    } catch (err) {
      throw httpError(502, `Ownvero Automate unavailable: ${(err as Error).message}`);
    }
    if (!remote.ok || !remote.state) {
      throw httpError(502, `Ownvero Automate returned HTTP ${remote.httpStatus} for the task view.`);
    }
    const status = mapWorkforceOsTaskState(remote.state);
    const final = ['completed', 'failed', 'cancelled'].includes(status);
    const artifacts = (remote.body as { artifacts?: unknown[] }).artifacts;
    await db
      .update(automationTasks)
      .set({
        status,
        ...(final ? { finishedAt: new Date() } : {}),
        ...(status === 'completed'
          ? { summary: 'Completed in Ownvero Automate.', evidence: [...(task.evidence ?? []), { provider: 'workforce_os', artifacts: Array.isArray(artifacts) ? artifacts.slice(0, 10) : [] }] }
          : {}),
      })
      .where(and(eq(automationTasks.id, taskId), eq(automationTasks.tenantId, req.tenantCtx.tenantId)));
    return reply.send({ taskId, status, remoteState: remote.state, externalTaskId: link.externalTaskId, final });
  });

  app.post('/api/webhooks/workforce-os/:projectId', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
    if (!project) throw httpError(404, 'Project not found.');
    const secret = await getScopedSecret(db, masterKey, project.tenantId, projectId, 'workforce_os', 'webhook_secret');
    if (!secret) throw httpError(401, 'Ownvero Automate webhook secret not configured.');

    const rawBody = req.rawBody ?? (typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}));
    if (!req.headers['x-ownvero-rank-timestamp']) throw httpError(401, 'Missing x-ownvero-rank-timestamp header.');
    const check = verifySignedWebhookEnvelope({
      rawBody,
      signatureHeader: req.headers['x-ownvero-rank-signature'] as string | undefined,
      timestampHeader: req.headers['x-ownvero-rank-timestamp'] as string | undefined,
      secret,
    });
    if (!check.ok) throw httpError(401, check.reason ?? 'Invalid signature.');

    const body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) as {
      deliveryKey?: string;
      taskId?: string;
      status?: 'completed' | 'failed';
      costCents?: number;
      summary?: string;
      artifacts?: Record<string, unknown>;
    };
    if (!body.taskId || !body.status) throw httpError(400, 'taskId and status are required.');
    if (body.status !== 'completed' && body.status !== 'failed') throw httpError(400, 'status must be completed or failed.');
    // Replay rejection: each delivery (explicit key, or the exact signature) is accepted once.
    const inboundKey = typeof body.deliveryKey === 'string' && body.deliveryKey.trim()
      ? body.deliveryKey.trim().slice(0, 160)
      : `sig_${crypto.createHash('sha256').update(String(req.headers['x-ownvero-rank-signature'])).digest('hex')}`;
    const accepted = await db
      .insert(externalIntegrationReceipts)
      .values({
        id: `rcp_${crypto.randomUUID()}`,
        tenantId: project.tenantId,
        projectId,
        provider: 'workforce_os',
        direction: 'inbound',
        deliveryKey: inboundKey,
        endpoint: `/api/webhooks/workforce-os/${projectId}`,
        status: 'accepted',
        httpStatus: 200,
        payload: body as unknown as Record<string, unknown>,
      })
      .onConflictDoNothing()
      .returning();
    if (!accepted.length) throw httpError(409, 'REPLAY_REJECTED: This delivery was already processed.');

    const costCents = typeof body.costCents === 'number' && Number.isFinite(body.costCents) ? Math.max(0, Math.min(5_000_000, body.costCents)) : 0;
    const updated = await db
      .update(automationTasks)
      .set({
        status: body.status,
        costCents,
        summary: (body.summary ?? '').slice(0, 2000),
        evidence: sql`${automationTasks.evidence} || ${JSON.stringify(body.artifacts ? [{ provider: 'workforce_os', artifacts: body.artifacts }] : [])}::jsonb`,
        finishedAt: new Date(),
      })
      .where(
        and(
          eq(automationTasks.id, body.taskId),
          eq(automationTasks.tenantId, project.tenantId),
          eq(automationTasks.projectId, projectId),
          sql`${automationTasks.agentId} LIKE 'workforce_os:%'`,
          sql`${automationTasks.status} NOT IN ('completed','failed','cancelled')`,
        ),
      )
      .returning();
    if (!updated.length) throw httpError(404, 'No open delegated Ownvero Automate task matches this callback in this project.');

    return reply.send({ accepted: true, taskId: body.taskId, status: body.status });
  });

  app.get('/api/projects/:projectId/integrations/sibling-receipts', async (req) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    await assertProjectInScope(db, req, projectId);
    const items = await db
      .select()
      .from(externalIntegrationReceipts)
      .where(and(eq(externalIntegrationReceipts.tenantId, req.tenantCtx.tenantId), eq(externalIntegrationReceipts.projectId, projectId)))
      .orderBy(desc(externalIntegrationReceipts.createdAt))
      .limit(100);
    return { receipts: items };
  });

  app.post('/api/projects/:projectId/integrations/:provider/signing-secret', async (req, reply) => {
    requirePermission(req, 'integrations:manage');
    const { projectId, provider: providerSlug } = req.params as { projectId: string; provider: string };
    // URL slugs follow the sibling route convention (`workforce-os`, `ownvero-leads`), while stored provider ids use underscores.
    const provider = providerSlug.replaceAll('-', '_');
    if (provider !== 'ownvero_leads' && provider !== 'workforce_os') {
      throw httpError(400, 'provider must be ownvero-leads or workforce-os.');
    }
    await assertProjectInScope(db, req, projectId);
    const secret = `sig_${provider}_${crypto.randomBytes(24).toString('base64url')}`;
    const enc = encryptSecret(secret, masterKey);
    const id = `sec_${crypto.randomUUID()}`;
    await db
      .delete(encryptedSecrets)
      .where(
        and(
          eq(encryptedSecrets.tenantId, req.tenantCtx.tenantId),
          eq(encryptedSecrets.projectId, projectId),
          eq(encryptedSecrets.provider, provider),
          eq(encryptedSecrets.keyName, 'webhook_secret'),
        ),
      );
    await db.insert(encryptedSecrets).values({
      id,
      tenantId: req.tenantCtx.tenantId,
      projectId,
      provider,
      keyName: 'webhook_secret',
      ciphertext: enc.ciphertext,
      iv: enc.iv,
      authTag: enc.authTag,
    });
    return reply.code(201).send({
      provider,
      secret,
      webhookEndpoint: `/api/webhooks/${provider.replaceAll('_', '-')}/${projectId}`,
    });
  });
}
