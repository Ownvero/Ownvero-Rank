import { afterEach, describe, expect, it } from 'vitest';
import { createTestDatabase, eq, jobs, projects, seedDemoWorkspace, type DatabaseHandle } from '@ownvero-rank/db';
import { DurableJobQueue } from './queue.js';

const usingRealPg = Boolean(process.env.OWNVERO_RANK_TEST_PG_ADMIN_URL);
let handle: (DatabaseHandle & { kind: string }) | null = null;
afterEach(async () => {
  await handle?.close();
  handle = null;
});

async function setup(budgetCents = 1000, spendCents = 0) {
  handle = await createTestDatabase();
  const { tenantId, projectIds } = await seedDemoWorkspace(handle.db);
  const projectId = projectIds.drainage;
  await handle.db.update(projects).set({ monthlyBudgetCents: budgetCents, monthlySpendCents: spendCents, monthlyReservedCents: 0 }).where(eq(projects.id, projectId));
  const project = async () => (await handle!.db.select().from(projects).where(eq(projects.id, projectId)))[0]!;
  return { db: handle.db, queue: new DurableJobQueue(handle.db), tenantId, projectId, project };
}

describe(`@ownvero-rank/jobs durable queue (${usingRealPg ? 'PostgreSQL' : 'PGlite'})`, () => {
  it('holds the reserve on an uncertain paid dispatch through expiry, cancellation and manual reconciliation', async () => {
    const { db, queue, tenantId, projectId, project } = await setup(30);
    const input = { tenantId, projectId, type: 'ai_visibility_probe', idempotencyKey: 'held', payload: {}, estimatedCostCents: 10 };
    for (const n of [-1, Infinity, NaN]) {
      await expect(queue.enqueue({ ...input, estimatedCostCents: n })).rejects.toThrow(/cost/i);
    }
    for (const key of ['expire', 'cancel', 'timeout']) {
      const { job } = await queue.enqueue({ ...input, idempotencyKey: key });
      const claim = (await queue.claimById(job.id, 'worker'))!;
      expect(await queue.beginCharge(claim)).toBe(true);
      expect(await queue.beginCharge(claim)).toBe(false);
      if (key === 'expire') {
        await db.update(jobs).set({ leaseExpiresAt: new Date(Date.now() - 1000) }).where(eq(jobs.id, job.id));
        expect(await queue.claimNext('different')).toBeNull();
      } else if (key === 'cancel') {
        await queue.cancel(tenantId, job.id);
      } else {
        await queue.fail(job.id, 'Timeout', { retryable: true, workerId: 'worker' });
      }
      expect(await queue.get(tenantId, job.id)).toMatchObject({ status: 'failed', reservedCents: 10, errorMessage: expect.stringMatching(/BILLING_REVIEW/) });
    }
    await expect(queue.enqueue(input)).rejects.toThrow(/BUDGET_EXCEEDED/);
    const [held] = await queue.listByProject(tenantId, projectId);
    const proof = { actor: 'owner', reference: 'invoice-17' };
    expect(await queue.reconcileCharge('other', held!.id, 4, proof)).toBeNull();
    await expect(queue.reconcileCharge(tenantId, held!.id, -1, proof)).rejects.toThrow(/cost/i);
    expect(await queue.reconcileCharge(tenantId, held!.id, 4, proof)).toMatchObject({ status: 'failed', actualCostCents: 4, reservedCents: 0 });
    expect(await queue.reconcileCharge(tenantId, held!.id, 6, proof)).toBeNull();
    expect(await project()).toMatchObject({ monthlySpendCents: 4, monthlyReservedCents: 20 });
  });

  it('deduplicates by idempotency key without re-reserving budget', async () => {
    const { queue, tenantId, projectId, project } = await setup(100);
    const input = { tenantId, projectId, type: 'probe', idempotencyKey: 'k1', payload: {}, estimatedCostCents: 10 };
    const a = await queue.enqueue(input);
    const b = await queue.enqueue(input);
    expect([a.deduplicated, b.deduplicated]).toEqual([false, true]);
    expect(b.job.id).toBe(a.job.id);
    expect((await project()).monthlyReservedCents).toBe(10);
  });

  it('reserves budget atomically and settles actual cost exactly once', async () => {
    const { queue, tenantId, projectId, project } = await setup(100, 70);
    const ok = await queue.enqueue({ tenantId, projectId, type: 'probe', idempotencyKey: 'a', payload: {}, estimatedCostCents: 20 });
    await expect(queue.enqueue({ tenantId, projectId, type: 'probe', idempotencyKey: 'b', payload: {}, estimatedCostCents: 20 })).rejects.toThrow(/BUDGET_EXCEEDED/);
    const claimed = await queue.claimNext('w1');
    expect(claimed?.id).toBe(ok.job.id);
    await queue.complete(ok.job.id, { done: true }, 12, 'w1');
    await queue.complete(ok.job.id, { done: true }, 12, 'w1'); // second settle is a no-op
    const p = await project();
    expect(p.monthlySpendCents).toBeCloseTo(82);
    expect(p.monthlyReservedCents).toBe(0);
  });

  it('recovers crashed leases, stops stale workers settling, and fails exhausted jobs releasing budget', async () => {
    const { db, queue, tenantId, projectId, project } = await setup(100);
    const { job } = await queue.enqueue({ tenantId, projectId, type: 'probe', idempotencyKey: 'c', payload: {}, estimatedCostCents: 5, maxAttempts: 2 });
    expect((await queue.claimNext('w1', 1000))?.attempts).toBe(1);
    await db.update(jobs).set({ leaseExpiresAt: new Date(Date.now() - 1000) }).where(eq(jobs.id, job.id));
    const recovered = await queue.claimNext('w2', 1000);
    expect([recovered?.attempts, recovered?.leaseOwner]).toEqual([2, 'w2']);
    expect(await queue.heartbeat(job.id, 'w1')).toBe(false);
    expect((await queue.complete(job.id, {}, 1, 'w1'))?.status).toBe('running'); // stale worker ignored

    await db.update(jobs).set({ leaseExpiresAt: new Date(Date.now() - 1000) }).where(eq(jobs.id, job.id));
    expect(await queue.claimNext('w3')).toBeNull();
    const [dead] = await db.select().from(jobs).where(eq(jobs.id, job.id));
    expect(dead!.status).toBe('failed');
    expect((await project()).monthlyReservedCents).toBe(0);
  });

  it('retries with backoff, then fails permanently; cancellation releases reservations', async () => {
    const { queue, tenantId, projectId, project } = await setup(100);
    const { job } = await queue.enqueue({ tenantId, projectId, type: 'probe', idempotencyKey: 'r', payload: {}, estimatedCostCents: 7, maxAttempts: 1 });
    await queue.claimNext('w1');
    expect((await queue.fail(job.id, 'boom', { workerId: 'w1' }))?.status).toBe('failed');
    const q = await queue.enqueue({ tenantId, projectId, type: 'probe', idempotencyKey: 'x', payload: {}, estimatedCostCents: 9 });
    expect((await queue.cancel(tenantId, q.job.id))?.status).toBe('cancelled');
    expect(await queue.cancel('other-tenant', q.job.id)).toBeNull();
    expect((await project()).monthlyReservedCents).toBe(0);
    expect(await queue.claimNext('w1')).toBeNull();
  });

  it('enqueues each schedule slot exactly once across repeated ticks', async () => {
    const { queue, tenantId, projectId } = await setup(1000);
    await queue.createSchedule({ tenantId, projectId, type: 'site_audit', payload: { url: 'https://harbourline.example' }, intervalMinutes: 60, createdBy: 'u', firstRunAt: new Date(Date.now() - 1000) });
    const now = new Date();
    const [t1, t2] = [await queue.enqueueDueSchedules(now), await queue.enqueueDueSchedules(now)];
    expect(t1.enqueued + t2.enqueued).toBe(1);
    expect((await queue.listByProject(tenantId, projectId)).filter((j) => j.type === 'site_audit')).toHaveLength(1);
    await expect(queue.createSchedule({ tenantId, projectId, type: 't', payload: {}, intervalMinutes: 5, createdBy: 'u' })).rejects.toThrow();
  });

  it.runIf(usingRealPg)('never overspends or double-claims under real concurrency', async () => {
    const { queue, tenantId, projectId, project } = await setup(100);
    const results = await Promise.allSettled(
      Array.from({ length: 30 }, (_, i) =>
        queue.enqueue({ tenantId, projectId, type: 'probe', idempotencyKey: `cc${i}`, payload: {}, estimatedCostCents: 10 }),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(10);
    expect((await project()).monthlyReservedCents).toBe(100);

    // Which 10 of the 30 racing enqueues win the budget is nondeterministic: replay a key that actually won.
    const winningKey = `cc${results.findIndex((r) => r.status === 'fulfilled')}`;
    const same = await Promise.all(
      Array.from({ length: 10 }, () => queue.enqueue({ tenantId, projectId, type: 'probe', idempotencyKey: winningKey, payload: {} })),
    );
    expect(new Set(same.map((s) => s.job.id)).size).toBe(1);
    expect((await project()).monthlyReservedCents).toBe(100);

    const claims = await Promise.all(Array.from({ length: 25 }, (_, i) => queue.claimNext(`w${i}`)));
    const ids = claims.filter(Boolean).map((j) => j!.id);
    expect(ids).toHaveLength(10);
    expect(new Set(ids).size).toBe(10);
  });
});
