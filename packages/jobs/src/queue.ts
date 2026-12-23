import crypto from 'node:crypto';
import { and, auditLogs, desc, eq, jobs, schedules, sql, type OwnveroRankDb } from '@ownvero-rank/db';

export type JobRow = typeof jobs.$inferSelect;
export type ScheduleRow = typeof schedules.$inferSelect;

export interface EnqueueJobInput {
  tenantId: string;
  projectId: string;
  type: string;
  idempotencyKey: string;
  payload: Record<string, unknown>;
  /** Budget reserved atomically at enqueue and settled to actual cost on completion. */
  estimatedCostCents?: number;
  maxAttempts?: number;
  runAfter?: Date;
  scheduleId?: string;
}

export interface EnqueueJobResult {
  job: JobRow;
  /** True when an identical job already exists. Callers MUST NOT execute the work again. */
  deduplicated: boolean;
}

export class BudgetExceededError extends Error {
  readonly code = 'BUDGET_EXCEEDED';
}

type Executor = Pick<OwnveroRankDb, 'execute'>;

function rowsOf<T>(result: unknown): T[] {
  return ((result as { rows?: T[] }).rows ?? []) as T[];
}

const reviewMessage = 'BILLING_REVIEW: Check provider charges before releasing this reservation.';

function validateCost(cents: number) {
  if (!Number.isFinite(cents) || cents < 0 || cents > Number.MAX_SAFE_INTEGER / 1e6) {
    throw new RangeError('Invalid provider cost.');
  }
  return cents;
}

/** Releases reserved budget, never going below zero. */
async function releaseReservation(ex: Executor, projectId: string, cents: number) {
  if (cents <= 0) return;
  await ex.execute(sql`
    UPDATE projects SET monthly_reserved_cents = GREATEST(0, monthly_reserved_cents - ${cents})
    WHERE id = ${projectId}`);
}

/**
 * Durable Postgres-backed job queue.
 *
 * Guarantees (verified against PostgreSQL 16 and PGlite):
 * - Idempotent enqueue: one job per (tenant, idempotencyKey), race-safe via the unique index.
 * - Atomic budget reservations. Invoice corrections may raise spend above the limit.
 * - Exclusive claims via `FOR UPDATE SKIP LOCKED`; expired leases are recovered, and jobs that
 *   exhaust their attempts fail. Uncertain provider charges retain the reservation.
 * - Settle-once: completion/failure/cancellation apply exactly once, and only the current
 *   lease owner may settle a running job.
 */
export class DurableJobQueue {
  constructor(private readonly db: OwnveroRankDb) {}

