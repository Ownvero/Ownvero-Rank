import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  and,
  auditLogs,
  crawlRuns,
  desc,
  eq,
  generatedReports,
  projects,
  reportTemplates,
  sql,
  tenants,
  type OwnveroRankDb,
} from '@ownvero-rank/db';
import { assertSafeOutboundUrl } from '@ownvero-rank/contracts';
import { buildWhiteLabelHtmlReport, buildWhiteLabelPdfReport } from '@ownvero-rank/content-execution';
import { httpError, isProjectAllowed, requirePermission } from './auth.js';
import { computeExecutiveSummarySql } from './executive-summary.js';

const VALID_SECTIONS = new Set([
  'executive_kpis',
  'top_opportunities',
  'technical_issues',
  'cannibalisation',
  'ai_visibility',
  'authority_prospects',
  'local_nap',
  'custom_note',
]);

const VALID_KPIS = new Set([
  'citation_rate',
  'readiness_score',
  'open_opportunities',
  'attributed_revenue',
  'monthly_spend',
  'audited_pages',
]);

export function registerAgencyV21(app: FastifyInstance, db: OwnveroRankDb) {
  // 1. Configurable Agency Report Templates & Cross-Domain KPI Builder
  app.get('/api/report-templates', async (req) => {
    requirePermission(req, 'workspace:read');
    const tenantId = req.tenantCtx.tenantId;
    const rows = await db
      .select()
      .from(reportTemplates)
      .where(eq(reportTemplates.tenantId, tenantId))
      .orderBy(desc(reportTemplates.updatedAt))
      .limit(100);
    return {
      templates: rows.filter((t) => !t.projectId || isProjectAllowed(req, t.projectId)),
    };
  });

  app.post('/api/report-templates', async (req, reply) => {
    requirePermission(req, 'content:write');
    const tenantId = req.tenantCtx.tenantId;
    const body = (req.body ?? {}) as {
      name?: string;
      description?: string;
      projectId?: string | null;
      sections?: string[];
      kpiMetrics?: string[];
      customNote?: string;
      scheduleCron?: string;
      deliveryWebhookUrl?: string;
    };
    const name = (body.name ?? '').trim();
    if (!name || name.length > 120) throw httpError(400, 'Template name (1–120 chars) is required.');

    const sections = (Array.isArray(body.sections) ? body.sections : ['executive_kpis', 'top_opportunities', 'technical_issues'])
      .filter((s) => VALID_SECTIONS.has(s));
    if (!sections.length) throw httpError(400, 'Select at least one valid report section.');

    const kpiMetrics = (Array.isArray(body.kpiMetrics) ? body.kpiMetrics : ['citation_rate', 'readiness_score', 'open_opportunities', 'attributed_revenue'])
      .filter((k) => VALID_KPIS.has(k));

    let safeWebhook: string | null = null;
    if (body.deliveryWebhookUrl?.trim()) {
      const checked = new URL(assertSafeOutboundUrl(body.deliveryWebhookUrl.trim()));
      if (checked.protocol !== 'https:') throw httpError(400, 'deliveryWebhookUrl must use HTTPS.');
      safeWebhook = checked.toString();
    }

    if (body.projectId) {
      if (!isProjectAllowed(req, body.projectId)) throw httpError(403, 'Project access denied.');
      const [p] = await db.select({ id: projects.id }).from(projects).where(and(eq(projects.id, body.projectId), eq(projects.tenantId, tenantId)));
      if (!p) throw httpError(404, 'Project not found.');
    }

    const id = `tpl_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const [created] = await db
      .insert(reportTemplates)
      .values({
        id,
        tenantId,
        projectId: body.projectId ?? null,
        name,
        description: body.description?.trim().slice(0, 500) || null,
        sections,
        kpiMetrics,
        customNote: body.customNote?.trim().slice(0, 2000) || null,
        scheduleCron: body.scheduleCron?.trim().slice(0, 64) || null,
        deliveryWebhookUrl: safeWebhook,
        createdBy: req.tenantCtx.userId,
      })
      .returning();

    return reply.code(201).send({ template: created });
  });

  app.delete('/api/report-templates/:templateId', async (req) => {
    requirePermission(req, 'content:write');
    const { templateId } = req.params as { templateId: string };
    const [deleted] = await db
      .delete(reportTemplates)
      .where(and(eq(reportTemplates.id, templateId), eq(reportTemplates.tenantId, req.tenantCtx.tenantId)))
      .returning();
    if (!deleted) throw httpError(404, 'Report template not found.');
    return { deleted: true, id: deleted.id };
  });

  // Generate a branded HTML or PDF report from a saved template (strict archive vs delivery distinction)
  app.post('/api/projects/:projectId/reports/generate-from-template', async (req, reply) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    const tenantId = req.tenantCtx.tenantId;
    const [project] = await db
      .select()
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.tenantId, tenantId)));
    if (!project) throw httpError(404, 'Project not found.');

    const body = (req.body ?? {}) as {
      templateId?: string;
      format?: 'html' | 'pdf';
      source?: 'live_observed' | 'imported' | 'demo_seed';
    };
    if (!body.templateId?.trim()) throw httpError(400, 'templateId is required.');
    const [tpl] = await db
      .select()
      .from(reportTemplates)
      .where(and(eq(reportTemplates.id, body.templateId.trim()), eq(reportTemplates.tenantId, tenantId)));
    if (!tpl || (tpl.projectId && tpl.projectId !== projectId)) {
      throw httpError(404, 'Report template not found for this project.');
    }

    const format = body.format === 'pdf' ? 'pdf' : 'html';
    const [tenantRow, crawlRows, summary] = await Promise.all([
      db.select().from(tenants).where(eq(tenants.id, tenantId)).then((r) => r[0]),
      db.select().from(crawlRuns).where(and(eq(crawlRuns.tenantId, tenantId), eq(crawlRuns.projectId, projectId))).orderBy(desc(crawlRuns.startedAt)).limit(1),
      computeExecutiveSummarySql(db, tenantId, project, body.source, 10),
    ]);

    const includeOpps = tpl.sections.includes('top_opportunities');
    const includeIssues = tpl.sections.includes('technical_issues');
    const reportData = {
      brand: tenantRow?.whiteLabelBrand ?? null,
      projectName: `${project.name} · ${tpl.name}`,
      primaryDomain: project.primaryDomain,
      market: project.market,
      currency: summary.currency,
      evidenceOrigin: summary.evidenceOrigin,
      revenueEvents: summary.revenueEvents,
      kpis: summary.kpis,
      crawlOrigin: crawlRows[0]?.dataOrigin,
      topOpportunities: includeOpps ? summary.topOpportunities : [],
      groupedIssues: includeIssues
        ? ((crawlRows[0]?.groupedIssues as Array<{ code: string; severity: string; affectedCount: number; recommendation: string }>) ?? []).slice(0, 12)
        : [],
    };

    let payloadText = format === 'pdf'
      ? buildWhiteLabelPdfReport(reportData).toString('base64')
      : buildWhiteLabelHtmlReport(reportData);

    if (format === 'html' && tpl.sections.includes('custom_note') && tpl.customNote) {
      const safeNote = tpl.customNote
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
      payloadText = payloadText.replace(
        '<footer>',
        `<section><h2>Executive Commentary</h2><p>${safeNote}</p></section>\n<footer>`,
      );
    }

    const id = `rep_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const title = `${project.name} — ${tpl.name} (${format.toUpperCase()})`;
    const [saved] = await db
      .insert(generatedReports)
      .values({
        id,
        tenantId,
        projectId,
        reportType: `template:${tpl.id}`,
        format,
        title,
        payloadText,
        templateId: tpl.id,
        deliveryStatus: 'archived', // Archive generated; no external delivery receipt until explicitly delivered
        deliveryReceipt: null,
        createdBy: req.tenantCtx.userId,
      })
      .returning();

    await db.insert(auditLogs).values({
      id: `aud_${crypto.randomUUID()}`,
      tenantId,
      actorId: req.tenantCtx.userId,
      action: 'report.generated_from_template',
      resourceType: 'generated_report',
      resourceId: saved!.id,
      metadata: { projectId, templateId: tpl.id, format, deliveryStatus: 'archived' },
    });

    return reply.code(201).send({
      report: {
        id: saved!.id,
        title: saved!.title,
        format: saved!.format,
        templateId: saved!.templateId,
        deliveryStatus: saved!.deliveryStatus,
        createdAt: saved!.createdAt,
      },
      downloadUrl: `/api/reports/${saved!.id}/download`,
    });
  });

  // 2. Agency Cross-Project Workload & Deliverable Dashboard (respects project-scoped access!)
  app.get('/api/agency/workload', async (req) => {
    requirePermission(req, 'workspace:read');
    const tenantId = req.tenantCtx.tenantId;

    const result = await db.execute(sql`
      select
        p.id as "projectId",
        p.name as "projectName",
        p.primary_domain as "primaryDomain",
        p.monthly_budget_cents as "monthlyBudgetCents",
        p.monthly_spend_cents as "monthlySpendCents",
        (select count(*)::int from opportunities o where o.tenant_id = p.tenant_id and o.project_id = p.id and o.status in ('open', 'in_progress')) as "openOpportunities",
        (select count(*)::int from approvals a where a.tenant_id = p.tenant_id and a.project_id = p.id and a.status = 'pending_approval') as "pendingApprovals",
        (select count(*)::int from content_documents d where d.tenant_id = p.tenant_id and d.project_id = p.id and d.status = 'draft') as "draftDocuments",
        (select count(*)::int from schedules s where s.tenant_id = p.tenant_id and s.project_id = p.id and s.enabled = true) as "activeSchedules",
        (select count(*)::int from link_prospects lp where lp.tenant_id = p.tenant_id and lp.project_id = p.id and lp.status in ('identified', 'in_review', 'approved')) as "openProspects",
        (select count(*)::int from local_reviews lr where lr.tenant_id = p.tenant_id and lr.project_id = p.id and lr.reply_status in ('unanswered', 'draft', 'stale')) as "pendingReviews"
      from projects p
      where p.tenant_id = ${tenantId}
      order by p.name asc
    `);

    const items = (result.rows as Array<Record<string, unknown>>)
      .filter((r) => isProjectAllowed(req, String(r.projectId)))
      .map((r) => ({
        projectId: String(r.projectId),
        projectName: String(r.projectName),
        primaryDomain: String(r.primaryDomain),
        monthlyBudgetCents: Number(r.monthlyBudgetCents ?? 0),
        monthlySpendCents: Number(r.monthlySpendCents ?? 0),
        openOpportunities: Number(r.openOpportunities ?? 0),
        pendingApprovals: Number(r.pendingApprovals ?? 0),
        draftDocuments: Number(r.draftDocuments ?? 0),
        activeSchedules: Number(r.activeSchedules ?? 0),
        openProspects: Number(r.openProspects ?? 0),
        pendingReviews: Number(r.pendingReviews ?? 0),
      }));

    return {
      projectCount: items.length,
      totals: {
        openOpportunities: items.reduce((s, i) => s + i.openOpportunities, 0),
        pendingApprovals: items.reduce((s, i) => s + i.pendingApprovals, 0),
        draftDocuments: items.reduce((s, i) => s + i.draftDocuments, 0),
        activeSchedules: items.reduce((s, i) => s + i.activeSchedules, 0),
        openProspects: items.reduce((s, i) => s + i.openProspects, 0),
        pendingReviews: items.reduce((s, i) => s + i.pendingReviews, 0),
      },
      projects: items,
    };
  });
}
