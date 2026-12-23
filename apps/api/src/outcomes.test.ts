import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  auditLogs, createTestDatabase, eq, experiments, projects, strategyMemory, visibilityObservations,
} from '@ownvero-rank/db';
import { buildApiServer } from './app.js';
import { MEASUREMENT_WINDOW_MS, measureExperimentOutcome, type ObservationPoint } from './outcomes.js';

const interventionAt = new Date('2025-01-01T12:00:00Z');
const asOf = new Date(interventionAt.getTime() + MEASUREMENT_WINDOW_MS);
const treatmentQueries = Array.from({ length: 16 }, (_, i) => 'topic ' + i);
const controlQueries = Array.from({ length: 16 }, (_, i) => 'comparison ' + i);
const trial = { interventionAt, asOf, treatmentQueries, controlQueries };
const week = 7 * 86_400_000;
const metadata = { providerVersion: 'fixture.v1', collectionMethod: 'api_grounded', market: 'UK', language: 'en' };
function cohort(treatmentGain = true, controlGain = false) {
  const observations: ObservationPoint[] = [];
  for (const query of [...treatmentQueries, ...controlQueries]) {
    for (let index = -4; index < 4; index++) {
      observations.push({
        ...metadata, query, observedAt: new Date(interventionAt.getTime() + index * week), costCents: 1,
        cited: index >= 0 && (treatmentQueries.includes(query) ? treatmentGain : controlGain),
      });
    }
  }
  return observations;
}

