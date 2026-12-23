import crypto from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, auditLogs, eq, hashToken, projects, sql, tenants, verifyLogin, type OwnveroRankDb } from '@ownvero-rank/db';
import { httpError, requirePermission, sessionHash } from './auth.js';

type ResourceType = 'tenant' | 'project';

function checkPermission(req: FastifyRequest, type: ResourceType) {
  requirePermission(req, type === 'tenant' ? 'tenant:admin' : 'projects:manage');
  if (req.authKind !== 'session' || !req.authUser) throw httpError(403, 'Sign in to approve or execute a deletion.');
}

export function registerDeletion(app: FastifyInstance, db: OwnveroRankDb) {
  app.post('/api/admin/deletion-approvals', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { resourceType, resourceId, password } = (req.body ?? {}) as {
      resourceType?: string; resourceId?: string; password?: string;
    };
    if ((resourceType !== 'tenant' && resourceType !== 'project') || typeof resourceId !== 'string' || !resourceId) {
      throw httpError(400, 'Specify a tenant or project and its exact ID.');
    }
    checkPermission(req, resourceType);
    const { tenantId, userId } = req.tenantCtx;
    if (typeof password !== 'string' || !password || password.length > 1024) throw httpError(400, 'Re-enter your password.');
    await verifyLogin(db, req.authUser!.email, password);
    const projectId = resourceType === 'project' ? resourceId : null;
    if (resourceType === 'tenant' && resourceId !== tenantId) throw httpError(404, 'Workspace not found');
    const approvalToken = crypto.randomBytes(32).toString('base64url');
    const expiresAt = await db.transaction(async tx => {
      if (projectId !== null) {
        const [project] = await tx.select({ id: projects.id }).from(projects)
          .where(and(eq(projects.tenantId, tenantId), eq(projects.id, projectId))).for('share');
        if (!project) throw httpError(404, 'Project not found');
      }
      await tx.execute(sql`DELETE FROM deletion_approvals WHERE expires_at <= now()`);
      const result = await tx.execute(sql`
        INSERT INTO deletion_approvals(token_hash, session_hash, membership_id, tenant_id, project_id, expires_at)
        SELECT ${hashToken(approvalToken)}, ${sessionHash(req)}, id, tenant_id, ${projectId}, now() + interval '5 minutes'
        FROM memberships WHERE tenant_id = ${tenantId} AND user_id = ${userId} AND role = ${req.tenantCtx.role}
        RETURNING expires_at`);
      if (!result.rows.length) throw httpError(403, 'Your membership has changed.');
      await tx.insert(auditLogs).values({
        id: 'aud_' + crypto.randomUUID(), tenantId, actorId: userId, action: 'deletion.approved',
        resourceType, resourceId, metadata: { expiresAt: result.rows[0]!.expires_at },
      });
      return result.rows[0]!.expires_at;
    });
    return reply.header('cache-control', 'private, no-store').code(201).send({ approvalToken, expiresAt, resourceType, resourceId });
  });

  app.post('/api/admin/deletion-approvals/cosign', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req) => {
    const { approvalToken, password } = (req.body ?? {}) as { approvalToken?: string; password?: string };
    if (req.authKind !== 'session' || !req.authUser) throw httpError(403, 'Sign in to cosign a deletion approval.');
    if (typeof approvalToken !== 'string' || approvalToken.length !== 43) throw httpError(400, 'Valid approvalToken is required.');
    if (typeof password !== 'string' || !password || password.length > 1024) throw httpError(400, 'Re-enter your password.');
    await verifyLogin(db, req.authUser.email, password);
    const { tenantId, userId } = req.tenantCtx;
    const updated = await db.transaction(async (tx) => {
      const lookup = await tx.execute(sql`
        SELECT d.token_hash, d.project_id, m.user_id AS requester_id
        FROM deletion_approvals d
        JOIN memberships m ON m.id = d.membership_id
        WHERE d.token_hash = ${hashToken(approvalToken)}
          AND d.tenant_id = ${tenantId}
          AND d.expires_at > clock_timestamp()
        FOR UPDATE
      `);
      const row = lookup.rows[0] as { project_id: string | null; requester_id: string } | undefined;
      if (!row) throw httpError(404, 'Deletion approval not found or expired.');
      checkPermission(req, row.project_id ? 'project' : 'tenant');
      if (row.requester_id === userId) {
        throw httpError(409, 'SEPARATION_OF_DUTIES: A second distinct authorised operator must cosign this deletion.');
      }
      await tx.execute(sql`
        UPDATE deletion_approvals
        SET second_approver_id = ${userId}, second_approved_at = clock_timestamp()
        WHERE token_hash = ${hashToken(approvalToken)}
      `);
      await tx.insert(auditLogs).values({
        id: 'aud_' + crypto.randomUUID(),
        tenantId,
        actorId: userId,
        action: 'deletion.cosigned',
        resourceType: row.project_id ? 'project' : 'tenant',
        resourceId: row.project_id ?? tenantId,
        metadata: { requesterId: row.requester_id },
      });
      return { cosigned: true, resourceType: row.project_id ? 'project' : 'tenant', resourceId: row.project_id ?? tenantId };
    });
    return updated;
  });

  async function erase(req: FastifyRequest, type: ResourceType, projectId: string | null) {
    checkPermission(req, type);
    const { approvalToken, confirmTenantId } = (req.body ?? {}) as { approvalToken?: string; confirmTenantId?: string };
    const { tenantId, userId } = req.tenantCtx;
    if (type === 'tenant' && tenantId !== confirmTenantId) throw httpError(400, 'Explicit confirmation of confirmTenantId is required.');
    const denied = () => httpError(403, 'Obtain a fresh deletion approval for this resource.');
    if (typeof approvalToken !== 'string' || approvalToken.length !== 43) throw denied();
    return db.transaction(async tx => {
      const [tenantPolicy] = await tx.select({ requireDualApproval: tenants.requireDualApproval })
        .from(tenants).where(eq(tenants.id, tenantId));
      if (tenantPolicy?.requireDualApproval) {
        const cosignCheck = await tx.execute(sql`
          SELECT second_approver_id
          FROM deletion_approvals
          WHERE token_hash = ${hashToken(approvalToken)}
            AND tenant_id = ${tenantId}
            AND expires_at > clock_timestamp()
          FOR UPDATE
        `);
        const second = cosignCheck.rows[0]?.second_approver_id as string | null | undefined;
        if (cosignCheck.rows.length > 0 && (!second || second === userId)) {
          throw httpError(409, 'DUAL_APPROVAL_REQUIRED: A second authorised operator must cosign this deletion approval before execution.');
        }
      }

      // Consume once in the erasure transaction. A concurrent attempt sees no row.
      const claim = await tx.execute(sql`
        DELETE FROM deletion_approvals d USING memberships m, sessions s
        WHERE d.token_hash = ${hashToken(approvalToken)}
          AND d.session_hash = ${sessionHash(req)} AND s.token_hash = d.session_hash
          AND s.user_id = ${userId} AND s.expires_at > clock_timestamp()
          AND d.membership_id = m.id AND m.tenant_id = d.tenant_id AND m.user_id = s.user_id
          AND m.role = ${req.tenantCtx.role} AND d.tenant_id = ${tenantId}
          AND d.project_id IS NOT DISTINCT FROM ${projectId}::text AND d.expires_at > clock_timestamp()
        RETURNING d.tenant_id`);
      if (!claim.rows.length) throw denied();

      // Lock the publication and job rows before checking for unsettled external effects.
      const active = await tx.execute(sql`
        WITH a AS MATERIALIZED (SELECT status FROM approvals WHERE tenant_id=${tenantId}
            AND (${projectId}::text IS NULL OR project_id=${projectId}) FOR UPDATE),
          j AS MATERIALIZED (SELECT status,
              CASE WHEN status = 'failed' THEN result @> '{"billingPending":true}'::jsonb END AS pending_charge
            FROM jobs WHERE tenant_id=${tenantId}
            AND (${projectId}::text IS NULL OR project_id=${projectId}) FOR UPDATE)
        SELECT 1 FROM a WHERE status IN ('publishing','rolling_back','verification_required')
        UNION ALL SELECT 1 FROM j WHERE status='running' OR pending_charge LIMIT 1`);
      if (active.rows.length) throw httpError(409, 'Finish running jobs and reconcile provider charges and external writes before deleting.');
      if (projectId !== null) {
        const [project] = await tx.delete(projects)
          .where(and(eq(projects.id, projectId), eq(projects.tenantId, tenantId))).returning();
        if (!project) throw httpError(404, 'Project not found');
        await tx.insert(auditLogs).values({
          id: 'aud_' + crypto.randomUUID(), tenantId, actorId: userId, action: 'project.deleted',
          resourceType: type, resourceId: projectId, metadata: { primaryDomain: project.primaryDomain },
        });
        return { deleted: true, projectId };
      }
      await tx.delete(tenants).where(eq(tenants.id, tenantId));
      return { erased: true, tenantId };
    });
  }

  app.delete('/api/projects/:projectId', req => erase(req, 'project', (req.params as { projectId: string }).projectId));
  app.delete('/api/admin/tenant', req => erase(req, 'tenant', null));
}
