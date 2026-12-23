import { randomUUID } from 'node:crypto';
import { and, auditLogs, desc, eq, opportunities, pageAudits, type OwnveroRankDb } from '@ownvero-rank/db';
import type { PageRecord, TenantContext } from '@ownvero-rank/contracts';
import { httpError } from './auth.js';

type Opportunity = typeof opportunities.$inferSelect;
const statuses = new Set(['open', 'in_progress', 'approved', 'implemented', 'verified', 'dismissed']);

async function verifyReview(db: Pick<OwnveroRankDb, 'select'>, item: Opportunity, when: Date) {
  if (item.category === 'inventory_review') throw httpError(409, 'Verify the follow-up inventory in its original workspace.');
  const capture = item.evidenceRefs.find(ref => ref.type === 'page_review');
  const generated = item.category === 'technical_seo' && item.evidenceRefs.find(ref => ref.type === 'audit_baseline');
  const source = generated ? item.dataOrigin : capture?.ref;
  if ((!generated && (item.category !== 'page_review' || !capture)) || !item.targetUrl || !source ||
    !['imported', 'live_observed', 'demo_seed'].includes(source)) {
    throw httpError(409, 'This task has no supported verification check. Record the outcome and keep it under review.');
  }
  const implementation = item.evidenceRefs.findLast(ref => ref.type === 'implementation');
  if (item.status !== 'implemented' || !implementation || !Number.isFinite(Date.parse(implementation.detail))) {
    throw httpError(409, 'Record implementation before collecting the follow-up audit.');
  }
  let baselineId: string | null;
  if (generated) {
    baselineId = generated.ref;
  } else {
    let original: PageRecord | undefined;
    try { original = JSON.parse(capture!.detail)?.page; } catch { /* unavailable */ }
    if (!original || original.url !== item.targetUrl) throw httpError(409, 'The original page evidence is unavailable.');
    // A clean audit cannot verify a ranking or citation goal.
    if ((original.status ?? 0) < 400 && (original.losing > 0 || (original.auditId && !original.issues))) {
      throw httpError(409, 'The original review concerns search performance. A page audit cannot verify that outcome.');
    }
    baselineId = original.auditId;
  }
  const scope = and(eq(pageAudits.tenantId, item.tenantId), eq(pageAudits.projectId, item.projectId),
    eq(pageAudits.url, item.targetUrl), eq(pageAudits.dataOrigin, source));
  const [baseline] = baselineId
    ? await db.select().from(pageAudits).where(and(scope, eq(pageAudits.id, baselineId))) : [];
  if (baselineId && !baseline) throw httpError(409, 'The original audit is unavailable.');
  const [latest] = await db.select().from(pageAudits).where(scope)
    .orderBy(desc(pageAudits.fetchedAt), desc(pageAudits.id)).limit(1);
  if (!latest || latest.id === baseline?.id || latest.fetchedAt > when ||
    +latest.fetchedAt <= Math.max(Date.parse(implementation.detail), +(baseline?.fetchedAt ?? 0))) {
    throw httpError(409, 'Repeat the audit after implementation using the original URL and evidence source.');
  }
  if (latest.finalUrl !== (baseline?.finalUrl ?? item.targetUrl) ||
    (baseline && !!latest.crawlRunId !== !!baseline.crawlRunId)) {
    throw httpError(409, 'The destination or crawl method changed. Repeat the original check.');
  }
  if (latest.statusCode < 200 || latest.statusCode >= 300) throw httpError(409, 'The latest audit must return HTTP 2xx.');
  if (generated) {
    if (!baseline || latest.readinessScore < 85 || latest.readinessScore <= baseline.readinessScore ||
      latest.defects.some(d => d.severity === 'critical' || d.severity === 'high')) {
      throw httpError(409, 'Readiness must improve to at least 85 with no high or critical defects.');
    }
  } else if (latest.defects.length) {
    throw httpError(409, 'The latest audit still reports findings.');
  }
  return { type: 'verification', ref: latest.id, detail: [
    source, 'Baseline ' + (baseline?.id ?? 'no previous audit'), 'Follow-up ' + latest.id,
    latest.fetchedAt.toISOString(), 'HTTP ' + latest.statusCode,
    generated ? 'Readiness ' + latest.readinessScore + ', no high or critical findings' : 'No remaining findings',
  ].join(' · ') };
}

export async function updateOpportunity(db: OwnveroRankDb, actor: TenantContext, projectId: string, opportunityId: string,
  input: unknown) {
  const body = input as { status?: string; priorityScore?: number; assignedTo?: string; outcomeNote?: string };
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
    (body.status !== undefined && !statuses.has(body.status)) ||
    (body.priorityScore !== undefined && !Number.isFinite(body.priorityScore)) ||
    [body.assignedTo, body.outcomeNote].some(x => x !== undefined && (typeof x !== 'string' || x.includes('\0'))) ||
    (body.assignedTo?.length ?? 0) > 200) throw httpError(400, 'Invalid opportunity update.');
  const scope = and(eq(opportunities.tenantId, actor.tenantId), eq(opportunities.projectId, projectId),
    eq(opportunities.id, opportunityId));
  return db.transaction(async tx => {
    // Serialize assignments and decisions so a racing note cannot overwrite a verification receipt.
    const [item] = await tx.select().from(opportunities).where(scope).for('update');
    if (!item) throw httpError(404, 'Opportunity not found');
    const when = new Date();
    const status = body.status ?? item.status;
    const refs = [...item.evidenceRefs];
    if (body.assignedTo?.trim()) refs.push({
      type: 'assignment', ref: body.assignedTo.trim(), detail: `Assigned by ${actor.userId} at ${when.toISOString()}`,
    });
    if (body.outcomeNote?.trim()) refs.push({ type: 'outcome_note', ref: actor.userId, detail: body.outcomeNote.trim().slice(0, 500) });
    if (status === 'implemented' && item.status !== status) {
      refs.push({ type: 'implementation', ref: actor.userId, detail: when.toISOString() });
    }
    if (body.status === 'verified') refs.push(await verifyReview(tx, item, when));
    const [updated] = await tx.update(opportunities).set({
      status, evidenceRefs: refs,
      priorityScore: body.priorityScore === undefined ? item.priorityScore : Math.max(0, Math.min(100, body.priorityScore)),
    }).where(scope).returning();
    await tx.insert(auditLogs).values({
      id: randomUUID(), tenantId: actor.tenantId, actorId: actor.userId,
      action: 'opportunity.updated', resourceType: 'opportunity', resourceId: opportunityId,
      metadata: { projectId, from: item.status, status, assignedTo: body.assignedTo,
        verification: body.status === 'verified' ? refs.at(-1)?.ref : undefined },
    });
    return { opportunity: updated };
  });
}
