import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  and,
  auditLogs,
  eq,
  jobs,
  listProjectMemberships,
  memberships,
  removeProjectMembership,
  schedules,
  tenants,
  upsertMembership,
  upsertProjectMembership,
  getMembershipRole,
  type OwnveroRankDb,
} from '@ownvero-rank/db';
import { canGrantRole, canManageMember, hasPermission, isRole } from '@ownvero-rank/contracts';
import { httpError, requirePermission } from './auth.js';

export interface TenantGovernanceState {
  emergencySuspended: boolean;
  emergencySuspendedAt: string | null;
  emergencySuspendReason: string | null;
  emergencySuspendedBy: string | null;
  requireDualApproval: boolean;
}

export async function getTenantGovernance(db: OwnveroRankDb, tenantId: string): Promise<TenantGovernanceState> {
  const [row] = await db
    .select({
      emergencySuspendedAt: tenants.emergencySuspendedAt,
      emergencySuspendReason: tenants.emergencySuspendReason,
      emergencySuspendedBy: tenants.emergencySuspendedBy,
      requireDualApproval: tenants.requireDualApproval,
    })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  return {
    emergencySuspended: Boolean(row?.emergencySuspendedAt),
    emergencySuspendedAt: row?.emergencySuspendedAt ? row.emergencySuspendedAt.toISOString() : null,
    emergencySuspendReason: row?.emergencySuspendReason ?? null,
    emergencySuspendedBy: row?.emergencySuspendedBy ?? null,
    requireDualApproval: Boolean(row?.requireDualApproval),
  };
}

export async function isTenantSuspended(db: OwnveroRankDb, tenantId: string): Promise<boolean> {
  const [row] = await db
    .select({ suspendedAt: tenants.emergencySuspendedAt })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  return Boolean(row?.suspendedAt);
}

/** Fails closed (HTTP 423 Locked) whenever a workspace is under emergency suspension. */
export async function assertTenantNotSuspended(db: OwnveroRankDb, tenantId: string): Promise<void> {
  const [row] = await db
    .select({ suspendedAt: tenants.emergencySuspendedAt, reason: tenants.emergencySuspendReason })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  if (row?.suspendedAt) {
    throw httpError(
      423,
      `TENANT_SUSPENDED: Workspace operations are suspended (${row.reason || 'emergency stop'}). Resume in Settings or Automation before dispatching work.`,
    );
  }
}

const SUSPENDED_BLOCKED_ROUTES = new Set([
  'POST /api/projects/:projectId/visibility/probe',
  'POST /api/projects/:projectId/visibility/local-probe',
  'POST /api/projects/:projectId/crawls',
  'POST /api/projects/:projectId/crawls/queue',
  'POST /api/projects/:projectId/audits/render-crawl',
  'POST /api/projects/:projectId/schedules',
  'POST /api/projects/:projectId/research/keywords',
  'POST /api/projects/:projectId/research/serp',
  'POST /api/projects/:projectId/research/domain',
  'POST /api/projects/:projectId/research/backlinks',
  'POST /api/projects/:projectId/integrations/first-party/sync',
  'POST /api/projects/:projectId/integrations/:provider/refresh-oauth',
  'POST /api/projects/:projectId/integrations/:provider/oauth/initiate',
  'POST /api/projects/:projectId/integrations/:provider/oauth/callback',
  'POST /api/projects/:projectId/integrations/ownvero-crm/sync-outbound',
  'POST /api/projects/:projectId/integrations/ownvero-leads/handoff',
  'POST /api/projects/:projectId/integrations/workforce-os/delegate',
  'POST /api/projects/:projectId/ecommerce/sync-catalogue',
  'POST /api/projects/:projectId/content/:docId/schedule-approved-dispatch',
  'POST /api/projects/:projectId/audits/lighthouse',
  'POST /api/projects/:projectId/automation/tasks',
  'POST /api/approvals/:approvalId/publish',
  'POST /api/approvals/:approvalId/rollback-external',
  'POST /api/projects/:projectId/intelligence/run-loop',
]);

