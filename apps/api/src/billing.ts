import type { FastifyInstance } from 'fastify';
import { and, eq, jobs, sql, type OwnveroRankDb } from '@ownvero-rank/db';
import { DurableJobQueue } from '@ownvero-rank/jobs';
import { requirePermission } from './auth.js';

export function registerBillingReviews(app: FastifyInstance, db: OwnveroRankDb) {
  const route = '/api/projects/:projectId/billing/reviews';
  const queue = new DurableJobQueue(db);
  app.get(route, async (req, reply) => {
    requirePermission(req, 'tenant:admin');
    if (req.authKind !== 'session') return reply.code(403).send({ error: 'Sign in to review charges.' });
    const { projectId } = req.params as { projectId: string };
    // List unresolved holds independently of the latest 20 jobs in Overview.
    const reviews = await db.select({
      id: jobs.id, type: jobs.type, startedAt: jobs.startedAt, reservedCents: jobs.reservedCents,
    }).from(jobs).where(and(
      eq(jobs.tenantId, req.tenantCtx.tenantId), eq(jobs.projectId, projectId),
      eq(jobs.status, 'failed'), sql`${jobs.result} @> '{"billingPending":true}'::jsonb`,
    )).orderBy(jobs.startedAt).limit(100);
    return reply.header('Cache-Control', 'private, no-store').send({ reviews });
  });
  app.post(route + '/:jobId', async (req, reply) => {
    requirePermission(req, 'tenant:admin');
    if (req.authKind !== 'session') return reply.code(403).send({ error: 'Sign in to review charges.' });
    const { tenantId, userId } = req.tenantCtx;
    const { projectId, jobId } = req.params as { projectId: string; jobId: string };
    const { actualCostCents, reference } = (req.body ?? {}) as Record<string, unknown>;
    if (typeof actualCostCents !== 'number' || !Number.isFinite(actualCostCents) || actualCostCents < 0
      || actualCostCents > Number.MAX_SAFE_INTEGER / 1e6
      || typeof reference !== 'string' || !/^[a-zA-Z0-9._:-]{3,120}$/.test(reference)) {
      return reply.code(400).send({ error: 'Enter the confirmed charge in USD cents and an invoice reference.' });
    }
    const prior = await queue.get(tenantId, jobId);
    if (prior?.projectId !== projectId) return reply.code(404).send({ error: 'Job not found.' });
    const job = await queue.reconcileCharge(tenantId, jobId, actualCostCents, { actor: userId, reference });
    if (!job) return reply.code(409).send({ error: 'This job has no outstanding charge to review.' });
    return { job: { id: job.id, status: job.status, actualCostCents: job.actualCostCents, reservedCents: job.reservedCents } };
  });
}