  async enqueue(input: EnqueueJobInput): Promise<EnqueueJobResult> {
    const est = validateCost(input.estimatedCostCents ?? 0);
    return this.db.transaction(async (tx) => {
      const id = `job_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const inserted = await tx
        .insert(jobs)
        .values({
          id,
          tenantId: input.tenantId,
          projectId: input.projectId,
          type: input.type,
          idempotencyKey: input.idempotencyKey,
          status: 'queued',
          payload: input.payload,
          estimatedCostCents: est,
          reservedCents: est,
          maxAttempts: input.maxAttempts ?? 3,
          runAfter: input.runAfter ?? new Date(),
          scheduleId: input.scheduleId ?? null,
        })
        .onConflictDoNothing({ target: [jobs.tenantId, jobs.idempotencyKey] })
        .returning();

      if (!inserted[0]) {
        const [existing] = await tx
          .select()
          .from(jobs)
          .where(and(eq(jobs.tenantId, input.tenantId), eq(jobs.idempotencyKey, input.idempotencyKey)));
        return { job: existing!, deduplicated: true };
      }

      if (est > 0) {
        const reserved = rowsOf<{ id: string }>(
          await tx.execute(sql`
            UPDATE projects SET monthly_reserved_cents = monthly_reserved_cents + ${est}
            WHERE id = ${input.projectId} AND tenant_id = ${input.tenantId}
              AND monthly_spend_cents + monthly_reserved_cents + ${est} <= monthly_budget_cents
            RETURNING id`),
        );
        if (!reserved[0]) {
          throw new BudgetExceededError(
            `BUDGET_EXCEEDED: reserving ${est}c would exceed the project's monthly budget`,
          );
        }
      }
      return { job: inserted[0], deduplicated: false };
    });
  }

  /** Claims the next runnable job (or a crashed one whose lease expired). */
  async claimNext(workerId: string, leaseMs = 60_000, types?: readonly string[]): Promise<JobRow | null> {
    await this.failExhaustedLeases();
    const typeFilter = types?.length ? sql`AND type IN (${sql.join(types.map((t) => sql`${t}`), sql`, `)})` : sql``;
    const claimed = rowsOf<{ id: string }>(
      await this.db.execute(sql`
        UPDATE jobs SET status = 'running', attempts = attempts + 1, lease_owner = ${workerId},
          lease_expires_at = NOW() + (${leaseMs} * INTERVAL '1 millisecond'),
          started_at = COALESCE(started_at, NOW()), updated_at = NOW()
        WHERE id = (
          SELECT id FROM jobs
          WHERE ((status = 'queued' AND run_after <= NOW())
             OR (status = 'running' AND lease_expires_at <= NOW() AND attempts < max_attempts))
          ${typeFilter}
          ORDER BY run_after ASC, created_at ASC
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        )
        RETURNING id`),
    );
    if (!claimed[0]) return null;
    const [job] = await this.db.select().from(jobs).where(eq(jobs.id, claimed[0].id));
    return job ?? null;
  }

  /** Claims one specific queued job (inline execution). Returns null if another worker owns it. */
  async claimById(jobId: string, workerId: string, leaseMs = 120_000): Promise<JobRow | null> {
    const rows = rowsOf<{ id: string }>(
      await this.db.execute(sql`
        UPDATE jobs SET status = 'running', attempts = attempts + 1, lease_owner = ${workerId},
          lease_expires_at = NOW() + (${leaseMs} * INTERVAL '1 millisecond'),
          started_at = COALESCE(started_at, NOW()), updated_at = NOW()
        WHERE id = ${jobId} AND status = 'queued'
        RETURNING id`),
    );
    if (!rows[0]) return null;
    const [job] = await this.db.select().from(jobs).where(eq(jobs.id, jobId));
    return job ?? null;
  }

  /** Extends the lease. Returns false if the job was cancelled or reclaimed: the worker must stop. */
  async heartbeat(jobId: string, workerId: string, leaseMs = 60_000): Promise<boolean> {
    const rows = rowsOf<{ id: string }>(
      await this.db.execute(sql`
        UPDATE jobs SET lease_expires_at = NOW() + (${leaseMs} * INTERVAL '1 millisecond'), updated_at = NOW()
        WHERE id = ${jobId} AND status = 'running' AND lease_owner = ${workerId}
        RETURNING id`),
    );
    return rows.length > 0;
  }

  /** Fence both progress writes and final persistence by the original claim.
   * An expired worker cannot revive its lease or overwrite a newer attempt. */
  async checkpoint(claim: JobRow, result?: Record<string, unknown>): Promise<boolean> {
    if (!claim.leaseOwner) return false;
    const progress = result ? sql`result = ${JSON.stringify(result)}::jsonb,` : sql``;
    const saved = rowsOf<{ id: string }>(await this.db.execute(sql`
      UPDATE jobs SET ${progress} lease_expires_at = NOW() + INTERVAL '60 seconds', updated_at = NOW()
      WHERE id = ${claim.id} AND tenant_id = ${claim.tenantId} AND project_id = ${claim.projectId}
        AND status = 'running' AND lease_owner = ${claim.leaseOwner}
        AND attempts = ${claim.attempts} AND lease_expires_at > NOW()
      RETURNING id`));
    return saved.length === 1;
  }

  /** Commit a dispatch marker before provider I/O. A crash from here must
   * preserve the hold for review, even if no response reaches the worker. */
  async beginCharge(claim: JobRow): Promise<boolean> {
    if (!claim.leaseOwner || !(claim.reservedCents > 0)) return false;
    const rows = rowsOf(await this.db.execute(sql`
      UPDATE jobs SET max_attempts = attempts, result = '{"billingPending":true}'::jsonb, updated_at = NOW()
      WHERE id = ${claim.id} AND tenant_id = ${claim.tenantId} AND project_id = ${claim.projectId}
        AND status = 'running' AND lease_owner = ${claim.leaseOwner} AND lease_expires_at > NOW()
        AND attempts = ${claim.attempts} AND reserved_cents = ${claim.reservedCents} AND result IS NULL
      RETURNING id`));
    return rows.length === 1;
  }

  /** Record an owner-verified invoice once. The underlying job stays failed.
   * Never clamp supplier charges to the reservation, even for overages. */
  async reconcileCharge(tenantId: string, jobId: string, actualCostCents: number, proof: {
    actor: string; reference: string;
  }): Promise<JobRow | null> {
    validateCost(actualCostCents);
    if (!proof.actor || !/^[a-zA-Z0-9._:-]{3,120}$/.test(proof.reference)) throw new Error('Invalid billing evidence.');
    return this.db.transaction(async tx => {
      const [prior] = await tx.select().from(jobs).where(and(eq(jobs.id, jobId), eq(jobs.tenantId, tenantId))).for('update');
      if (!prior || prior.status !== 'failed' || !prior.result?.billingPending || !(prior.reservedCents > 0)) return null;
      const [job] = await tx.update(jobs).set({
        reservedCents: 0, actualCostCents, result: { billingReconciled: true },
        errorMessage: 'Provider operation failed. Billing reconciled.', updatedAt: new Date(),
      }).where(eq(jobs.id, jobId)).returning();
      await tx.execute(sql`
        UPDATE projects SET monthly_spend_cents = monthly_spend_cents + ${actualCostCents},
          monthly_reserved_cents = GREATEST(0, monthly_reserved_cents - ${prior.reservedCents})
        WHERE id = ${prior.projectId} AND tenant_id = ${tenantId}`);
      await tx.insert(auditLogs).values({
        id: 'aud_' + crypto.randomUUID().slice(0, 12), tenantId, actorId: proof.actor, action: 'billing.reconciled',
        resourceType: 'job', resourceId: jobId,
        metadata: { reference: proof.reference, actualCostCents, reservedCents: prior.reservedCents, projectId: prior.projectId },
      });
      return job ?? null;
    });
  }

  /**
   * Settles a job as completed: charges actual cost, releases the reservation. Applies once.
   * When `workerId` is given, only the current lease owner may complete a running job.
   */
  async complete(
    jobId: string,
    result: Record<string, unknown>,
    actualCostCents = 0,
    workerId?: string,
  ): Promise<JobRow | null> {
    return this.db.transaction(async (tx) => {
      const locked = rowsOf<{ id: string }>(await tx.execute(sql`SELECT id FROM jobs WHERE id = ${jobId} FOR UPDATE`));
      if (!locked[0]) return null;
      const [current] = await tx.select().from(jobs).where(eq(jobs.id, jobId));
      if (!current || !['queued', 'running'].includes(current.status)) return current ?? null;
      if (workerId && current.status === 'running' && current.leaseOwner !== workerId) return current;

      validateCost(actualCostCents);
      const [updated] = await tx
        .update(jobs)
        .set({
          status: 'completed',
          errorMessage: null,
          result,
          actualCostCents,
          reservedCents: 0,
          leaseOwner: null,
          leaseExpiresAt: null,
          finishedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(jobs.id, jobId))
        .returning();
      await tx.execute(sql`
        UPDATE projects SET
          monthly_spend_cents = monthly_spend_cents + ${actualCostCents},
          monthly_reserved_cents = GREATEST(0, monthly_reserved_cents - ${current.reservedCents})
        WHERE id = ${current.projectId} AND tenant_id = ${current.tenantId}`);
      return updated ?? null;
    });
  }

  /** Retry before dispatch only. Uncertain charges stay reserved pending review. */
  async fail(jobId: string, errorMessage: string, opts: { workerId?: string; retryable?: boolean; attempt?: number } = {}): Promise<JobRow | null> {
    return this.db.transaction(async (tx) => {
      const locked = rowsOf<{ id: string }>(await tx.execute(sql`SELECT id FROM jobs WHERE id = ${jobId} FOR UPDATE`));
      if (!locked[0]) return null;
      const [current] = await tx.select().from(jobs).where(eq(jobs.id, jobId));
      if (!current || !['queued', 'running'].includes(current.status)) return current ?? null;
      if (opts.workerId && current.leaseOwner !== opts.workerId) return current;
      if (opts.attempt !== undefined && current.attempts !== opts.attempt) return current;
      // If a crawl lost its lease before another worker took it, leave the
      // checkpoint eligible for claimNext instead of permanently failing it.
      if (current.type === 'site_crawl' && opts.workerId && current.leaseExpiresAt) {
        const active = rowsOf(await tx.execute(sql`SELECT id FROM jobs WHERE id = ${jobId} AND lease_expires_at > NOW()`));
        if (!active.length) return current;
      }

      const pending = current.result?.billingPending === true;
      const retry = !pending && (opts.retryable ?? true) && current.attempts < current.maxAttempts;
      const backoffMs = Math.min(15 * 60_000, 1000 * 2 ** current.attempts);
      const [updated] = await tx
        .update(jobs)
        .set({
          result: !retry && current.type === 'site_crawl' ? null : undefined,
          status: retry ? 'queued' : 'failed',
          errorMessage: pending ? reviewMessage : errorMessage.slice(0, 2000),
          leaseOwner: null,
          leaseExpiresAt: null,
          runAfter: retry ? new Date(Date.now() + backoffMs) : current.runAfter,
          reservedCents: retry || pending ? current.reservedCents : 0,
          finishedAt: retry ? null : new Date(),
          updatedAt: new Date(),
        })
        .where(eq(jobs.id, jobId))
        .returning();
      if (!retry && !pending) await releaseReservation(tx, current.projectId, current.reservedCents);
      return updated ?? null;
    });
  }

  /** Cancellation after provider dispatch cannot undo an external charge. */
  async cancel(tenantId: string, jobId: string): Promise<JobRow | null> {
    return this.db.transaction(async (tx) => {
      const locked = rowsOf<{ id: string }>(
        await tx.execute(sql`SELECT id FROM jobs WHERE id = ${jobId} AND tenant_id = ${tenantId} FOR UPDATE`),
      );
      if (!locked[0]) return null;
      const [current] = await tx.select().from(jobs).where(eq(jobs.id, jobId));
      if (!current || !['queued', 'running'].includes(current.status)) return current ?? null;
      if (current.result?.billingPending) {
        return new DurableJobQueue(tx).fail(jobId, reviewMessage, { retryable: false });
      }
      const [updated] = await tx
        .update(jobs)
        .set({ status: 'cancelled', result: current.type === 'site_crawl' ? null : undefined, leaseOwner: null, leaseExpiresAt: null, reservedCents: 0, finishedAt: new Date(), updatedAt: new Date() })
        .where(eq(jobs.id, jobId))
        .returning();
      await releaseReservation(tx, current.projectId, current.reservedCents);
      return updated ?? null;
    });
  }

  /** Fail exhausted leases atomically and release only undispatched reservations. */
  async failExhaustedLeases(): Promise<number> {
    return this.db.transaction(async (tx) => {
      const dead = rowsOf<{ id: string; project_id: string; reserved: number }>(
        await tx.execute(sql`
          WITH d AS (
            SELECT id, project_id, reserved_cents AS reserved,
              COALESCE(result @> '{"billingPending":true}'::jsonb, FALSE) AS pending FROM jobs
            WHERE status = 'running' AND lease_expires_at <= NOW() AND attempts >= max_attempts
            FOR UPDATE SKIP LOCKED
          )
          UPDATE jobs j SET status = 'failed', result = CASE WHEN j.type = 'site_crawl' THEN NULL ELSE j.result END, error_message = CASE WHEN d.pending THEN ${reviewMessage} ELSE 'LEASE_EXPIRED: worker stopped responding after final attempt' END,
            lease_owner = NULL, lease_expires_at = NULL, reserved_cents = CASE WHEN d.pending THEN d.reserved ELSE 0 END, finished_at = NOW(), updated_at = NOW()
          FROM d WHERE j.id = d.id
          RETURNING d.id, d.project_id, CASE WHEN d.pending THEN 0 ELSE d.reserved END AS reserved`),
      );
      for (const r of dead) await releaseReservation(tx, r.project_id, Number(r.reserved));
      return dead.length;
    });
  }

  async get(tenantId: string, jobId: string): Promise<JobRow | null> {
    const [row] = await this.db.select().from(jobs).where(and(eq(jobs.id, jobId), eq(jobs.tenantId, tenantId)));
    return row ?? null;
  }

  async listByProject(tenantId: string, projectId: string, limit = 100, type?: string): Promise<JobRow[]> {
    return this.db
      .select()
      .from(jobs)
      .where(and(eq(jobs.tenantId, tenantId), eq(jobs.projectId, projectId), type ? eq(jobs.type, type) : undefined))
      .orderBy(desc(jobs.createdAt))
      .limit(limit);
  }

  // ── Schedules ────────────────────────────────────────────────────────────

  async createSchedule(input: {
    tenantId: string;
    projectId: string;
    type: string;
    payload: Record<string, unknown>;
    intervalMinutes: number;
    estimatedCostCents?: number;
    createdBy: string;
    firstRunAt?: Date;
  }): Promise<ScheduleRow> {
    if (!Number.isInteger(input.intervalMinutes) || input.intervalMinutes < 15) {
      throw new Error('intervalMinutes must be an integer >= 15');
    }
    const [row] = await this.db
      .insert(schedules)
      .values({
        id: `sch_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        tenantId: input.tenantId,
        projectId: input.projectId,
        type: input.type,
        payload: input.payload,
        intervalMinutes: input.intervalMinutes,
        estimatedCostCents: validateCost(input.estimatedCostCents ?? 0),
        nextRunAt: input.firstRunAt ?? new Date(),
        createdBy: input.createdBy,
      })
      .returning();
    return row!;
  }

  async listSchedules(tenantId: string, projectId: string): Promise<ScheduleRow[]> {
    return this.db.select().from(schedules).where(and(eq(schedules.tenantId, tenantId), eq(schedules.projectId, projectId)));
  }

  async setScheduleEnabled(tenantId: string, scheduleId: string, enabled: boolean): Promise<ScheduleRow | null> {
    const [row] = await this.db
      .update(schedules)
      .set({ enabled })
      .where(and(eq(schedules.id, scheduleId), eq(schedules.tenantId, tenantId)))
      .returning();
    return row ?? null;
  }

  async deleteSchedule(tenantId: string, scheduleId: string): Promise<boolean> {
    const scope = and(eq(schedules.id, scheduleId), eq(schedules.tenantId, tenantId));
    const [existing] = await this.db.select({ id: schedules.id }).from(schedules).where(scope);
    if (!existing) return false;
    await this.db.delete(schedules).where(scope);
    return true;
  }

  /**
   * Enqueues one job per due schedule slot. The slot-derived idempotency key makes this safe to
   * run from several workers or cron ticks at once. Budget-blocked slots are skipped, not retried.
   */
  async enqueueDueSchedules(now = new Date(), limit = 50): Promise<{ enqueued: number; skippedBudget: number }> {
    const due = rowsOf<{ id: string }>(
      await this.db.execute(sql`
        SELECT id FROM schedules WHERE enabled = TRUE AND next_run_at <= ${now.toISOString()}::timestamptz
        ORDER BY next_run_at ASC LIMIT ${limit}`),
    );
    let enqueued = 0;
    let skippedBudget = 0;
    for (const { id } of due) {
      const [s] = await this.db.select().from(schedules).where(eq(schedules.id, id));
      if (!s) continue;
      const intervalMs = s.intervalMinutes * 60_000;
      const slotStart = Math.floor(now.getTime() / intervalMs) * intervalMs;
      try {
        const res = await this.enqueue({
          tenantId: s.tenantId,
          projectId: s.projectId,
          type: s.type,
          payload: s.payload,
          idempotencyKey: `sched:${s.id}:${new Date(slotStart).toISOString()}`,
          estimatedCostCents: s.estimatedCostCents,
          scheduleId: s.id,
        });
        if (!res.deduplicated) enqueued += 1;
      } catch (err) {
        if (err instanceof BudgetExceededError) skippedBudget += 1;
        else throw err;
      }
      await this.db
        .update(schedules)
        .set({ nextRunAt: new Date(slotStart + intervalMs), lastEnqueuedAt: now })
        .where(eq(schedules.id, s.id));
    }
    return { enqueued, skippedBudget };
  }
}
