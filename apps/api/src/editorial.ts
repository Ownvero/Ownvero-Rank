import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { hasPermission, ROLES } from '@ownvero-rank/contracts';
import { PlanUpdate, type EditorialPlan } from '@ownvero-rank/contracts/editorial';
import {
  and, asc, auditLogs, contentDocuments, eq, inArray, isNull, memberships, projects, users, type OwnveroRankDb,
} from '@ownvero-rank/db';
import { httpError, requirePermission } from './auth.js';

const eligible = (tenantId: string) => and(
  eq(memberships.tenantId, tenantId), isNull(users.disabledAt),
  inArray(memberships.role, ROLES.filter(role => hasPermission(role, 'content:write'))),
);

export function registerEditorialRoutes(app: FastifyInstance, db: OwnveroRankDb) {
  app.get('/api/projects/:projectId/content/editors', async req => {
    requirePermission(req, 'workspace:read');
    const { tenantId, role } = req.tenantCtx;
    const { projectId } = req.params as { projectId: string };
    const [project] = await db.select({ id: projects.id }).from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.tenantId, tenantId)));
    if (!project) throw httpError(404, 'Project not found');
    const canWrite = hasPermission(role, 'content:write');
    const editors = canWrite ? await db.select({ userId: users.id, name: users.name })
      .from(memberships).innerJoin(users, eq(memberships.userId, users.id))
      .where(eligible(tenantId)).orderBy(asc(users.name), asc(users.id)) : [];
    return { canWrite, editors };
  });

  // Planning is independent of content approval. Autosave locks the same row and carries the plan forward.
  app.patch('/api/projects/:projectId/content/:documentId/plan', async req => {
    requirePermission(req, 'content:write');
    const { tenantId, userId } = req.tenantCtx;
    const { projectId, documentId } = req.params as { projectId: string; documentId: string };
    const parsed = PlanUpdate.safeParse(req.body);
    if (!parsed.success) throw httpError(400, 'Use valid dates and keep the deadline on or before the planned publication date.');
    const { expectedVersion, expectedPlanVersion, ...fields } = parsed.data;
    const scope = and(eq(contentDocuments.tenantId, tenantId), eq(contentDocuments.projectId, projectId),
      eq(contentDocuments.id, documentId));
    return db.transaction(async tx => {
      const [doc] = await tx.select({ brief: contentDocuments.briefJson, version: contentDocuments.version })
        .from(contentDocuments).where(scope).for('update');
      if (!doc) throw httpError(404, 'Document not found');
      const prior = doc.brief?.editorialPlan as EditorialPlan | undefined;
      if (doc.version !== expectedVersion || (prior?.version ?? 0) !== expectedPlanVersion) {
        throw httpError(409, 'The draft or plan changed. Reload before saving.');
      }
      if (fields.assigneeId !== null) {
        const [member] = await tx.select({ id: users.id }).from(memberships)
          .innerJoin(users, eq(memberships.userId, users.id))
          .where(and(eligible(tenantId), eq(users.id, fields.assigneeId))).for('share');
        if (!member) throw httpError(400, 'Choose an active editor in this workspace.');
      }
      const plan: EditorialPlan = {
        ...fields, version: expectedPlanVersion + 1, contentVersion: doc.version,
        updatedAt: new Date().toISOString(), updatedBy: userId,
      };
      await tx.update(contentDocuments).set({ briefJson: { ...doc.brief, editorialPlan: plan } }).where(scope);
      await tx.insert(auditLogs).values({
        id: randomUUID(), tenantId, actorId: userId, action: 'content.plan_changed',
        resourceType: 'content_document', resourceId: documentId, metadata: { projectId, ...plan },
      });
      return { plan };
    });
  });
}
