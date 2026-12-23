import crypto from 'node:crypto';
import { eq, getTableColumns, inArray, sql } from 'drizzle-orm';
import type { OwnveroRankDb } from './client.js';
import * as schema from './schema.js';

export interface TenantBackupBundle {
  schemaVersion: string;
  exportedAt: string;
  tenantId: string;
  sha256: string;
  data: {
    tenant: typeof schema.tenants.$inferSelect;
    projects: Array<typeof schema.projects.$inferSelect>;
    keywords: Array<typeof schema.keywords.$inferSelect>;
    pageAudits: Array<typeof schema.pageAudits.$inferSelect>;
    visibilityObservations: Array<typeof schema.visibilityObservations.$inferSelect>;
    opportunities: Array<typeof schema.opportunities.$inferSelect>;
    contentDocuments: Array<typeof schema.contentDocuments.$inferSelect>;
    experiments: Array<typeof schema.experiments.$inferSelect>;
    strategyMemory: Array<typeof schema.strategyMemory.$inferSelect>;
    approvals: Array<typeof schema.approvals.$inferSelect>;
    revenueEvents: Array<typeof schema.revenueEvents.$inferSelect>;
    prompts?: Array<typeof schema.prompts.$inferSelect>;
    crawlRuns?: Array<typeof schema.crawlRuns.$inferSelect>;
    researchSnapshots?: Array<typeof schema.researchSnapshots.$inferSelect>;
    searchPerformance?: Array<typeof schema.searchPerformance.$inferSelect>;
    rankSnapshots?: Array<typeof schema.rankSnapshots.$inferSelect>;
    backlinks?: Array<typeof schema.backlinks.$inferSelect>;
    crawlerLogEvents?: Array<typeof schema.crawlerLogEvents.$inferSelect>;
    publishConnectors?: Array<typeof schema.publishConnectors.$inferSelect>;
    automationTasks?: Array<typeof schema.automationTasks.$inferSelect>;
    savedViews?: Array<typeof schema.savedViews.$inferSelect>;
    generatedReports?: Array<typeof schema.generatedReports.$inferSelect>;
    schedules?: Array<typeof schema.schedules.$inferSelect>;
    auditLogs?: Array<typeof schema.auditLogs.$inferSelect>;
  };
}

