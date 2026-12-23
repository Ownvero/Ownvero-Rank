import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  and,
  approvals,
  auditLogs,
  backlinks,
  contentComments,
  contentDocuments,
  desc,
  eq,
  linkProspects,
  localReviews,
  napListings,
  projects,
  users,
  visibilityObservations,
  type OwnveroRankDb,
} from '@ownvero-rank/db';
import { extractProductOffersFromHtml } from '@ownvero-rank/search-infra';
import { httpError, requirePermission } from './auth.js';
import { assertTenantNotSuspended } from './governance.js';

function normalizePhone(s: string | null | undefined): string {
  return (s ?? '').replace(/[^\d+]/g, '').trim();
}

function normalizeText(s: string | null | undefined): string {
  return (s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function normalizeUrlBase(s: string | null | undefined): string {
  if (!s) return '';
  try {
    const u = new URL(s.trim());
    return `${u.hostname.replace(/^www\./, '').toLowerCase()}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return normalizeText(s);
  }
}

export function registerPlatformDepthV21(app: FastifyInstance, db: OwnveroRankDb) {
  async function loadProject(tenantId: string, projectId: string) {
    const [p] = await db
      .select()
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.tenantId, tenantId)));
    if (!p) throw httpError(404, 'Project not found.');
    return p;
  }

  // =========================================================================
  // 1. EDITORIAL DEPTH: Revision-bound comments, Dynamic Competitor Coverage,
  //    and Approved Calendar Auto-Dispatch binding
  // =========================================================================

  app.get('/api/projects/:projectId/content/:docId/comments', async (req) => {
    requirePermission(req, 'workspace:read');
    const { projectId, docId } = req.params as { projectId: string; docId: string };
    const tenantId = req.tenantCtx.tenantId;
    await loadProject(tenantId, projectId);

    const rows = await db
      .select({
        id: contentComments.id,
        documentId: contentComments.documentId,
        documentVersion: contentComments.documentVersion,
        authorId: contentComments.authorId,
        authorName: users.name,
        body: contentComments.body,
        resolvedAt: contentComments.resolvedAt,
        resolvedBy: contentComments.resolvedBy,
        createdAt: contentComments.createdAt,
      })
      .from(contentComments)
      .innerJoin(users, eq(users.id, contentComments.authorId))
      .where(
        and(
          eq(contentComments.tenantId, tenantId),
          eq(contentComments.projectId, projectId),
          eq(contentComments.documentId, docId),
        ),
      )
      .orderBy(desc(contentComments.createdAt));

    return { comments: rows };
  });

  app.post('/api/projects/:projectId/content/:docId/comments', async (req, reply) => {
    requirePermission(req, 'content:write');
    const { projectId, docId } = req.params as { projectId: string; docId: string };
    const tenantId = req.tenantCtx.tenantId;
    await loadProject(tenantId, projectId);

    const [doc] = await db
      .select({ id: contentDocuments.id, version: contentDocuments.version })
      .from(contentDocuments)
      .where(and(eq(contentDocuments.id, docId), eq(contentDocuments.tenantId, tenantId), eq(contentDocuments.projectId, projectId)));
    if (!doc) throw httpError(404, 'Content document not found.');

    const body = (req.body ?? {}) as { body?: string; documentVersion?: number };
    const text = (body.body ?? '').trim();
    if (!text || text.length > 2000) throw httpError(400, 'Comment body must be between 1 and 2000 characters.');
    const version = Number.isInteger(body.documentVersion) && body.documentVersion! > 0 ? body.documentVersion! : doc.version;

    const id = `cmt_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const [created] = await db
      .insert(contentComments)
      .values({
        id,
        tenantId,
        projectId,
        documentId: docId,
        documentVersion: version,
        authorId: req.tenantCtx.userId,
        body: text,
      })
      .returning();

    return reply.code(201).send({ comment: created });
  });

  app.patch('/api/projects/:projectId/content/:docId/comments/:commentId', async (req) => {
    requirePermission(req, 'content:write');
    const { projectId, docId, commentId } = req.params as { projectId: string; docId: string; commentId: string };
    const tenantId = req.tenantCtx.tenantId;
    await loadProject(tenantId, projectId);
    const body = (req.body ?? {}) as { resolved?: boolean };
    if (typeof body.resolved !== 'boolean') throw httpError(400, 'resolved boolean is required.');

    const [updated] = await db
      .update(contentComments)
      .set({
        resolvedAt: body.resolved ? new Date() : null,
        resolvedBy: body.resolved ? req.tenantCtx.userId : null,
      })
      .where(
        and(
          eq(contentComments.id, commentId),
          eq(contentComments.documentId, docId),
          eq(contentComments.tenantId, tenantId),
          eq(contentComments.projectId, projectId),
        ),
      )
      .returning();
    if (!updated) throw httpError(404, 'Comment not found.');
    return { comment: updated };
  });

  /**
   * Dynamic Competitor Coverage Guidance (Surfer parity without keyword-stuffing inflation):
   * Deselecting a competitor page immediately removes recommendations unique to that competitor.
   * Repeating a keyword never increases topic coverage score.
   */
  app.post('/api/projects/:projectId/content/competitor-coverage', async (req) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    await loadProject(req.tenantCtx.tenantId, projectId);

    const body = (req.body ?? {}) as {
      draftMarkdown?: string;
      competitors?: Array<{
        url: string;
        title?: string;
        selected?: boolean;
        topics: string[];
        questions?: string[];
      }>;
    };
    const draftNorm = normalizeText(body.draftMarkdown ?? '');
    const selected = (body.competitors ?? []).filter((c) => c.selected !== false && Array.isArray(c.topics));

    const topicSources = new Map<string, { label: string; sources: string[] }>();
    const questionSources = new Map<string, { question: string; sources: string[] }>();

    for (const comp of selected) {
      for (const rawTopic of comp.topics) {
        const clean = rawTopic.trim();
        const key = normalizeText(clean);
        if (!key) continue;
        const existing = topicSources.get(key);
        if (existing) {
          if (!existing.sources.includes(comp.url)) existing.sources.push(comp.url);
        } else {
          topicSources.set(key, { label: clean, sources: [comp.url] });
        }
      }
      for (const rawQ of comp.questions ?? []) {
        const clean = rawQ.trim();
        const key = normalizeText(clean);
        if (!key) continue;
        const existing = questionSources.get(key);
        if (existing) {
          if (!existing.sources.includes(comp.url)) existing.sources.push(comp.url);
        } else {
          questionSources.set(key, { question: clean, sources: [comp.url] });
        }
      }
    }

    const coveredTopics: Array<{ topic: string; sources: string[] }> = [];
    const missingTopics: Array<{ topic: string; sources: string[] }> = [];

    for (const [key, entry] of topicSources.entries()) {
      // Binary presence check: repeating the same phrase 50 times yields the exact same coverage as mentioning it once.
      if (draftNorm.includes(key)) {
        coveredTopics.push({ topic: entry.label, sources: entry.sources });
      } else {
        missingTopics.push({ topic: entry.label, sources: entry.sources });
      }
    }

    missingTopics.sort((a, b) => b.sources.length - a.sources.length || a.topic.localeCompare(b.topic));
    const totalTopics = topicSources.size;
    const coverageScorePct = totalTopics > 0 ? Math.round((coveredTopics.length / totalTopics) * 1000) / 10 : null;

    return {
      selectedCompetitorCount: selected.length,
      totalTopics,
      coveredCount: coveredTopics.length,
      coverageScorePct,
      coveredTopics,
      missingTopics,
      audienceQuestions: Array.from(questionSources.values()),
    };
  });

  /**
   * Bind an already-approved, version-locked approval to planned calendar auto-dispatch.
   * Refuses if document version changed, approval is not approved, or workspace is suspended.
   */
  app.post('/api/projects/:projectId/content/:docId/schedule-approved-dispatch', async (req) => {
    requirePermission(req, 'content:approve');
    const { projectId, docId } = req.params as { projectId: string; docId: string };
    const tenantId = req.tenantCtx.tenantId;
    await assertTenantNotSuspended(db, tenantId);
    await loadProject(tenantId, projectId);

    const body = (req.body ?? {}) as { approvalId?: string; enable?: boolean };
    if (!body.approvalId?.trim()) throw httpError(400, 'approvalId is required.');

    const [doc] = await db
      .select()
      .from(contentDocuments)
      .where(and(eq(contentDocuments.id, docId), eq(contentDocuments.tenantId, tenantId), eq(contentDocuments.projectId, projectId)));
    if (!doc) throw httpError(404, 'Content document not found.');

    const enable = body.enable !== false;
    if (!enable) {
      await db
        .update(contentDocuments)
        .set({ autoDispatchApproved: false, scheduledApprovalId: null, updatedAt: new Date() })
        .where(eq(contentDocuments.id, docId));
      return { documentId: docId, autoDispatchApproved: false, scheduledApprovalId: null };
    }

    const [appr] = await db
      .select()
      .from(approvals)
      .where(
        and(
          eq(approvals.id, body.approvalId.trim()),
          eq(approvals.tenantId, tenantId),
          eq(approvals.projectId, projectId),
          eq(approvals.entityId, docId),
        ),
      );
    if (!appr || appr.status !== 'approved' || !appr.connectorId) {
      throw httpError(409, 'Scheduled dispatch requires an approved, connector-bound approval record.');
    }
    if (appr.contentVersion !== doc.version) {
      throw httpError(409, `VERSION_MISMATCH: Approval is for v${appr.contentVersion}, but document is v${doc.version}.`);
    }

    await db
      .update(contentDocuments)
      .set({ autoDispatchApproved: true, scheduledApprovalId: appr.id, updatedAt: new Date() })
      .where(eq(contentDocuments.id, docId));

    await db.insert(auditLogs).values({
      id: `aud_${crypto.randomUUID()}`,
      tenantId,
      actorId: req.tenantCtx.userId,
      action: 'content.scheduled_dispatch_bound',
      resourceType: 'content_document',
      resourceId: docId,
      metadata: { approvalId: appr.id, contentVersion: doc.version, connectorId: appr.connectorId },
    });

    return { documentId: docId, autoDispatchApproved: true, scheduledApprovalId: appr.id, boundVersion: doc.version };
  });

  // =========================================================================
  // 2. AUTHORITY & PR: Link Intersect, Unlinked Brand Mentions & Prospect Pipeline
  // =========================================================================

  app.post('/api/projects/:projectId/authority/link-intersect', async (req) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    const tenantId = req.tenantCtx.tenantId;
    await loadProject(tenantId, projectId);

    const body = (req.body ?? {}) as {
      minCompetitors?: number;
      competitorBacklinks: Array<{
        competitorDomain: string;
        referringDomains: Array<{ domain: string; sampleUrl?: string; domainRank?: number | null }>;
      }>;
    };
    if (!Array.isArray(body.competitorBacklinks) || body.competitorBacklinks.length < 1) {
      throw httpError(400, 'Provide at least one competitor backlink dataset.');
    }
    const minComp = Math.max(1, Math.min(body.competitorBacklinks.length, body.minCompetitors ?? Math.min(2, body.competitorBacklinks.length)));

    const ownLinks = await db
      .select({ sourceDomain: backlinks.sourceDomain })
      .from(backlinks)
      .where(and(eq(backlinks.tenantId, tenantId), eq(backlinks.projectId, projectId), eq(backlinks.isLost, false)));
    const ownSet = new Set(ownLinks.map((b) => b.sourceDomain.trim().toLowerCase().replace(/^www\./, '')));

    const domainMap = new Map<
      string,
      { domain: string; competitorsLinked: Set<string>; sampleUrls: string[]; maxDomainRank: number | null }
    >();

    for (const comp of body.competitorBacklinks) {
      const compNorm = comp.competitorDomain.trim().toLowerCase().replace(/^www\./, '');
      for (const ref of comp.referringDomains ?? []) {
        const refNorm = ref.domain.trim().toLowerCase().replace(/^www\./, '');
        if (!refNorm || ownSet.has(refNorm)) continue;
        let entry = domainMap.get(refNorm);
        if (!entry) {
          entry = { domain: refNorm, competitorsLinked: new Set(), sampleUrls: [], maxDomainRank: null };
          domainMap.set(refNorm, entry);
        }
        entry.competitorsLinked.add(compNorm);
        if (ref.sampleUrl && entry.sampleUrls.length < 5 && !entry.sampleUrls.includes(ref.sampleUrl)) {
          entry.sampleUrls.push(ref.sampleUrl);
        }
        if (typeof ref.domainRank === 'number' && (entry.maxDomainRank === null || ref.domainRank > entry.maxDomainRank)) {
          entry.maxDomainRank = ref.domainRank;
        }
      }
    }

    const intersect = Array.from(domainMap.values())
      .filter((d) => d.competitorsLinked.size >= minComp)
      .map((d) => ({
        referringDomain: d.domain,
        competitorCount: d.competitorsLinked.size,
        competitorsLinked: Array.from(d.competitorsLinked).sort(),
        sampleUrls: d.sampleUrls,
        maxDomainRank: d.maxDomainRank,
      }))
      .sort((a, b) => b.competitorCount - a.competitorCount || (b.maxDomainRank ?? 0) - (a.maxDomainRank ?? 0) || a.referringDomain.localeCompare(b.referringDomain));

    return {
      ownActiveReferringDomains: ownSet.size,
      minCompetitors: minComp,
      intersectCount: intersect.length,
      domains: intersect.slice(0, 500),
    };
  });

  app.get('/api/projects/:projectId/authority/unlinked-mentions', async (req) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    const tenantId = req.tenantCtx.tenantId;
    const project = await loadProject(tenantId, projectId);

    const obsRows = await db
      .select()
      .from(visibilityObservations)
      .where(
        and(
          eq(visibilityObservations.tenantId, tenantId),
          eq(visibilityObservations.projectId, projectId),
          eq(visibilityObservations.mentioned, true),
        ),
      )
      .orderBy(desc(visibilityObservations.observedAt))
      .limit(200);

    const unlinked = obsRows
      .filter((o) => !o.cited)
      .map((o) => ({
        observationId: o.id,
        engine: o.engine,
        query: o.query,
        providerVersion: o.providerVersion,
        observedAt: o.observedAt.toISOString(),
        dataOrigin: o.dataOrigin,
        thirdPartyCitedDomains: Array.from(
          new Set(
            (o.citations ?? [])
              .filter((c) => !c.belongsToBrand && typeof c.domain === 'string')
              .map((c) => String(c.domain)),
          ),
        ),
        excerpt: o.rawResponseText.slice(0, 280),
      }));

    return {
      projectName: project.name,
      primaryDomain: project.primaryDomain,
      unlinkedMentionCount: unlinked.length,
      mentions: unlinked,
    };
  });

  app.get('/api/projects/:projectId/authority/prospects', async (req) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    const tenantId = req.tenantCtx.tenantId;
    await loadProject(tenantId, projectId);
    const rows = await db
      .select()
      .from(linkProspects)
      .where(and(eq(linkProspects.tenantId, tenantId), eq(linkProspects.projectId, projectId)))
      .orderBy(desc(linkProspects.updatedAt))
      .limit(500);
    return { prospects: rows };
  });

  app.post('/api/projects/:projectId/authority/prospects', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const tenantId = req.tenantCtx.tenantId;
    await loadProject(tenantId, projectId);

    const body = (req.body ?? {}) as {
      kind?: 'broken_backlink' | 'link_intersect' | 'unlinked_mention' | 'lost_link';
      targetUrl?: string;
      referringDomain?: string;
      referringUrl?: string;
      anchorText?: string;
      contactHint?: string;
      draftPitch?: string;
      notes?: string;
      evidence?: Record<string, unknown>;
    };
    if (!body.kind || !['broken_backlink', 'link_intersect', 'unlinked_mention', 'lost_link'].includes(body.kind)) {
      throw httpError(400, 'Valid prospect kind is required.');
    }
    if (!body.targetUrl?.trim() || !body.referringDomain?.trim()) {
      throw httpError(400, 'targetUrl and referringDomain are required.');
    }

    const id = `prsp_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const [created] = await db
      .insert(linkProspects)
      .values({
        id,
        tenantId,
        projectId,
        kind: body.kind,
        targetUrl: body.targetUrl.trim(),
        referringDomain: body.referringDomain.trim().toLowerCase(),
        referringUrl: body.referringUrl?.trim() || null,
        anchorText: body.anchorText?.trim() || null,
        contactHint: body.contactHint?.trim() || null,
        draftPitch: body.draftPitch?.trim() || null,
        notes: body.notes?.trim() || null,
        evidence: body.evidence ?? {},
        status: 'identified',
      })
      .returning();

    return reply.code(201).send({ prospect: created });
  });

  app.patch('/api/projects/:projectId/authority/prospects/:prospectId', async (req) => {
    requirePermission(req, 'content:write');
    const { projectId, prospectId } = req.params as { projectId: string; prospectId: string };
    const tenantId = req.tenantCtx.tenantId;
    await loadProject(tenantId, projectId);

    const [existing] = await db
      .select()
      .from(linkProspects)
      .where(and(eq(linkProspects.id, prospectId), eq(linkProspects.tenantId, tenantId), eq(linkProspects.projectId, projectId)));
    if (!existing) throw httpError(404, 'Prospect not found.');

    const body = (req.body ?? {}) as { status?: string; draftPitch?: string; notes?: string; contactHint?: string };
    const nextStatus = body.status ?? existing.status;
    const validStatuses = ['identified', 'in_review', 'approved', 'sent_manual', 'reclaimed', 'dismissed'];
    if (!validStatuses.includes(nextStatus)) throw httpError(400, 'Invalid prospect status.');

    let approvedBy = existing.approvedBy;
    let approvedAt = existing.approvedAt;

    if (nextStatus === 'approved') {
      requirePermission(req, 'content:approve');
      approvedBy = req.tenantCtx.userId;
      approvedAt = new Date();
    }
    if (nextStatus === 'sent_manual' && !approvedBy) {
      throw httpError(409, 'HUMAN_APPROVAL_REQUIRED: Approve the outreach draft before recording manual outreach.');
    }

    const [updated] = await db
      .update(linkProspects)
      .set({
        status: nextStatus,
        draftPitch: body.draftPitch !== undefined ? body.draftPitch : existing.draftPitch,
        notes: body.notes !== undefined ? body.notes : existing.notes,
        contactHint: body.contactHint !== undefined ? body.contactHint : existing.contactHint,
        approvedBy,
        approvedAt,
        updatedAt: new Date(),
      })
      .where(eq(linkProspects.id, prospectId))
      .returning();

    return { prospect: updated };
  });

  // =========================================================================
  // 3. LOCAL SEO & ECOMMERCE: NAP Consistency, Approval-Gated Review Inbox,
  //    and Schema.org Product/Offer Catalogue Reconciliation
  // =========================================================================

  app.post('/api/projects/:projectId/local/nap', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const tenantId = req.tenantCtx.tenantId;
    await loadProject(tenantId, projectId);

    const body = (req.body ?? {}) as {
      canonical: { name: string; address: string; phone: string; website?: string; hours?: string };
      listings: Array<{
        directory: string;
        listingUrl?: string;
        observedName?: string | null;
        observedAddress?: string | null;
        observedPhone?: string | null;
        observedWebsite?: string | null;
        observedHours?: string | null;
      }>;
    };
    if (!body.canonical?.name || !body.canonical?.address || !body.canonical?.phone) {
      throw httpError(400, 'canonical name, address, and phone are required.');
    }
    if (!Array.isArray(body.listings) || body.listings.length === 0 || body.listings.length > 200) {
      throw httpError(400, 'Provide between 1 and 200 directory listings.');
    }

    const saved = [];
    for (const item of body.listings) {
      const mismatches: Array<{ field: string; expected: string; observed: string | null }> = [];
      if (normalizeText(item.observedName) !== normalizeText(body.canonical.name)) {
        mismatches.push({ field: 'name', expected: body.canonical.name, observed: item.observedName ?? null });
      }
      if (normalizeText(item.observedAddress) !== normalizeText(body.canonical.address)) {
        mismatches.push({ field: 'address', expected: body.canonical.address, observed: item.observedAddress ?? null });
      }
      if (normalizePhone(item.observedPhone) !== normalizePhone(body.canonical.phone)) {
        mismatches.push({ field: 'phone', expected: body.canonical.phone, observed: item.observedPhone ?? null });
      }
      if (body.canonical.website && normalizeUrlBase(item.observedWebsite) !== normalizeUrlBase(body.canonical.website)) {
        mismatches.push({ field: 'website', expected: body.canonical.website, observed: item.observedWebsite ?? null });
      }
      if (body.canonical.hours && normalizeText(item.observedHours) !== normalizeText(body.canonical.hours)) {
        mismatches.push({ field: 'hours', expected: body.canonical.hours, observed: item.observedHours ?? null });
      }

      const allBlank = !item.observedName && !item.observedAddress && !item.observedPhone;
      const status = allBlank ? 'missing' : mismatches.length > 0 ? 'mismatch' : 'consistent';
      const id = `nap_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
      const [row] = await db
        .insert(napListings)
        .values({
          id,
          tenantId,
          projectId,
          directory: item.directory.trim(),
          listingUrl: item.listingUrl?.trim() || null,
          observedName: item.observedName ?? null,
          observedAddress: item.observedAddress ?? null,
          observedPhone: item.observedPhone ?? null,
          observedWebsite: item.observedWebsite ?? null,
          observedHours: item.observedHours ?? null,
          status,
          mismatches,
          dataOrigin: 'imported',
        })
        .returning();
      saved.push(row);
    }

    return reply.code(201).send({
      checked: saved.length,
      consistent: saved.filter((s) => s!.status === 'consistent').length,
      mismatched: saved.filter((s) => s!.status === 'mismatch').length,
      missing: saved.filter((s) => s!.status === 'missing').length,
      listings: saved,
    });
  });

  app.get('/api/projects/:projectId/local/nap', async (req) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    const tenantId = req.tenantCtx.tenantId;
    await loadProject(tenantId, projectId);
    const rows = await db
      .select()
      .from(napListings)
      .where(and(eq(napListings.tenantId, tenantId), eq(napListings.projectId, projectId)))
      .orderBy(desc(napListings.checkedAt))
      .limit(200);
    return { listings: rows };
  });

  // Approval-gated Local Review Inbox (stale response blocked if review text changed!)
  app.post('/api/projects/:projectId/local/reviews', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const tenantId = req.tenantCtx.tenantId;
    await loadProject(tenantId, projectId);

    const body = (req.body ?? {}) as {
      reviews?: Array<{
        locationId: string;
        locationName: string;
        provider?: string;
        externalReviewId: string;
        reviewerName: string;
        rating: number;
        reviewText: string;
        publishedAt: string;
      }>;
    };
    if (!Array.isArray(body.reviews) || body.reviews.length === 0 || body.reviews.length > 200) {
      throw httpError(400, 'Provide between 1 and 200 reviews.');
    }

    const upserted = [];
    for (const r of body.reviews) {
      const reviewHash = crypto.createHash('sha256').update(`${r.rating}|${r.reviewText.trim()}`).digest('hex');
      const provider = (r.provider ?? 'gbp').trim().toLowerCase();
      const [existing] = await db
        .select()
        .from(localReviews)
        .where(
          and(
            eq(localReviews.tenantId, tenantId),
            eq(localReviews.projectId, projectId),
            eq(localReviews.provider, provider),
            eq(localReviews.externalReviewId, r.externalReviewId),
          ),
        );

      if (existing) {
        // If review text changed after approval, invalidate the prior approval (`stale`)!
        const editedAfterApproval = Boolean(existing.approvedReviewHash && existing.approvedReviewHash !== reviewHash);
        const [updated] = await db
          .update(localReviews)
          .set({
            rating: Math.max(1, Math.min(5, Math.round(r.rating))),
            reviewText: r.reviewText.trim(),
            reviewHash,
            replyStatus: editedAfterApproval ? 'stale' : existing.replyStatus,
            updatedAt: new Date(),
          })
          .where(eq(localReviews.id, existing.id))
          .returning();
        upserted.push(updated);
      } else {
        const id = `rev_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
        const [created] = await db
          .insert(localReviews)
          .values({
            id,
            tenantId,
            projectId,
            locationId: r.locationId.trim(),
            locationName: r.locationName.trim(),
            provider,
            externalReviewId: r.externalReviewId.trim(),
            reviewerName: r.reviewerName.trim(),
            rating: Math.max(1, Math.min(5, Math.round(r.rating))),
            reviewText: r.reviewText.trim(),
            reviewHash,
            publishedAt: new Date(r.publishedAt),
            dataOrigin: 'imported',
          })
          .returning();
        upserted.push(created);
      }
    }

    return reply.code(201).send({ count: upserted.length, reviews: upserted });
  });

  app.get('/api/projects/:projectId/local/reviews', async (req) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    const tenantId = req.tenantCtx.tenantId;
    await loadProject(tenantId, projectId);
    const rows = await db
      .select()
      .from(localReviews)
      .where(and(eq(localReviews.tenantId, tenantId), eq(localReviews.projectId, projectId)))
      .orderBy(desc(localReviews.publishedAt))
      .limit(200);
    return { reviews: rows };
  });

  app.patch('/api/projects/:projectId/local/reviews/:reviewId/draft', async (req) => {
    requirePermission(req, 'content:write');
    const { projectId, reviewId } = req.params as { projectId: string; reviewId: string };
    const tenantId = req.tenantCtx.tenantId;
    await loadProject(tenantId, projectId);
    const body = (req.body ?? {}) as { draftReply?: string };
    const replyText = (body.draftReply ?? '').trim();
    if (!replyText || replyText.length > 2000) throw httpError(400, 'draftReply must be 1–2000 characters.');

    const [updated] = await db
      .update(localReviews)
      .set({
        draftReply: replyText,
        replyStatus: 'draft',
        approvedBy: null,
        approvedAt: null,
        approvedReviewHash: null,
        updatedAt: new Date(),
      })
      .where(and(eq(localReviews.id, reviewId), eq(localReviews.tenantId, tenantId), eq(localReviews.projectId, projectId)))
      .returning();
    if (!updated) throw httpError(404, 'Review not found.');
    return { review: updated };
  });

  app.post('/api/projects/:projectId/local/reviews/:reviewId/approve', async (req) => {
    requirePermission(req, 'content:approve');
    const { projectId, reviewId } = req.params as { projectId: string; reviewId: string };
    const tenantId = req.tenantCtx.tenantId;
    await loadProject(tenantId, projectId);

    const [existing] = await db
      .select()
      .from(localReviews)
      .where(and(eq(localReviews.id, reviewId), eq(localReviews.tenantId, tenantId), eq(localReviews.projectId, projectId)));
    if (!existing) throw httpError(404, 'Review not found.');
    if (!existing.draftReply?.trim()) throw httpError(409, 'Write a draft reply before approving.');

    const [updated] = await db
      .update(localReviews)
      .set({
        replyStatus: 'approved',
        approvedBy: req.tenantCtx.userId,
        approvedAt: new Date(),
        approvedReviewHash: existing.reviewHash,
        updatedAt: new Date(),
      })
      .where(eq(localReviews.id, reviewId))
      .returning();

    return { review: updated };
  });

  app.post('/api/projects/:projectId/local/reviews/:reviewId/mark-posted', async (req) => {
    requirePermission(req, 'content:approve');
    const { projectId, reviewId } = req.params as { projectId: string; reviewId: string };
    const tenantId = req.tenantCtx.tenantId;
    await assertTenantNotSuspended(db, tenantId);
    await loadProject(tenantId, projectId);

    const [existing] = await db
      .select()
      .from(localReviews)
      .where(and(eq(localReviews.id, reviewId), eq(localReviews.tenantId, tenantId), eq(localReviews.projectId, projectId)));
    if (!existing) throw httpError(404, 'Review not found.');
    if (existing.replyStatus !== 'approved') {
      throw httpError(409, 'REVIEW_NOT_APPROVED: Review response must be in approved state.');
    }
    if (existing.approvedReviewHash !== existing.reviewHash) {
      throw httpError(409, 'REVIEW_EDITED_STALE: The customer review changed after approval. Re-review and re-approve.');
    }
    const body = (req.body ?? {}) as { externalReceiptRef?: string };
    const [updated] = await db
      .update(localReviews)
      .set({
        replyStatus: 'posted',
        postedAt: new Date(),
        receipt: {
          recordedBy: req.tenantCtx.userId,
          recordedAt: new Date().toISOString(),
          externalReceiptRef: body.externalReceiptRef?.trim() || null,
        },
        updatedAt: new Date(),
      })
      .where(eq(localReviews.id, reviewId))
      .returning();

    return { review: updated };
  });

  // Ecommerce Schema.org Product/Offer vs Feed Catalogue Reconciliation
  app.post('/api/projects/:projectId/ecommerce/reconcile-catalogue', async (req) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    await loadProject(req.tenantCtx.tenantId, projectId);

    const body = (req.body ?? {}) as {
      items?: Array<{
        sku: string;
        variant?: string;
        landingUrl: string;
        feedPrice: number;
        feedCurrency: string;
        feedAvailability: 'in_stock' | 'out_of_stock' | 'preorder' | 'backorder';
        pageHtml: string;
      }>;
    };
    if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 100) {
      throw httpError(400, 'Provide between 1 and 100 catalogue items with pageHtml.');
    }

    const comparisons = body.items.map((item) => {
      const extracted = extractProductOffersFromHtml(item.pageHtml);
      const matched = extracted.find((e) => e.sku?.toLowerCase() === item.sku.toLowerCase()) ?? extracted[0] ?? null;
      const issues: string[] = [];
      if (!matched) {
        issues.push('MISSING_PRODUCT_JSONLD');
      } else {
        const feedCurr = item.feedCurrency.toUpperCase();
        if (!matched.currency) {
          issues.push('PAGE_CURRENCY_MISSING');
        } else if (matched.currency !== feedCurr) {
          issues.push(`CURRENCY_MISMATCH:${feedCurr}_VS_${matched.currency}`);
        } else if (matched.price === null) {
          issues.push('PAGE_PRICE_MISSING');
        } else if (Math.abs(matched.price - item.feedPrice) > 0.005) {
          issues.push(`PRICE_MISMATCH:${item.feedPrice}_VS_${matched.price}`);
        }
        if (!matched.availability) {
          issues.push('PAGE_AVAILABILITY_MISSING');
        } else if (matched.availability !== item.feedAvailability) {
          issues.push(`AVAILABILITY_MISMATCH:${item.feedAvailability}_VS_${matched.availability}`);
        }
      }
      return {
        sku: item.sku,
        variant: item.variant ?? null,
        landingUrl: item.landingUrl,
        feed: { price: item.feedPrice, currency: item.feedCurrency.toUpperCase(), availability: item.feedAvailability },
        pageSchema: matched,
        status: issues.length === 0 ? 'aligned' : 'conflict',
        issues,
      };
    });

    return {
      total: comparisons.length,
      aligned: comparisons.filter((c) => c.status === 'aligned').length,
      conflicts: comparisons.filter((c) => c.status === 'conflict').length,
      comparisons,
    };
  });
}