export function registerGovernanceRoutes(app: FastifyInstance, db: OwnveroRankDb) {
  app.addHook('preHandler', async (req) => {
    if (!req.tenantCtx) return;
    const routeKey = `${req.method} ${req.routeOptions.url ?? ''}`;
    if (SUSPENDED_BLOCKED_ROUTES.has(routeKey)) {
      await assertTenantNotSuspended(db, req.tenantCtx.tenantId);
    }
  });

  app.get('/api/admin/governance', async (req) => {
    requirePermission(req, 'workspace:read');
    return await getTenantGovernance(db, req.tenantCtx.tenantId);
  });

  app.patch('/api/admin/governance', async (req) => {
    requirePermission(req, 'tenant:admin');
    const body = (req.body ?? {}) as { requireDualApproval?: boolean };
    if (typeof body.requireDualApproval !== 'boolean') {
      throw httpError(400, 'requireDualApproval boolean is required.');
    }
    const { tenantId, userId } = req.tenantCtx;
    await db
      .update(tenants)
      .set({ requireDualApproval: body.requireDualApproval })
      .where(eq(tenants.id, tenantId));
    await db.insert(auditLogs).values({
      id: `aud_${crypto.randomUUID()}`,
      tenantId,
      actorId: userId,
      action: 'governance.dual_approval_updated',
      resourceType: 'tenant',
      resourceId: tenantId,
      metadata: { requireDualApproval: body.requireDualApproval },
    });
    return await getTenantGovernance(db, tenantId);
  });

  /**
   * Global Emergency Suspension kill-switch:
   * Immediately halts all paid execution, external publication, crawls and workforce runs,
   * disables all active workspace schedules, and optionally cancels queued jobs.
   */
  app.post('/api/admin/emergency-suspend', async (req) => {
    requirePermission(req, 'members:manage');
    const body = (req.body ?? {}) as { reason?: string; cancelQueuedJobs?: boolean };
    const reason = (body.reason ?? '').trim();
    if (reason.length < 4 || reason.length > 500) {
      throw httpError(400, 'Provide a suspension reason between 4 and 500 characters.');
    }
    const { tenantId, userId } = req.tenantCtx;
    const now = new Date();
    const summary = await db.transaction(async (tx) => {
      await tx
        .update(tenants)
        .set({
          emergencySuspendedAt: now,
          emergencySuspendReason: reason,
          emergencySuspendedBy: userId,
        })
        .where(eq(tenants.id, tenantId));

      const pausedSchedules = await tx
        .update(schedules)
        .set({ enabled: false })
        .where(and(eq(schedules.tenantId, tenantId), eq(schedules.enabled, true)))
        .returning();

      let cancelledJobs = 0;
      if (body.cancelQueuedJobs !== false) {
        const cancelled = await tx
          .update(jobs)
          .set({
            status: 'cancelled',
            errorMessage: `Cancelled by emergency suspension: ${reason}`,
            finishedAt: now,
            updatedAt: now,
          })
          .where(and(eq(jobs.tenantId, tenantId), eq(jobs.status, 'queued')))
          .returning();
        cancelledJobs = cancelled.length;
      }

      await tx.insert(auditLogs).values({
        id: `aud_${crypto.randomUUID()}`,
        tenantId,
        actorId: userId,
        action: 'tenant.emergency_suspended',
        resourceType: 'tenant',
        resourceId: tenantId,
        metadata: { reason, pausedSchedules: pausedSchedules.length, cancelledJobs },
      });

      return { pausedSchedules: pausedSchedules.length, cancelledJobs };
    });

    return {
      ...(await getTenantGovernance(db, tenantId)),
      ...summary,
      notice: 'All schedules paused and external dispatches blocked. Running worker requests cannot be recalled remotely; verify external state before resuming.',
    };
  });

  app.post('/api/admin/emergency-resume', async (req) => {
    requirePermission(req, 'tenant:admin');
    const body = (req.body ?? {}) as { note?: string };
    const note = (body.note ?? '').trim();
    if (note.length < 4 || note.length > 500) {
      throw httpError(400, 'Provide a resume confirmation note between 4 and 500 characters.');
    }
    const { tenantId, userId } = req.tenantCtx;
    await db.transaction(async (tx) => {
      await tx
        .update(tenants)
        .set({
          emergencySuspendedAt: null,
          emergencySuspendReason: null,
          emergencySuspendedBy: null,
        })
        .where(eq(tenants.id, tenantId));
      await tx.insert(auditLogs).values({
        id: `aud_${crypto.randomUUID()}`,
        tenantId,
        actorId: userId,
        action: 'tenant.emergency_resumed',
        resourceType: 'tenant',
        resourceId: tenantId,
        metadata: { note },
      });
    });
    return {
      ...(await getTenantGovernance(db, tenantId)),
      notice: 'Operations resumed. Previously paused schedules remain disabled until individually re-enabled.',
    };
  });

  // Project-scoped staff & named client access grants
  app.get('/api/auth/project-memberships', async (req) => {
    requirePermission(req, 'workspace:read');
    const canManage = hasPermission(req.tenantCtx.role, 'members:manage');
    const queryUserId = (req.query as { userId?: string }).userId;
    const filterUserId = canManage ? queryUserId : req.tenantCtx.userId;
    const grants = await listProjectMemberships(db, req.tenantCtx.tenantId, filterUserId);
    return { projectMemberships: grants };
  });

  app.post('/api/auth/project-memberships', async (req, reply) => {
    requirePermission(req, 'members:manage');
    const body = (req.body ?? {}) as {
      userId?: string;
      projectId?: string;
      role?: string;
      enforceProjectScope?: boolean;
    };
    if (!body.userId || !body.projectId) {
      throw httpError(400, 'userId and projectId are required.');
    }
    if (!isRole(body.role)) {
      throw httpError(400, 'Valid role is required (owner, admin, editor, analyst, viewer, client).');
    }
    if (!canGrantRole(req.tenantCtx.role, body.role)) {
      throw httpError(403, `Your role cannot grant ${body.role}.`);
    }
    const currentRole = await getMembershipRole(db, req.tenantCtx.tenantId, body.userId);
    if (!currentRole) throw httpError(404, 'Member not found in this workspace.');
    if (!canManageMember(req.tenantCtx.role, currentRole)) {
      throw httpError(403, 'You cannot modify project scope for a member at or above your own role.');
    }

    await upsertProjectMembership(db, {
      tenantId: req.tenantCtx.tenantId,
      projectId: body.projectId,
      userId: body.userId,
      role: body.role,
      grantedBy: req.tenantCtx.userId,
    });

    if (body.enforceProjectScope !== false || body.role === 'client') {
      await upsertMembership(db, req.tenantCtx.tenantId, body.userId, currentRole, { projectScoped: true });
    }

    await db.insert(auditLogs).values({
      id: `aud_${crypto.randomUUID()}`,
      tenantId: req.tenantCtx.tenantId,
      actorId: req.tenantCtx.userId,
      action: 'member.project_access_granted',
      resourceType: 'project_membership',
      resourceId: `${body.projectId}:${body.userId}`,
      metadata: { projectId: body.projectId, userId: body.userId, role: body.role },
    });

    return reply.code(201).send({
      granted: true,
      projectId: body.projectId,
      userId: body.userId,
      role: body.role,
    });
  });

  app.delete('/api/auth/project-memberships/:projectId/:userId', async (req) => {
    requirePermission(req, 'members:manage');
    const { projectId, userId } = req.params as { projectId: string; userId: string };
    const currentRole = await getMembershipRole(db, req.tenantCtx.tenantId, userId);
    if (!currentRole) throw httpError(404, 'Member not found in this workspace.');
    if (!canManageMember(req.tenantCtx.role, currentRole)) {
      throw httpError(403, 'You cannot revoke project scope for a member at or above your own role.');
    }
    await removeProjectMembership(db, req.tenantCtx.tenantId, projectId, userId);
    await db.insert(auditLogs).values({
      id: `aud_${crypto.randomUUID()}`,
      tenantId: req.tenantCtx.tenantId,
      actorId: req.tenantCtx.userId,
      action: 'member.project_access_revoked',
      resourceType: 'project_membership',
      resourceId: `${projectId}:${userId}`,
      metadata: { projectId, userId },
    });
    return { revoked: true, projectId, userId };
  });

  app.patch('/api/members/:userId/scope', async (req) => {
    requirePermission(req, 'members:manage');
    const { userId } = req.params as { userId: string };
    const body = (req.body ?? {}) as { projectScoped?: boolean };
    if (typeof body.projectScoped !== 'boolean') throw httpError(400, 'projectScoped boolean is required.');
    const currentRole = await getMembershipRole(db, req.tenantCtx.tenantId, userId);
    if (!currentRole) throw httpError(404, 'Member not found.');
    if (!canManageMember(req.tenantCtx.role, currentRole)) {
      throw httpError(403, 'You cannot change scope for a member at or above your own role.');
    }
    if (currentRole === 'client' && !body.projectScoped) {
      throw httpError(400, 'Client accounts must always remain project-scoped.');
    }
    await db
      .update(memberships)
      .set({ projectScoped: body.projectScoped })
      .where(and(eq(memberships.tenantId, req.tenantCtx.tenantId), eq(memberships.userId, userId)));
    return { userId, projectScoped: body.projectScoped };
  });
}