function computeChecksum(data: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

const SNAPSHOT_TABLES = [
  'projects', 'keywords', 'crawlRuns', 'pageAudits', 'visibilityObservations', 'opportunities',
  'contentDocuments', 'experiments', 'strategyMemory', 'publishConnectors', 'approvals', 'revenueEvents',
  'prompts', 'rankSnapshots', 'backlinks', 'crawlerLogEvents', 'automationTasks', 'savedViews',
  'generatedReports', 'schedules', 'auditLogs', 'researchSnapshots',
] as const;

export async function exportTenantBackup(db: OwnveroRankDb, tenantId: string, maxBytes?: number): Promise<TenantBackupBundle> {
  // Keep every table at one snapshot while workers and imports continue.
  const data = await db.transaction(async tx => {
    const [tenant] = await tx.select().from(schema.tenants).where(eq(schema.tenants.id, tenantId));
    if (!tenant) throw new Error('Tenant not found');
    // Keep large histories in PostgreSQL. Preflight under the same read snapshot
    // before materialising any inventory in application memory.
    if (maxBytes !== undefined) {
      let remaining = maxBytes;
      for (const key of [...SNAPSHOT_TABLES, 'searchPerformance'] as const) {
        const result = await tx.execute(sql`SELECT sum(octet_length(row_to_json(r)::text)) AS bytes
          FROM ${schema[key]} r WHERE tenant_id = ${tenantId}`);
        remaining -= Number(result.rows[0]?.bytes ?? 0);
        if (remaining < 0) throw new RangeError('BACKUP_SIZE_LIMIT');
      }
    }
    return {
      tenant,
      projects: await tx.select().from(schema.projects).where(eq(schema.projects.tenantId, tenantId)),
      keywords: await tx.select().from(schema.keywords).where(eq(schema.keywords.tenantId, tenantId)),
      pageAudits: await tx.select().from(schema.pageAudits).where(eq(schema.pageAudits.tenantId, tenantId)),
      visibilityObservations: await tx.select().from(schema.visibilityObservations).where(eq(schema.visibilityObservations.tenantId, tenantId)),
      opportunities: await tx.select().from(schema.opportunities).where(eq(schema.opportunities.tenantId, tenantId)),
      contentDocuments: await tx.select().from(schema.contentDocuments).where(eq(schema.contentDocuments.tenantId, tenantId)),
      experiments: await tx.select().from(schema.experiments).where(eq(schema.experiments.tenantId, tenantId)),
      strategyMemory: await tx.select().from(schema.strategyMemory).where(eq(schema.strategyMemory.tenantId, tenantId)),
      approvals: await tx.select().from(schema.approvals).where(eq(schema.approvals.tenantId, tenantId)),
      revenueEvents: await tx.select().from(schema.revenueEvents).where(eq(schema.revenueEvents.tenantId, tenantId)),
      prompts: await tx.select().from(schema.prompts).where(eq(schema.prompts.tenantId, tenantId)),
      crawlRuns: await tx.select().from(schema.crawlRuns).where(eq(schema.crawlRuns.tenantId, tenantId)),
      searchPerformance: await tx.select().from(schema.searchPerformance).where(eq(schema.searchPerformance.tenantId, tenantId)),
      rankSnapshots: await tx.select().from(schema.rankSnapshots).where(eq(schema.rankSnapshots.tenantId, tenantId)),
      backlinks: await tx.select().from(schema.backlinks).where(eq(schema.backlinks.tenantId, tenantId)),
      crawlerLogEvents: await tx.select().from(schema.crawlerLogEvents).where(eq(schema.crawlerLogEvents.tenantId, tenantId)),
      publishConnectors: await tx.select().from(schema.publishConnectors).where(eq(schema.publishConnectors.tenantId, tenantId)),
      automationTasks: await tx.select().from(schema.automationTasks).where(eq(schema.automationTasks.tenantId, tenantId)),
      savedViews: await tx.select().from(schema.savedViews).where(eq(schema.savedViews.tenantId, tenantId)),
      generatedReports: await tx.select().from(schema.generatedReports).where(eq(schema.generatedReports.tenantId, tenantId)),
      schedules: await tx.select().from(schema.schedules).where(eq(schema.schedules.tenantId, tenantId)),
      auditLogs: await tx.select().from(schema.auditLogs).where(eq(schema.auditLogs.tenantId, tenantId)),
      researchSnapshots: await tx.select().from(schema.researchSnapshots).where(eq(schema.researchSnapshots.tenantId, tenantId)),
    };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
  return {
    schemaVersion: '1.1.0',
    exportedAt: new Date().toISOString(),
    tenantId,
    sha256: computeChecksum(data),
    data,
  };
}

function reviveDates<T extends Record<string, unknown>>(row: T, dateFields: string[]): T {
  const copy: Record<string, unknown> = { ...row };
  for (const field of dateFields) {
    const val = copy[field];
    if (typeof val === 'string') {
      copy[field] = new Date(val);
    }
  }
  return copy as T;
}

/**
 * Restores a bundle into `expectedTenantId` only. Every row must belong to that tenant, so a
 * crafted bundle can never write into (or create) another tenant.
 */
export async function restoreTenantBackup(
  db: OwnveroRankDb,
  bundle: TenantBackupBundle,
  expectedTenantId: string,
): Promise<void> {
  if (!bundle || typeof bundle !== 'object' || !bundle.data || typeof bundle.sha256 !== 'string') {
    throw new Error('BACKUP_FORMAT_ERROR: Not an Ownvero Rank backup bundle');
  }
  const expected = computeChecksum(bundle.data);
  if (expected !== bundle.sha256) {
    throw new Error('BACKUP_INTEGRITY_ERROR: SHA-256 checksum mismatch');
  }
  const tenantRowId = (bundle.data.tenant as { id?: unknown } | undefined)?.id;
  if (bundle.tenantId !== expectedTenantId || tenantRowId !== expectedTenantId) {
    throw new Error('BACKUP_TENANT_MISMATCH: Bundle belongs to a different workspace');
  }
  const { data } = bundle;
  const projectIds = new Set(data.projects.map(p => p.id));
  for (const [table, rows] of Object.entries(data)) {
    if (table === 'tenant') continue;
    if (!Array.isArray(rows)) throw new Error('BACKUP_FORMAT_ERROR: invalid rows');
    const ids = new Set<string>();
    for (const row of rows) {
      if (row.tenantId !== expectedTenantId) {
        throw new Error(`BACKUP_TENANT_MISMATCH: ${table} contains rows from another workspace`);
      }
      if ('projectId' in row && row.projectId != null && !projectIds.has(row.projectId)) {
        throw new Error(`BACKUP_REFERENCE_ERROR: unknown project in ${table}`);
      }
      const id = 'pairKey' in row
        ? JSON.stringify([row.projectId, row.source, row.day, row.pairKey]) : row.id;
      if (typeof id !== 'string' || !id) throw new Error(`BACKUP_FORMAT_ERROR: invalid identifier in ${table}`);
      if (ids.has(id)) throw new Error(`BACKUP_DUPLICATE: duplicate row in ${table}`);
      ids.add(id);
    }
  }

  const keywordProjects = new Map(data.keywords.map(k => [k.id, k.projectId]));
  const crawlProjects = new Map(data.crawlRuns?.map(c => [c.id, c.projectId]));
  if (data.rankSnapshots?.some(r => r.keywordId != null && keywordProjects.get(r.keywordId) !== r.projectId)
      || data.pageAudits.some(a => a.crawlRunId != null && crawlProjects.get(a.crawlRunId) !== a.projectId)) {
    throw new Error('BACKUP_REFERENCE_ERROR: invalid parent project');
  }

  await db.transaction(async tx => {
    const tenant = reviveDates(data.tenant, ['createdAt']);
    await tx.insert(schema.tenants).values(tenant).onConflictDoNothing({ target: schema.tenants.id });
    await tx.select({ id: schema.tenants.id }).from(schema.tenants).where(eq(schema.tenants.id, expectedTenantId)).for('update');

    // Load parents first. Ignore only a conflict on the exact primary key, then
    // verify every existing row has the same tenant and project before continuing.
    for (const key of SNAPSHOT_TABLES) {
      const table = schema[key];
      const dateFields = Object.entries(getTableColumns(table))
        .filter(([, column]) => column.dataType === 'date').map(([field]) => field);
      const rows = data[key] ?? [];
      for (let start = 0; start < rows.length; start += 250) {
        const batch = rows.slice(start, start + 250).map(row => {
          const recovered = reviveDates(row, dateFields);
          if ('enabled' in recovered) recovered.enabled = false;
          if (key === 'publishConnectors' && 'lastVerifiedAt' in recovered) recovered.lastVerifiedAt = null;
          // A crash may have interrupted a remote operation. Require a fresh decision.
          if ((key === 'approvals' || key === 'contentDocuments') && 'status' in recovered) {
            if (['publishing', 'rolling_back', 'executed'].includes(recovered.status)) recovered.status = 'verification_required';
            if (['approved', 'pending_approval'].includes(recovered.status)) {
              recovered.status = key === 'approvals' ? 'superseded' : 'draft';
            }
          }
          return recovered;
        });
        await tx.insert(table).values(batch).onConflictDoNothing({ target: table.id });
        const existing = await tx.select({
          id: table.id, tenantId: table.tenantId,
          projectId: 'projectId' in table ? table.projectId : sql<null>`NULL`,
        }).from(table).where(inArray(table.id, batch.map(row => row.id))).for('share');
        const owners = new Map(existing.map(row => [row.id, row]));
        for (const row of batch) {
          const owner = owners.get(row.id);
          if (owner?.tenantId !== expectedTenantId || ('projectId' in row && owner.projectId !== row.projectId)) {
            throw new Error(`BACKUP_REFERENCE_ERROR: owner mismatch in ${key}`);
          }
        }
      }
    }
    // This composite key already includes tenant and project.
    const performance = data.searchPerformance ?? [];
    for (let start = 0; start < performance.length; start += 500) {
      const batch = performance.slice(start, start + 500).map(row => reviveDates(row, ['importedAt']));
      await tx.insert(schema.searchPerformance).values(batch).onConflictDoNothing();
    }
  });
}
