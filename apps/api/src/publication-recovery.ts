import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { and, approvals, auditLogs, contentDocuments, eq, type OwnveroRankDb } from '@ownvero-rank/db';
import { httpError, requirePermission } from './auth.js';

/** Retire an uncertain operation only after the owner independently confirms
 * that the destination is back in its original state. Never issue another write. */
export function registerPublicationRecovery(app: FastifyInstance, db: OwnveroRankDb) {
  app.post('/api/approvals/:approvalId/reconcile', async request => {
    requirePermission(request, 'tenant:admin');
    if (request.authKind !== 'session') throw httpError(403, 'An owner session is required.');
    const { tenantId, userId } = request.tenantCtx;
    const { approvalId } = request.params as { approvalId: string };
    const body = request.body as { originalStateVerified?: boolean; expectedVersion?: number; evidence?: string };
    if (body?.originalStateVerified !== true || !Number.isSafeInteger(body.expectedVersion) ||
        typeof body.evidence !== 'string' || body.evidence.trim().length < 12 || body.evidence.length > 1024) {
      throw httpError(400, 'Confirm the pre-publication state, give the revision and record a non-sensitive verification reference.');
    }
    const evidence = body.evidence.trim();
    const approvalScope = and(eq(approvals.id, approvalId), eq(approvals.tenantId, tenantId));
    return db.transaction(async tx => {
      const [approval] = await tx.select().from(approvals).where(approvalScope).for('update');
      if (!approval) throw httpError(404, 'Approval not found');
      if (approval.entityType !== 'content_publish' || !approval.connectorId || !approval.contentVersion ||
          approval.contentVersion !== body.expectedVersion ||
          !['verification_required', 'publishing', 'rolling_back'].includes(approval.status)) {
        throw httpError(409, 'This approval does not have an unresolved external operation on that revision.');
      }
      const scope = and(eq(contentDocuments.id, approval.entityId), eq(contentDocuments.projectId, approval.projectId),
        eq(contentDocuments.tenantId, tenantId), eq(contentDocuments.version, approval.contentVersion));
      const [doc] = await tx.select().from(contentDocuments).where(scope).for('update');
      if (!doc || doc.status !== approval.status || doc.bodyMarkdown !== approval.afterSnapshot?.bodyMarkdown) {
        throw httpError(409, 'Document state changed. Refresh before reconciling.');
      }
      // A GitHub dispatch has up to five 25-second requests. Allow a much
      // longer grace period before the owner can retire a stranded claim.
      if (approval.status !== 'verification_required' && Date.now() - doc.updatedAt.getTime() < 15 * 60_000) {
        throw httpError(409, 'Dispatch may still be running. Wait at least 15 minutes and inspect the destination.');
      }
      await tx.update(approvals).set({ status: 'reconciled' }).where(approvalScope);
      await tx.update(contentDocuments).set({
        status: 'draft', version: doc.version + 1, updatedAt: new Date(), publishedAt: null,
      }).where(scope);
      await tx.insert(auditLogs).values({
        id: 'aud_' + crypto.randomUUID(), tenantId, actorId: userId, action: 'content.reconciled',
        resourceType: 'approval', resourceId: approvalId, metadata: {
          evidence, projectId: approval.projectId, previousStatus: approval.status, version: doc.version,
          source: 'owner_attestation', originalStateVerified: true,
        },
      });
      return { status: 'reconciled', version: doc.version + 1, externalWrite: false };
    });
  });
}
