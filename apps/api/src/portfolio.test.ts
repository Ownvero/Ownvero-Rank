import { describe, it, expect } from 'vitest';
import { createTestDatabase, seedDemoWorkspace, createTenant, DEMO_TENANT_ID } from '@ownvero-rank/db';
import { readPortfolio } from './portfolio.js';

describe('period and source isolation', () => {
  it('keeps adjacent windows disjoint and respects origin, tenant and conversion type', async () => {
    const db = await createTestDatabase();
    try {
      const { projectIds } = await seedDemoWorkspace(db.db);
      const find = async (now: Date, source?: 'live_observed' | 'imported') =>
        (await readPortfolio(db.db, DEMO_TENANT_ID, '7d', source, now)).projects.find(p => p.projectId === projectIds.drainage)!;
      const initial = await find(new Date());
      expect(initial.current).toMatchObject({ observations: 5, mentions: 3, citations: 3, conversions: 2, conversionValue: 425000, events: 3, pages: 2 });
      expect(initial.previous?.lastEvidence).toBeNull();
      expect((await find(new Date(), 'live_observed')).current.observations).toBe(0);
      expect((await find(new Date(), 'imported')).current.readiness).toBeNull();
      const other = await createTenant(db.db, { name: 'Separate' });
      expect((await readPortfolio(db.db, other.id, '30d')).projects).toEqual([]);
      await db.execRaw(`UPDATE visibility_observations SET observed_at = '2026-04-01T00:00:00Z';
        UPDATE visibility_observations SET observed_at = '2026-03-31T23:59:59Z' WHERE engine='claude';
        UPDATE visibility_observations SET data_origin='imported' WHERE engine='chatgpt';
        UPDATE visibility_observations SET engine='google_organic' WHERE engine='gemini';
        UPDATE visibility_observations SET observed_at='2026-04-09T00:00:00Z' WHERE engine='perplexity';`);
      const at = new Date('2026-04-08T00:00:00Z');
      const end = await find(at);
      expect(end.current.observations).toBe(1);
      expect(end.previous?.observations).toBe(1);
      expect((await find(at, 'imported')).current.observations).toBe(1);
      const all = await readPortfolio(db.db, DEMO_TENANT_ID, 'all', undefined, at);
      expect(all.projects.find(p => p.projectId === projectIds.drainage)).toMatchObject({ current: { observations: 2 }, previous: null });
    } finally { await db.close(); }
  });
});
