import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  and,
  auditLogs,
  desc,
  eq,
  opportunities,
  projects,
  visibilityObservations,
  type SignalDb,
} from '@signal/db';
import {
  computeClusteredVisibilityMetrics,
  normalizeSurfaceEvidence,
  reconcileAnswerWithApprovedFacts,
  runLocalModelProbe,
  type ApprovedCompanyFact,
} from '@signal/ai-visibility';
import { httpError, requirePermission } from './auth.js';
import { assertTenantNotSuspended } from './governance.js';
import { persistObservation } from './job-runtime.js';

export function registerAiVisibilityV21(
  app: FastifyInstance,
  deps: { db: SignalDb; fetchImpl?: typeof fetch },
) {
  const { db, fetchImpl } = deps;

  async function loadProject(tenantId: string, projectId: string) {
    const [p] = await db
      .select()
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.tenantId, tenantId)));
    if (!p) throw httpError(404, 'Project not found.');
    return p;
  }

  // 1. Prompt-clustered visibility, Share of Voice, and displayed-only citation metrics
  app.get('/api/projects/:projectId/visibility/clustered-metrics', async (req) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    const tenantId = req.tenantCtx.tenantId;
    const project = await loadProject(tenantId, projectId);

    const { source, engine } = req.query as { source?: string; engine?: string };
    const origin = source && ['live_observed', 'imported', 'demo_seed'].includes(source)
      ? source
      : project.dataOrigin === 'demo_seed'
        ? 'demo_seed'
        : 'live_observed';

    const conditions = [
      eq(visibilityObservations.tenantId, tenantId),
      eq(visibilityObservations.projectId, projectId),
      eq(visibilityObservations.dataOrigin, origin),
    ];
    if (engine?.trim()) {
      conditions.push(eq(visibilityObservations.engine, engine.trim()));
    }

    const rows = await db
      .select()
      .from(visibilityObservations)
      .where(and(...conditions))
      .orderBy(desc(visibilityObservations.observedAt))
      .limit(2000);

    const aiRows = rows.filter((r) => r.engine !== 'google_organic' && r.engine !== 'bing_organic');
    const summary = computeClusteredVisibilityMetrics(
      aiRows.map((r) => {
        const bd = (r.brandDetection ?? {}) as { competitorMentions?: Array<{ mentioned?: boolean }> };
        const compCount = Array.isArray(bd.competitorMentions)
          ? bd.competitorMentions.filter((c) => c?.mentioned).length
          : 0;
        const cites = Array.isArray(r.citations)
          ? (r.citations as Array<{ belongsToBrand?: boolean; role?: string }>)
          : [];
        return {
          query: r.query,
          mentioned: r.mentioned,
          competitorMentionsCount: compCount,
          citations: cites,
        };
      }),
    );

    return {
      projectId,
      evidenceOrigin: origin,
      engineFilter: engine?.trim() || 'all_ai_engines',
      ...summary,
    };
  });

  // 2. Approved-Fact Reconciliation against captured AI answers
  app.post('/api/projects/:projectId/visibility/reconcile-facts', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const tenantId = req.tenantCtx.tenantId;
    const project = await loadProject(tenantId, projectId);

    const body = (req.body ?? {}) as {
      observationId?: string;
      approvedFacts?: ApprovedCompanyFact[];
      openReviewTasks?: boolean;
    };
    const profileFacts = ((project.businessProfile as { approvedFacts?: ApprovedCompanyFact[] } | null)?.approvedFacts) ?? [];
    const facts = Array.isArray(body.approvedFacts) && body.approvedFacts.length > 0 ? body.approvedFacts : profileFacts;
    if (!facts.length) {
      throw httpError(400, 'Supply approvedFacts or save approved facts in the project business profile first.');
    }

    const targetRows = body.observationId
      ? await db
          .select()
          .from(visibilityObservations)
          .where(
            and(
              eq(visibilityObservations.tenantId, tenantId),
              eq(visibilityObservations.projectId, projectId),
              eq(visibilityObservations.id, body.observationId),
            ),
          )
      : await db
          .select()
          .from(visibilityObservations)
          .where(and(eq(visibilityObservations.tenantId, tenantId), eq(visibilityObservations.projectId, projectId)))
          .orderBy(desc(visibilityObservations.observedAt))
          .limit(50);

    const results: Array<{ observationId: string; engine: string; query: string; conflicts: ReturnType<typeof reconcileAnswerWithApprovedFacts> }> = [];
    let createdTasks = 0;

    for (const obs of targetRows) {
      const conflicts = reconcileAnswerWithApprovedFacts({
        answerText: obs.rawResponseText,
        brandName: project.name,
        brandAliases: project.brandAliases,
        approvedFacts: facts,
      });
      if (conflicts.length > 0) {
        await db
          .update(visibilityObservations)
          .set({ factConflicts: conflicts as unknown as Array<Record<string, unknown>> })
          .where(eq(visibilityObservations.id, obs.id));
        results.push({ observationId: obs.id, engine: obs.engine, query: obs.query, conflicts });

        if (body.openReviewTasks) {
          const oppId = `opp_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
          await db.insert(opportunities).values({
            id: oppId,
            tenantId,
            projectId,
            title: `AI factual conflict (${obs.engine}) · ${conflicts[0]!.factLabel}`,
            summary: conflicts.map((c) => c.reason).join(' '),
            category: 'ai_factual_conflict',
            priorityScore: 84,
            estimatedMonthlyValueCents: 0,
            evidenceStrength: 0.9,
            confidence: 0.85,
            effortLevel: 'low',
            riskLevel: 'low',
            targetQuery: obs.query,
            proposedSolution: 'Clarify authoritative source page markup and approved company documentation; do not publish external changes without human approval.',
            successCriteria: 'Subsequent observation on the same engine and query no longer contradicts the approved fact.',
            evidenceRefs: conflicts.map((c) => ({
              type: 'fact_conflict',
              ref: obs.id,
              detail: JSON.stringify({
                factId: c.factId,
                approvedValue: c.approvedValue,
                approvedRevision: c.approvedRevision,
                observedClaim: c.observedClaim,
                quotedSentence: c.quotedSentence,
                engine: obs.engine,
                providerVersion: obs.providerVersion,
              }),
            })),
            status: 'open',
            dataOrigin: 'derived',
          });
          createdTasks += 1;
        }
      }
    }

    return reply.send({
      inspectedObservations: targetRows.length,
      observationsWithConflicts: results.length,
      totalConflicts: results.reduce((s, r) => s + r.conflicts.length, 0),
      createdTasks,
      results,
    });
  });

  // 3. Record structured Query Fan-Outs & Shopping Surface states (not_exposed | empty | populated)
  app.post('/api/projects/:projectId/visibility/:observationId/surface-evidence', async (req) => {
    requirePermission(req, 'research:run');
    const { projectId, observationId } = req.params as { projectId: string; observationId: string };
    const tenantId = req.tenantCtx.tenantId;
    await loadProject(tenantId, projectId);

    const body = (req.body ?? {}) as {
      queryFanouts?: string[] | null;
      shoppingSurface?: string;
      shoppingItems?: Array<Record<string, unknown>> | null;
    };

    const fanoutState = normalizeSurfaceEvidence(body.queryFanouts);
    const shoppingState = normalizeSurfaceEvidence(body.shoppingItems, body.shoppingSurface);

    const [updated] = await db
      .update(visibilityObservations)
      .set({
        queryFanouts: { state: fanoutState.state, queries: fanoutState.items },
        shoppingResults: {
          state: shoppingState.state,
          surface: shoppingState.surface,
          items: shoppingState.items,
        },
      })
      .where(
        and(
          eq(visibilityObservations.id, observationId),
          eq(visibilityObservations.tenantId, tenantId),
          eq(visibilityObservations.projectId, projectId),
        ),
      )
      .returning({
        id: visibilityObservations.id,
        queryFanouts: visibilityObservations.queryFanouts,
        shoppingResults: visibilityObservations.shoppingResults,
      });

    if (!updated) throw httpError(404, 'Visibility observation not found.');
    return { observation: updated };
  });

  // 4. Local / OpenAI-Compatible Self-Hosted Model Probe (zero SaaS spend)
  app.post('/api/projects/:projectId/visibility/local-probe', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const tenantId = req.tenantCtx.tenantId;
    await assertTenantNotSuspended(db, tenantId);
    const project = await loadProject(tenantId, projectId);

    const body = (req.body ?? {}) as {
      query?: string;
      model?: string;
      baseUrl?: string;
      apiKey?: string;
      approvedFacts?: ApprovedCompanyFact[];
    };
    const query = (body.query ?? '').trim();
    const model = (body.model ?? '').trim();
    const baseUrl = (body.baseUrl ?? process.env.SIGNAL_LOCAL_MODEL_BASE_URL ?? '').trim();

    if (!query || !model || !baseUrl) {
      throw httpError(400, 'query, model, and baseUrl (or SIGNAL_LOCAL_MODEL_BASE_URL) are required.');
    }

    const profileFacts = ((project.businessProfile as { approvedFacts?: ApprovedCompanyFact[] } | null)?.approvedFacts) ?? [];
    const facts = Array.isArray(body.approvedFacts) && body.approvedFacts.length > 0 ? body.approvedFacts : profileFacts;

    const probed = await runLocalModelProbe({
      baseUrl,
      model,
      apiKey: body.apiKey,
      projectId,
      query,
      market: project.market,
      language: project.language,
      brandName: project.name,
      brandAliases: project.brandAliases,
      brandDomains: [project.primaryDomain, ...project.additionalDomains],
      competitors: project.competitors,
      approvedFacts: facts,
      fetchImpl,
    });

    const saved = await persistObservation(db, tenantId, projectId, probed.observation);
    if (probed.factConflicts.length > 0) {
      await db
        .update(visibilityObservations)
        .set({ factConflicts: probed.factConflicts as unknown as Array<Record<string, unknown>> })
        .where(eq(visibilityObservations.id, saved.id));
    }

    await db.insert(auditLogs).values({
      id: `aud_${crypto.randomUUID()}`,
      tenantId,
      actorId: req.tenantCtx.userId,
      action: 'visibility.local_probe_executed',
      resourceType: 'visibility_observation',
      resourceId: saved.id,
      metadata: { projectId, model: probed.returnedModel, costCents: 0, factConflicts: probed.factConflicts.length },
    });

    return reply.code(201).send({
      observation: { ...saved, factConflicts: probed.factConflicts },
      returnedModel: probed.returnedModel,
      factConflicts: probed.factConflicts,
    });
  });
}
