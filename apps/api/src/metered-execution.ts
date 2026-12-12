import crypto from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { DurableJobQueue } from '@signal/jobs';

/**
 * Shared atomic budget reservation, idempotency, execution, and settlement wrapper.
 * Ensures EVERY paid external operation (DataForSEO keywords/SERP/domain/backlinks,
 * Lighthouse/PSI, AI visibility probes, scheduled rank checks, paid agent tools)
 * flows through DurableJobQueue's atomic Postgres budget guard so concurrent bursts
 * never overspend, duplicate rapid clicks deduplicate cleanly, and provider failures
 * release reserved budget back to zero.
 */

export interface MeteredRunInput<T> {
  queue: DurableJobQueue;
  tenantId: string;
  projectId: string;
  operationType: string;
  /** Caller-provided key or deterministic payload fingerprint */
  idempotencyKey?: string;
  payload: Record<string, unknown>;
  /** Upper-bound cost in cents reserved atomically before any external HTTP call */
  estimatedCostCents: number;
  /** Execute the external operation and return result + actual measured costCents */
  execute: () => Promise<{ data: T; actualCostCents: number }>;
}

export interface MeteredRunResult<T> {
  jobId: string;
  deduplicated: boolean;
  data: T;
  actualCostCents: number;
}

export function buildTimeBucketIdempotencyKey(
  prefix: string,
  projectId: string,
  parts: Array<string | number | undefined | null>,
  bucketSeconds = 60,
): string {
  const bucket = Math.floor(Date.now() / (bucketSeconds * 1000));
  const raw = [prefix, projectId, String(bucket), ...parts.map((p) => String(p ?? '').trim().toLowerCase())].join('|');
  return `${prefix}:${crypto.createHash('sha256').update(raw).digest('hex').slice(0, 24)}`;
}

export async function runMeteredOperation<T>(input: MeteredRunInput<T>): Promise<MeteredRunResult<T>> {
  const key =
    input.idempotencyKey?.trim() ||
    buildTimeBucketIdempotencyKey(input.operationType, input.projectId, [JSON.stringify(input.payload)], 60);

  const workerId = `metered-${crypto.randomUUID().slice(0, 8)}`;
  const { job, deduplicated } = await input.queue.enqueue({
    tenantId: input.tenantId,
    projectId: input.projectId,
    type: input.operationType,
    idempotencyKey: key,
    payload: input.payload,
    estimatedCostCents: input.estimatedCostCents,
    maxAttempts: 1,
  });

  if (deduplicated) {
    // Compare the JSON representation stored in PostgreSQL, independent of object key order.
    if (job.projectId !== input.projectId || job.type !== input.operationType ||
      !isDeepStrictEqual(job.payload, JSON.parse(JSON.stringify(input.payload)))) {
      throw new Error('IDEMPOTENCY_CONFLICT: This key was used for a different request.');
    }
    if (job.status === 'completed' && job.result) {
      return {
        jobId: job.id,
        deduplicated: true,
        data: job.result as T,
        actualCostCents: job.actualCostCents,
      };
    }
    if (job.status === 'failed' || job.status === 'cancelled') {
      throw new Error(job.errorMessage || `Previous metered operation (${job.id}) failed`);
    }
    throw new Error(`DUPLICATE_IN_FLIGHT: Operation ${job.id} is already running for this request`);
  }

  const claimed = await input.queue.claimById(job.id, workerId, 60_000);
  if (!claimed) {
    throw new Error(`DUPLICATE_IN_FLIGHT: Operation ${job.id} was claimed by another worker`);
  }

  try {
    const { data, actualCostCents } = await input.execute();
    const safeCost = Math.max(0, Number.isFinite(actualCostCents) ? actualCostCents : 0);
    await input.queue.complete(
      job.id,
      typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : { value: data },
      safeCost,
      workerId,
    );
    return {
      jobId: job.id,
      deduplicated: false,
      data,
      actualCostCents: safeCost,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Metered operation failed';
    // Always settle failure and release reserved budget immediately
    await input.queue.fail(job.id, message, { retryable: false, workerId }).catch(() => undefined);
    throw err;
  }
}
