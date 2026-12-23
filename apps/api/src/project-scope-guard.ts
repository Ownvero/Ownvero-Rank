import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { sql, type OwnveroRankDb } from '@ownvero-rank/db';

/**
 * Project scope for routes that are not keyed by `:projectId`.
 *
 * `:projectId` routes are checked in the authentication hook. Routes keyed by another resource
 * (an approval, job, schedule, ...) are resolved here to the resource's project, so a
 * project-scoped staff member, named client or API token cannot act on another project's
 * resources by ID. Routes that change or reveal tenant-wide state are refused outright for
 * project-scoped accounts. Unknown resources pass through so the handler answers 404 as before.
 */

/** Route parameter -> table holding `tenant_id` and `project_id` for that resource. */
const RESOURCE_TABLES: Record<string, string> = {
  approvalId: 'approvals',
  jobId: 'jobs',
  scheduleId: 'schedules',
  taskId: 'automation_tasks',
  experimentId: 'experiments',
  templateId: 'report_templates',
  reportId: 'generated_reports',
};

/** Tenant-wide operations a project-scoped account may never perform. */
const TENANT_WIDE_ROUTES = new Set([
  'POST /api/strategies/:strategyId/learn',
  'POST /api/strategies/:strategyId/rollback',
  'GET /api/audit-logs',
  'GET /api/secrets',
  'DELETE /api/secrets/:provider/:keyName',
  'POST /api/integrations/:provider/test',
  'PATCH /api/tenant/branding',
  'POST /api/projects',
  'POST /api/members',
  'PATCH /api/members/:userId',
  'PATCH /api/members/:userId/scope',
  'DELETE /api/members/:userId',
  'POST /api/auth/project-memberships',
  'POST /api/onboarding/discover',
  'POST /api/onboarding/complete',
  'POST /api/reports/prospect-audit',
]);

const DENIED = 'FORBIDDEN: Your account is not authorised for this project.';
const TENANT_DENIED = 'FORBIDDEN: Project-scoped accounts cannot use workspace-wide controls.';

export function registerProjectScopeGuard(app: FastifyInstance, db: OwnveroRankDb) {
  app.addHook('preHandler', async (req: FastifyRequest, reply: FastifyReply) => {
    const ctx = req.tenantCtx;
    const allowed = ctx?.allowedProjectIds;
    if (!ctx || allowed === null || allowed === undefined) return;
    const routeUrl = req.routeOptions.url ?? '';
    const routeKey = `${req.method} ${routeUrl}`;
    if (routeUrl.includes(':projectId')) return; // checked in the authentication hook

    if (routeUrl.startsWith('/api/admin/') || TENANT_WIDE_ROUTES.has(routeKey)) {
      return reply.code(403).send({ error: TENANT_DENIED });
    }

    // Body-addressed project (e.g. storing a project credential): it must be one of the account's projects.
    if (routeKey === 'POST /api/secrets') {
      const projectId = (req.body as { projectId?: unknown } | undefined)?.projectId;
      if (typeof projectId !== 'string' || !allowed.includes(projectId)) return reply.code(403).send({ error: DENIED });
      const scopedRole = ctx.projectRoles?.[projectId];
      if (scopedRole) req.tenantCtx = { ...ctx, role: scopedRole };
      return;
    }

    const params = (req.params ?? {}) as Record<string, string | undefined>;
    for (const [param, table] of Object.entries(RESOURCE_TABLES)) {
      const id = params[param];
      if (!id) continue;
      const res = await db.execute(sql`select project_id from ${sql.identifier(table)} where id = ${id} and tenant_id = ${ctx.tenantId} limit 1`);
      if (!res.rows.length) return; // the handler reports the missing resource
      const projectId = (res.rows[0] as { project_id: string | null }).project_id;
      // A workspace-wide resource (no project) is outside every project scope.
      if (!projectId || !allowed.includes(projectId)) return reply.code(403).send({ error: DENIED });
      const scopedRole = ctx.projectRoles?.[projectId];
      if (scopedRole) req.tenantCtx = { ...ctx, role: scopedRole };
      return;
    }
  });
}
