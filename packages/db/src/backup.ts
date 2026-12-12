import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { SignalDb } from './client.js';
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

export async function exportTenantBackup(db: SignalDb, tenantId: string): Promise<TenantBackupBundle> {
  const [tenant] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, tenantId));
  if (!tenant) {
    throw new Error(`Tenant not found: ${tenantId}`);
  }

  const [
    projects,
    keywords,
    pageAudits,
    visibilityObservations,
    opportunities,
    contentDocuments,
    experiments,
    strategyMemory,
    approvals,
    revenueEvents,
    prompts,
    crawlRuns,
    searchPerformance,
    rankSnapshots,
    backlinks,
    crawlerLogEvents,
    publishConnectors,
    automationTasks,
    savedViews,
    generatedReports,
    schedules,
    auditLogs,
  ] = await Promise.all([
    db.select().from(schema.projects).where(eq(schema.projects.tenantId, tenantId)),
    db.select().from(schema.keywords).where(eq(schema.keywords.tenantId, tenantId)),
    db.select().from(schema.pageAudits).where(eq(schema.pageAudits.tenantId, tenantId)),
    db.select().from(schema.visibilityObservations).where(eq(schema.visibilityObservations.tenantId, tenantId)),
    db.select().from(schema.opportunities).where(eq(schema.opportunities.tenantId, tenantId)),
    db.select().from(schema.contentDocuments).where(eq(schema.contentDocuments.tenantId, tenantId)),
    db.select().from(schema.experiments).where(eq(schema.experiments.tenantId, tenantId)),
    db.select().from(schema.strategyMemory).where(eq(schema.strategyMemory.tenantId, tenantId)),
    db.select().from(schema.approvals).where(eq(schema.approvals.tenantId, tenantId)),
    db.select().from(schema.revenueEvents).where(eq(schema.revenueEvents.tenantId, tenantId)),
    db.select().from(schema.prompts).where(eq(schema.prompts.tenantId, tenantId)),
    db.select().from(schema.crawlRuns).where(eq(schema.crawlRuns.tenantId, tenantId)),
    db.select().from(schema.searchPerformance).where(eq(schema.searchPerformance.tenantId, tenantId)),
    db.select().from(schema.rankSnapshots).where(eq(schema.rankSnapshots.tenantId, tenantId)),
    db.select().from(schema.backlinks).where(eq(schema.backlinks.tenantId, tenantId)),
    db.select().from(schema.crawlerLogEvents).where(eq(schema.crawlerLogEvents.tenantId, tenantId)),
    db.select().from(schema.publishConnectors).where(eq(schema.publishConnectors.tenantId, tenantId)),
    db.select().from(schema.automationTasks).where(eq(schema.automationTasks.tenantId, tenantId)),
    db.select().from(schema.savedViews).where(eq(schema.savedViews.tenantId, tenantId)),
    db.select().from(schema.generatedReports).where(eq(schema.generatedReports.tenantId, tenantId)),
    db.select().from(schema.schedules).where(eq(schema.schedules.tenantId, tenantId)),
    db.select().from(schema.auditLogs).where(eq(schema.auditLogs.tenantId, tenantId)),
  ]);

  const data = {
    tenant,
    projects,
    keywords,
    pageAudits,
    visibilityObservations,
    opportunities,
    contentDocuments,
    experiments,
    strategyMemory,
    approvals,
    revenueEvents,
    prompts,
    crawlRuns,
    searchPerformance,
    rankSnapshots,
    backlinks,
    crawlerLogEvents,
    publishConnectors,
    automationTasks,
    savedViews,
    generatedReports,
    schedules,
    auditLogs,
  };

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
  db: SignalDb,
  bundle: TenantBackupBundle,
  expectedTenantId: string,
): Promise<void> {
  if (!bundle || typeof bundle !== 'object' || !bundle.data || typeof bundle.sha256 !== 'string') {
    throw new Error('BACKUP_FORMAT_ERROR: Not a SIGNAL backup bundle');
  }
  const expected = computeChecksum(bundle.data);
  if (expected !== bundle.sha256) {
    throw new Error('BACKUP_INTEGRITY_ERROR: SHA-256 checksum mismatch');
  }
  const tenantRowId = (bundle.data.tenant as { id?: unknown } | undefined)?.id;
  if (bundle.tenantId !== expectedTenantId || tenantRowId !== expectedTenantId) {
    throw new Error('BACKUP_TENANT_MISMATCH: Bundle belongs to a different workspace');
  }
  for (const [table, rows] of Object.entries(bundle.data)) {
    if (table === 'tenant' || !Array.isArray(rows)) continue;
    if (rows.some((r) => (r as { tenantId?: unknown }).tenantId !== expectedTenantId)) {
      throw new Error(`BACKUP_TENANT_MISMATCH: ${table} contains rows from another workspace`);
    }
  }

  const tenantRow = reviveDates(bundle.data.tenant as Record<string, unknown>, ['createdAt']) as typeof schema.tenants.$inferInsert;

  await db.insert(schema.tenants).values(tenantRow).onConflictDoNothing();

  for (const p of bundle.data.projects) {
    await db.insert(schema.projects).values(reviveDates(p as Record<string, unknown>, ['createdAt']) as typeof schema.projects.$inferInsert).onConflictDoNothing();
  }
  for (const k of bundle.data.keywords) {
    await db.insert(schema.keywords).values(reviveDates(k as Record<string, unknown>, ['updatedAt']) as typeof schema.keywords.$inferInsert).onConflictDoNothing();
  }
  for (const a of bundle.data.pageAudits) {
    await db.insert(schema.pageAudits).values(reviveDates(a as Record<string, unknown>, ['fetchedAt']) as typeof schema.pageAudits.$inferInsert).onConflictDoNothing();
  }
  for (const o of bundle.data.visibilityObservations) {
    await db.insert(schema.visibilityObservations).values(reviveDates(o as Record<string, unknown>, ['observedAt']) as typeof schema.visibilityObservations.$inferInsert).onConflictDoNothing();
  }
  for (const op of bundle.data.opportunities) {
    await db.insert(schema.opportunities).values(reviveDates(op as Record<string, unknown>, ['createdAt']) as typeof schema.opportunities.$inferInsert).onConflictDoNothing();
  }
  for (const doc of bundle.data.contentDocuments) {
    await db.insert(schema.contentDocuments).values(reviveDates(doc as Record<string, unknown>, ['publishedAt', 'updatedAt']) as typeof schema.contentDocuments.$inferInsert).onConflictDoNothing();
  }
  for (const exp of bundle.data.experiments) {
    await db.insert(schema.experiments).values(reviveDates(exp as Record<string, unknown>, ['createdAt']) as typeof schema.experiments.$inferInsert).onConflictDoNothing();
  }
  for (const sm of bundle.data.strategyMemory) {
    await db.insert(schema.strategyMemory).values(reviveDates(sm as Record<string, unknown>, ['expiresAt', 'updatedAt']) as typeof schema.strategyMemory.$inferInsert).onConflictDoNothing();
  }
  for (const ap of bundle.data.approvals) {
    await db.insert(schema.approvals).values(reviveDates(ap as Record<string, unknown>, ['createdAt', 'decidedAt']) as typeof schema.approvals.$inferInsert).onConflictDoNothing();
  }
  for (const rev of bundle.data.revenueEvents) {
    await db.insert(schema.revenueEvents).values(reviveDates(rev as Record<string, unknown>, ['occurredAt']) as typeof schema.revenueEvents.$inferInsert).onConflictDoNothing();
  }
  for (const pr of bundle.data.prompts ?? []) {
    await db.insert(schema.prompts).values(reviveDates(pr as Record<string, unknown>, ['createdAt', 'lastRunAt']) as typeof schema.prompts.$inferInsert).onConflictDoNothing();
  }
  for (const cr of bundle.data.crawlRuns ?? []) {
    await db.insert(schema.crawlRuns).values(reviveDates(cr as Record<string, unknown>, ['startedAt', 'finishedAt']) as typeof schema.crawlRuns.$inferInsert).onConflictDoNothing();
  }
  const performance = bundle.data.searchPerformance ?? [];
  for (let start = 0; start < performance.length; start += 500) {
    const batch = performance.slice(start, start + 500).map(row =>
      reviveDates(row, ['importedAt']) as typeof schema.searchPerformance.$inferInsert);
    await db.insert(schema.searchPerformance).values(batch).onConflictDoNothing();
  }
  for (const rs of bundle.data.rankSnapshots ?? []) {
    await db.insert(schema.rankSnapshots).values(reviveDates(rs as Record<string, unknown>, ['observedAt']) as typeof schema.rankSnapshots.$inferInsert).onConflictDoNothing();
  }
  for (const bl of bundle.data.backlinks ?? []) {
    await db.insert(schema.backlinks).values(reviveDates(bl as Record<string, unknown>, ['observedAt']) as typeof schema.backlinks.$inferInsert).onConflictDoNothing();
  }
  for (const cl of bundle.data.crawlerLogEvents ?? []) {
    await db.insert(schema.crawlerLogEvents).values(reviveDates(cl as Record<string, unknown>, ['observedAt']) as typeof schema.crawlerLogEvents.$inferInsert).onConflictDoNothing();
  }
  for (const pc of bundle.data.publishConnectors ?? []) {
    await db.insert(schema.publishConnectors).values(reviveDates(pc as Record<string, unknown>, ['createdAt', 'updatedAt', 'lastVerifiedAt']) as typeof schema.publishConnectors.$inferInsert).onConflictDoNothing();
  }
  for (const at of bundle.data.automationTasks ?? []) {
    await db.insert(schema.automationTasks).values(reviveDates(at as Record<string, unknown>, ['createdAt', 'finishedAt']) as typeof schema.automationTasks.$inferInsert).onConflictDoNothing();
  }
  for (const sv of bundle.data.savedViews ?? []) {
    await db.insert(schema.savedViews).values(reviveDates(sv as Record<string, unknown>, ['createdAt']) as typeof schema.savedViews.$inferInsert).onConflictDoNothing();
  }
  for (const gr of bundle.data.generatedReports ?? []) {
    await db.insert(schema.generatedReports).values(reviveDates(gr as Record<string, unknown>, ['createdAt']) as typeof schema.generatedReports.$inferInsert).onConflictDoNothing();
  }
  for (const sc of bundle.data.schedules ?? []) {
    await db.insert(schema.schedules).values(reviveDates(sc as Record<string, unknown>, ['nextRunAt', 'lastRunAt', 'createdAt', 'updatedAt']) as typeof schema.schedules.$inferInsert).onConflictDoNothing();
  }
  for (const al of bundle.data.auditLogs ?? []) {
    await db.insert(schema.auditLogs).values(reviveDates(al as Record<string, unknown>, ['createdAt']) as typeof schema.auditLogs.$inferInsert).onConflictDoNothing();
  }
}
