import crypto from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { DurableJobQueue } from '@ownvero-rank/jobs';

/** A paid request may have succeeded outside this process despite a timeout. */
export class BillingReviewRequired extends Error {
  constructor(readonly jobId: string) {
    super('Check the provider invoice in Automation before retrying this operation.');
  }
}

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
  execute: (beforeDispatch: () => Promise<void>) => Promise<{ data: T; actualCostCents: number }>;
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
    if (job.result?.billingPending && job.status === 'failed') throw new BillingReviewRequired(job.id);
    if (job.status === 'failed' || job.status === 'cancelled') {
      throw new Error(job.errorMessage || `Previous metered operation (${job.id}) failed`);
    }
    throw new Error(`DUPLICATE_IN_FLIGHT: Operation ${job.id} is already running for this request`);
  }

  const claimed = await input.queue.claimById(job.id, workerId, 60_000);
  if (!claimed) {
    throw new Error(`DUPLICATE_IN_FLIGHT: Operation ${job.id} was claimed by another worker`);
  }

  // A domain investigation issues parallel HTTP calls covered by one reservation.
  let dispatch: Promise<boolean> | undefined;
  async function beforeDispatch() {
    dispatch ??= input.queue.beginCharge(claimed!);
    if (!await dispatch) throw new Error('The payment reservation expired.');
  }
  try {
    const { data, actualCostCents } = await input.execute(beforeDispatch);
    if (!Number.isFinite(actualCostCents) || actualCostCents < 0 || actualCostCents > claimed.reservedCents) {
      throw new Error('The charge is outside the reserved range.');
    }
    const settled = await input.queue.complete(
      job.id,
      typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : { value: data },
      actualCostCents,
      workerId,
    );
    if (settled?.status !== 'completed') throw new Error('Could not settle the charge.');
    return {
      jobId: job.id,
      deduplicated: false,
      data,
      actualCostCents,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Metered operation failed';
    const failed = await input.queue.fail(job.id, message, { retryable: false, workerId }).catch(() => undefined);
    if (failed?.result?.billingPending) throw new BillingReviewRequired(job.id);
    throw err;
  }
}
