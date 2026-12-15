import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTestDatabase, createTenant, exportTenantBackup, projects, restoreTenantBackup,
  seedDemoWorkspace, type DatabaseHandle, type TenantBackupBundle,
} from './index.js';

describe('Customer-owned backup', () => {
  let handle: DatabaseHandle;
  let snapshot: TenantBackupBundle;

  // Exercise the same JSON representation an offline operator restores.
  function copy() {
    return JSON.parse(JSON.stringify(snapshot)) as TenantBackupBundle;
  }
  function restore(bundle: TenantBackupBundle) {
    bundle.sha256 = crypto.createHash('sha256').update(JSON.stringify(bundle.data)).digest('hex');
    return restoreTenantBackup(handle.db, bundle, bundle.tenantId);
  }

  beforeAll(async () => {
    handle = await createTestDatabase();
    const seeded = await seedDemoWorkspace(handle.db);
    snapshot = await exportTenantBackup(handle.db, seeded.tenantId);
    const other = await createTenant(handle.db, { name: 'Other client' });
    await handle.db.insert(projects).values({
      id: 'other', tenantId: other.id, name: 'Other', slug: 'other', primaryDomain: 'other.example',
    });
  });
  afterAll(async () => { await handle.close(); });

  it('rejects a project belonging to another tenant even with a matching checksum', async () => {
    const bundle = copy();
    bundle.data.keywords[0]!.id = 'bad-link';
    bundle.data.keywords[0]!.projectId = 'other';
    await expect(restore(bundle)).rejects.toThrow(/BACKUP_REFERENCE_ERROR/);
  });

  it('rolls back the whole restore on a late insert failure', async () => {
    const bundle = copy();
    bundle.data.projects.push({ ...bundle.data.projects[0]!, id: 'extra', slug: 'extra' });
    bundle.data.schedules = [{
      id: 'schedule', tenantId: bundle.tenantId, projectId: 'extra',
      type: 'site_audit', payload: {}, intervalMinutes: 1, estimatedCostCents: 0,
      nextRunAt: new Date(), lastEnqueuedAt: null, enabled: true, createdBy: 'owner', createdAt: new Date(),
    }];
    await expect(restore(bundle)).rejects.toThrow();
    const recovered = await exportTenantBackup(handle.db, bundle.tenantId);
    expect(recovered.data.projects).toHaveLength(3);
  });

  it('refuses duplicate rows and existing parent IDs under a different owner', async () => {
    const dupe = copy();
    dupe.data.projects.push(dupe.data.projects[0]!);
    await expect(restore(dupe)).rejects.toThrow(/BACKUP_DUPLICATE/);
    const conflict = copy();
    conflict.data.projects.push({ ...conflict.data.projects[0]!, id: 'other', slug: 'another' });
    await expect(restore(conflict)).rejects.toThrow(/BACKUP_REFERENCE_ERROR/);
    const cross = copy();
    cross.data.rankSnapshots = [{
      id: 'rank', tenantId: cross.tenantId,
      projectId: cross.data.projects.find(p => p.id !== cross.data.keywords[0]!.projectId)!.id,
      keywordId: cross.data.keywords[0]!.id, term: 'survey', market: 'UK', engine: 'google_organic',
      device: 'desktop', language: 'en', location: null, observedUrl: null,
      aiOverviewPresent: false, rank: null, rankedUrl: null, observedAt: new Date(), serpFeatures: [],
      topResults: [], dataOrigin: 'demo_seed',
    }];
    await expect(restore(cross)).rejects.toThrow(/BACKUP_REFERENCE_ERROR/);
  });

  it('recovers dated project data without reactivating schedules, credentials or pending writes', async () => {
    const projectId = snapshot.data.projects[0]!.id;
    const tenantId = snapshot.tenantId;
    const { db } = handle;
    const { schedules, publishConnectors, crawlRuns, pageAudits, researchSnapshots, eq } = await import('./index.js');
    const now = new Date();
    await db.insert(schedules).values({
      id: 'scan', tenantId, projectId, type: 'site_audit', payload: {}, intervalMinutes: 60,
      lastEnqueuedAt: now, nextRunAt: now, enabled: true, createdBy: 'owner',
    });
    await db.insert(publishConnectors).values({ id: 'cms', tenantId, projectId, kind: 'wordpress', name: 'CMS' });
    await db.insert(crawlRuns).values({ id: 'crawl', tenantId, projectId, seedUrl: 'https://example.test', status: 'completed' });
    await db.insert(pageAudits).values({ ...snapshot.data.pageAudits[0]!, id: 'audit', projectId, crawlRunId: 'crawl' });
    await db.insert(researchSnapshots).values({
      id: 'evidence', tenantId, projectId, day: '2026-10-09', kind: 'backlinks', source: 'test', cohort: 'a',
      coverage: 'complete', digest: 'a'.repeat(64), records: [],
    });
    const exported = await exportTenantBackup(db, tenantId);
    expect(exported.data.researchSnapshots).toHaveLength(1);
    await db.delete(projects).where(eq(projects.id, projectId));
    await restoreTenantBackup(db, JSON.parse(JSON.stringify(exported)), tenantId);
    const restored = await exportTenantBackup(db, tenantId);
    expect(restored.data.schedules).toMatchObject([{ enabled: false, lastEnqueuedAt: now }]);
    expect(restored.data.publishConnectors).toMatchObject([{ enabled: false }]);
    expect(restored.data.researchSnapshots).toMatchObject([{ id: 'evidence', day: '2026-10-09' }]);
    expect(restored.data.pageAudits.some(p => p.crawlRunId === 'crawl')).toBe(true);
  });
});