describe('controlled outcomes', () => {
  it('bounds the contrast of both arms and reports a negative as well as a positive result', () => {
    const gain = measureExperimentOutcome({ ...trial, observations: cohort() });
    expect(gain).toMatchObject({ controlled: true, succeeded: true, netLift: 1, status: 'significant_gain', observationCostCents: 64 });
    expect(gain.pValue).toBeCloseTo(2 * Math.exp(-4), 8);
    expect(gain.confidenceInterval!.low).toBeGreaterThan(0);
    const loss = measureExperimentOutcome({ ...trial, observations: cohort(false, true) });
    expect(loss.status).toBe('significant_regression');
    expect(loss.confidenceInterval!.high).toBeLessThan(0);
    expect(loss.pValue).toBe(gain.pValue);
    const shared = measureExperimentOutcome({ ...trial, observations: cohort(true, true) });
    expect(shared).toMatchObject({ controlled: true, succeeded: false, netLift: 0, pValue: 1, status: 'inconclusive' });
  });

  it('weights weeks and queries equally, without treating pooled repeated calls as independent', () => {
    const observations = cohort(false, false);
    const point = { ...observations[4]!, cited: true };
    const repeated = Array.from({ length: 999 }, () => point);
    const result = measureExperimentOutcome({ ...trial, observations: [...observations, ...repeated] });
    expect(result.treatmentAfter.trials).toBe(1063);
    expect(result.netLift).toBeCloseTo(0.999 / 4 / 16, 8);
    expect(result.status).toBe('inconclusive');
    const few = measureExperimentOutcome({ ...trial, treatmentQueries: ['topic 0'], observations: [...observations, ...repeated] });
    expect(few.reasons).toContain('too_few_distinct_queries');
    expect(few.pValue).toBeNull();
  });

  it('withholds inference for early looks, missing prompts, alias overlap, holdout reuse and no controls', () => {
    const observations = cohort();
    for (const change of [
      { asOf: new Date(asOf.getTime() - 1) },
      { controlQueries: [] },
      { observations: observations.slice(1) },
      { holdoutQueries: ['ToPiC  1'] },
      { controlQueries: [...controlQueries, ' TOPIC 0 '] },
    ]) {
      const result = measureExperimentOutcome({ ...trial, observations, ...change });
      expect(result).toMatchObject({ controlled: false, status: 'insufficient_sample', adjustedLift: null, pValue: null, confidenceInterval: null });
      expect(result.reasons.length).toBeGreaterThan(0);
    }
  });

  it('requires one fixed recorded cohort throughout the half-open evaluation windows', () => {
    for (const change of [{ providerVersion: 'fixture.v2' }, { language: 'fr' }, { market: 'US' }, { collectionMethod: 'consumer_provider' }]) {
      const observations = cohort();
      const extra = { ...observations[0]!, ...change };
      expect(measureExperimentOutcome({ ...trial, observations: [...observations, extra] }).reasons).toContain('cohort_changed');
      expect(measureExperimentOutcome({ ...trial, observations: [...observations, { ...extra, observedAt: asOf }] }).status).toBe('significant_gain');
    }
    for (const providerVersion of ['unknown', 'openai:gpt-4.1-mini', 'declared:fixture.v1']) {
      const unknown = cohort().map(p => ({ ...p, providerVersion }));
      expect(measureExperimentOutcome({ ...trial, observations: unknown }).reasons).toContain('unverified_cohort');
    }
  });

  it('filters live evidence, rejects inconclusive learning, and atomically consumes a significant result once', async () => {
    const handle = await createTestDatabase();
    const { db } = handle;
    const app = await buildApiServer({ db, masterKey: randomUUID() });
    try {
      const boot = await app.inject({ method: 'POST', url: '/api/auth/bootstrap', payload: {
        name: 'Tester', workspaceName: 'Fixture', email: 'test@fixture.example', password: randomUUID(),
      } });
      expect(boot.statusCode).toBe(201);
      const tenantId = String(boot.json().memberships[0].tenantId);
      const headers = { cookie: String(boot.headers['set-cookie']).split(';')[0]!, 'x-requested-with': 'ownvero-rank', 'x-ownvero-rank-tenant': tenantId };
      const projectId = 'trial-project';
      await db.insert(projects).values({ id: projectId, tenantId, slug: 'trial', name: 'Test', primaryDomain: 'trial.example' });
      await db.insert(strategyMemory).values({
        id: 'strategy', tenantId, strategyKey: 'trial', name: 'Test', description: 'Integration fixture',
      });
      await db.insert(experiments).values({
        id: 'experiment', tenantId, projectId, name: 'Test', hypothesis: 'Test', targetEngine: 'chatgpt', strategyKey: 'trial',
        targetUrl: 'https://trial.example', controlQueries, treatmentQueries, createdAt: interventionAt,
        status: 'running', dataOrigin: 'live_observed',
      });
      const rows = cohort(true, true).map((point, i) => ({
        ...metadata, ...point, id: 'observation-' + i, tenantId, projectId,
        engine: 'chatgpt', rawResponseText: 'fixture', brandDetection: {}, dataOrigin: 'live_observed',
      }));
      await db.insert(visibilityObservations).values([
        ...rows,
        ...['demo_seed', 'simulated', 'imported'].map(origin => ({ ...rows[0]!, id: origin, providerVersion: 'different', dataOrigin: origin })),
        { ...rows[0]!, id: 'other-engine', engine: 'claude', providerVersion: 'different' },
      ]);
      const learn = () => app.inject({ method: 'POST', url: '/api/strategies/strategy/learn', headers, payload: { experimentId: 'experiment' } });
      const measure = () => app.inject({ method: 'POST', url: '/api/experiments/experiment/measure', headers });
      const blocked = await learn();
      expect(blocked.statusCode).toBe(409);
      expect(blocked.json().measurement.status).toBe('inconclusive');
      expect((await db.select().from(strategyMemory))).toHaveLength(1);

      // Simulate a controlled gain in the isolated fixture. No outcome data is accepted in the request.
      for (const query of controlQueries) {
        await db.update(visibilityObservations).set({ cited: false }).where(eq(visibilityObservations.query, query));
      }
      const result = await measure();
      expect(result.json().measurement).toMatchObject({ status: 'significant_gain', treatmentBefore: { trials: 64 } });
      // Force failure on the last database write. Neither the claim nor the snapshot should survive.
      await handle.execRaw("ALTER TABLE audit_logs ADD CONSTRAINT test_reject_audit CHECK (action <> 'strategy.learned')");
      expect((await learn()).statusCode).toBe(500);
      expect((await db.select().from(strategyMemory))).toHaveLength(1);
      expect((await db.select().from(experiments))[0]?.status).toBe('measured');
      await handle.execRaw('ALTER TABLE audit_logs DROP CONSTRAINT test_reject_audit');

      const responses = await Promise.all([learn(), learn()]);
      expect(responses.map(r => r.statusCode).sort()).toEqual([200, 409]);
      expect((await db.select().from(strategyMemory))).toHaveLength(2);
      expect((await db.select().from(auditLogs).where(eq(auditLogs.action, 'strategy.learned')))).toHaveLength(1);
      await measure();
      const [saved] = await db.select().from(experiments);
      expect(saved?.status).toBe('learned');
      expect(saved?.confidenceInterval?.low).toBeGreaterThan(0);
      // A new pre-registered fixture with the arms reversed exercises the regression guard.
      await db.insert(experiments).values({
        ...saved!, id: 'regression', controlQueries: treatmentQueries, treatmentQueries: controlQueries, status: 'running',
      });
      const blockedPromotion = await app.inject({
        method: 'POST', url: '/api/strategies/strategy/learn', headers, payload: { experimentId: 'regression' },
      });
      expect(blockedPromotion.json()).toMatchObject({
        regression: { shouldRollback: true }, strategy: { status: 'rolled_back' },
        measurement: { status: 'significant_regression', succeeded: false },
      });
      await app.inject({ method: 'POST', url: '/api/experiments/regression/measure', headers });
      const [consumed] = await db.select().from(experiments).where(eq(experiments.id, 'regression'));
      expect(consumed?.status).toBe('rolled_back');
    } finally { await app.close(); await handle.close(); }
  });
});
