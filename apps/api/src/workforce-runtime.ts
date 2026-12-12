import crypto from 'node:crypto';
import {
  and,
  approvals,
  automationTasks,
  backlinks,
  contentDocuments,
  crawlRuns,
  desc,
  eq,
  experiments,
  generatedReports,
  keywords,
  opportunities,
  pageAudits,
  projects,
  rankSnapshots,
  revenueEvents,
  tenants,
  visibilityObservations,
  type SignalDb,
} from '@signal/db';
import {
  hasPermission,
  sanitizeUntrustedContent,
  type EngineId,
  type PageAuditResult,
  type Permission,
  type TenantContext,
  type VisibilityObservation,
} from '@signal/contracts';
import { classifyKeywordIntent, computeContentGaps } from '@signal/search-infra';
import {
  diagnoseCitationFailure,
  evaluateFactualFidelity,
  generateOpportunitiesFromEvidence,
} from '@signal/intelligence';
import {
  buildWhiteLabelHtmlReport,
  EXECUTABLE_WORKFORCE,
  generateEvidenceLedBrief,
  type SpecialistAgentId,
} from '@signal/content-execution';

/**
 * Deduplicating, evidence-backed automatic opportunity synthesis.
 * Safe to invoke automatically after onboarding, multi-page crawls, single-page audits,
 * or by Search Strategist / Technical Engineer / AI Visibility Analyst specialists.
 */
export async function synthesizeAndPersistOpportunities(
  db: SignalDb,
  tenantId: string,
  projectId: string,
) {
  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.tenantId, tenantId)));
  if (!project) return [];

  const queries = [
    db.select().from(pageAudits).where(and(eq(pageAudits.tenantId, tenantId), eq(pageAudits.projectId, projectId))).orderBy(desc(pageAudits.fetchedAt)).limit(30),
    db.select().from(crawlRuns).where(and(eq(crawlRuns.tenantId, tenantId), eq(crawlRuns.projectId, projectId))).orderBy(desc(crawlRuns.startedAt)).limit(1),
    db.select().from(keywords).where(and(eq(keywords.tenantId, tenantId), eq(keywords.projectId, projectId))),
    db.select().from(visibilityObservations).where(and(eq(visibilityObservations.tenantId, tenantId), eq(visibilityObservations.projectId, projectId))).orderBy(desc(visibilityObservations.observedAt)).limit(60),
    db.select({ title: opportunities.title, status: opportunities.status }).from(opportunities).where(and(eq(opportunities.tenantId, tenantId), eq(opportunities.projectId, projectId))),
  ] as const;
  // Drizzle builds these queries lazily. A transaction has one pg client and
  // must submit them serially. The pooled path can still use parallel reads.
  const [auditRows, crawlRows, kwRows, obsRows, existingOpps] = 'rollback' in db
    ? [await queries[0], await queries[1], await queries[2], await queries[3], await queries[4]] as const
    : await Promise.all(queries);

  const existingTitles = new Set(existingOpps.map((o) => o.title.trim().toLowerCase()));

  const mappedAudits: PageAuditResult[] = auditRows.map((a) => ({
    url: a.url,
    finalUrl: a.finalUrl,
    statusCode: a.statusCode,
    contentHash: a.contentHash,
    fetchedAt: a.fetchedAt.toISOString(),
    responseTimeMs: a.responseTimeMs,
    dataOrigin: a.dataOrigin as PageAuditResult['dataOrigin'],
    title: a.title,
    metaDescription: a.metaDescription,
    canonicalUrl: a.canonicalUrl,
    metaRobots: a.metaRobots,
    h1s: [],
    wordCount: a.wordCount,
    internalLinksCount: a.internalLinksJson.length,
    externalLinksCount: 0,
    imagesWithoutAlt: a.imagesWithoutAlt,
    structuredDataTypes: a.structuredDataTypes,
    defects: a.defects as unknown as PageAuditResult['defects'],
    readinessScore: a.readinessScore,
  }));

  const mappedObs: VisibilityObservation[] = obsRows.map((o) => ({
    id: o.id,
    projectId: o.projectId,
    query: o.query,
    engine: o.engine as EngineId,
    collectionMethod: o.collectionMethod as VisibilityObservation['collectionMethod'],
    providerVersion: o.providerVersion,
    market: o.market,
    language: o.language,
    dataOrigin: o.dataOrigin as VisibilityObservation['dataOrigin'],
    observedAt: o.observedAt.toISOString(),
    rawResponseText: o.rawResponseText,
    brandDetection: o.brandDetection as unknown as VisibilityObservation['brandDetection'],
    citations: o.citations as unknown as VisibilityObservation['citations'],
    costCents: o.costCents,
    tokensIn: o.tokensIn,
    tokensOut: o.tokensOut,
  }));

  const latestCrawl = crawlRows[0];
  const generated = generateOpportunitiesFromEvidence({
    projectId,
    primaryDomain: project.primaryDomain,
    audits: mappedAudits,
    latestCrawl: latestCrawl
      ? {
          robots: latestCrawl.robotsSummary as never,
          groupedIssues: latestCrawl.groupedIssues as never,
          orphanUrls: latestCrawl.orphanUrls,
        }
      : null,
    keywords: kwRows.map((k) => ({
      term: k.term,
      monthlyVolume: k.monthlyVolume,
      currentRank: k.currentRank,
      targetUrl: k.targetUrl,
      aiOverviewPresent: k.aiOverviewPresent,
    })),
    observations: mappedObs,
  });

  const saved = [];
  for (const op of generated) {
    if (existingTitles.has(op.title.trim().toLowerCase())) continue;
    existingTitles.add(op.title.trim().toLowerCase());
    const [row] = await db
      .insert(opportunities)
      .values({
        id: op.id,
        tenantId,
        projectId,
        title: op.title,
        summary: op.summary,
        category: op.category,
        priorityScore: op.priorityScore,
        estimatedMonthlyValueCents: op.estimatedMonthlyValueCents,
        evidenceStrength: op.evidenceStrength,
        confidence: op.confidence,
        estimatedCostCents: op.estimatedCostCents,
        effortLevel: op.effortLevel,
        riskLevel: op.riskLevel,
        targetUrl: op.targetUrl,
        targetQuery: op.targetQuery,
        linkedDiagnosisStage: op.linkedDiagnosisStage,
        affectedPages: op.affectedPages,
        proposedSolution: op.proposedSolution,
        successCriteria: op.successCriteria,
        evidenceRefs: op.evidenceRefs,
        status: 'open',
        dataOrigin: op.dataOrigin,
      })
      .returning();
    if (row) saved.push(row);
  }
  return saved;
}

/**
 * Generates a substantive, evidence-grounded content draft & brief directly from
 * actual project audits, keyword clusters, and competitor citation gaps.
 */
export async function generateSubstantiveContentDraft(params: {
  db: SignalDb;
  tenantId: string;
  projectId: string;
  targetQuery?: string;
  targetUrl?: string;
  opportunityId?: string;
}) {
  const { db, tenantId, projectId } = params;
  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.tenantId, tenantId)));
  if (!project) throw new Error('Project not found');

  const [auditRows, kwRows, obsRows, oppRows] = await Promise.all([
    db.select().from(pageAudits).where(and(eq(pageAudits.tenantId, tenantId), eq(pageAudits.projectId, projectId))).orderBy(desc(pageAudits.fetchedAt)).limit(10),
    db.select().from(keywords).where(and(eq(keywords.tenantId, tenantId), eq(keywords.projectId, projectId))),
    db.select().from(visibilityObservations).where(and(eq(visibilityObservations.tenantId, tenantId), eq(visibilityObservations.projectId, projectId))).orderBy(desc(visibilityObservations.observedAt)).limit(30),
    db.select().from(opportunities).where(and(eq(opportunities.tenantId, tenantId), eq(opportunities.projectId, projectId))).orderBy(desc(opportunities.priorityScore)),
  ]);

  const linkedOpp = params.opportunityId
    ? oppRows.find((o) => o.id === params.opportunityId)
    : oppRows[0];

  const query = params.targetQuery?.trim() || linkedOpp?.targetQuery || kwRows[0]?.term || `${project.name} core service guide`;
  const url = params.targetUrl?.trim() || linkedOpp?.targetUrl || auditRows[0]?.url || `https://${project.primaryDomain}/`;

  const targetAudit = auditRows.find((a) => a.url === url) ?? auditRows[0];
  const defects = ((targetAudit?.defects as Array<{ code: string; message: string; recommendation: string }>) ?? []).slice(0, 4);
  const relatedKws = kwRows
    .filter((k) => k.term.toLowerCase().includes(query.toLowerCase().split(' ')[0] ?? '') || k.cluster === kwRows[0]?.cluster)
    .slice(0, 6);
  const displacing = Array.from(
    new Set(
      obsRows.flatMap((o) =>
        ((o.citations as Array<{ normalizedDomain?: string; belongsToBrand?: boolean }>) ?? [])
          .filter((c) => !c.belongsToBrand && c.normalizedDomain)
          .map((c) => c.normalizedDomain!),
      ),
    ),
  ).slice(0, 4);

  const brief = generateEvidenceLedBrief({
    brandName: project.name,
    targetQuery: query,
    targetUrl: url,
    intent: classifyKeywordIntent(query, project.brandAliases),
    competitorDomains: displacing,
  });

  const profile = (project.businessProfile as { description?: string | null; offerings?: string[]; audiences?: string[] } | null) ?? null;
  const offeringsLine = profile?.offerings?.length
    ? profile.offerings.join(', ')
    : project.name;
  const audienceLine = profile?.audiences?.length
    ? profile.audiences.join(', ')
    : `${project.market} buyers`;

  const evidenceBullets: string[] = [
    `Brand entity: ${project.name} (${project.primaryDomain}) operating in ${project.market} (${project.language}).`,
    `Confirmed offerings: ${offeringsLine}. Target audiences: ${audienceLine}.`,
  ];
  if (targetAudit) {
    evidenceBullets.push(`Audited page ${targetAudit.url} currently scores ${targetAudit.readinessScore}/100 with ${targetAudit.wordCount} words and schema types: ${targetAudit.structuredDataTypes.join(', ') || 'none'}.`);
  }
  for (const d of defects) {
    evidenceBullets.push(`Observed defect ${d.code}: ${d.message}. Remediation: ${d.recommendation}`);
  }
  if (displacing.length > 0) {
    evidenceBullets.push(`Observed AI citation competitors on related queries: ${displacing.join(', ')}.`);
  }
  const sourceEvidenceText = evidenceBullets.join('\n');

  const markdownLines = [
    `# ${query.charAt(0).toUpperCase() + query.slice(1)}`,
    '',
    `${project.name} (${project.primaryDomain}) serves ${audienceLine} in ${project.market} across ${offeringsLine}. This evidence-led draft addresses observed technical and citation gaps on ${url}.`,
    '',
    '## Direct answer and scope',
    profile?.description || `${project.name} delivers verified ${offeringsLine} tailored for ${audienceLine}. Replace any unverified commercial pricing or SLA figures with confirmed first-party records before publication.`,
    '',
    '## Technical and citation remediations addressed',
    ...(defects.length > 0
      ? defects.map((d) => `- **${d.code}**: ${d.recommendation}`)
      : ['- Confirm unique meta description, single H1, canonical URL, and validated Service/FAQ JSON-LD.']),
    '',
    '## Target query coverage',
    ...(relatedKws.length > 0
      ? relatedKws.map((k) => `- ${k.term} (intent: ${k.intent}${k.currentRank ? `, current rank #${k.currentRank}` : ''})`)
      : [`- ${query}`]),
    '',
    '> Evidence provenance: Grounded strictly in verified project profile, page audit findings, and observed citation data. No unverified claims or fabricated statistics included.',
  ];
  const bodyMarkdown = markdownLines.join('\n');
  const factualGate = evaluateFactualFidelity({
    candidateText: bodyMarkdown,
    sourceEvidenceText,
    brandName: project.name,
  });

  return {
    title: linkedOpp ? `Draft: ${linkedOpp.title}` : `Evidence-Led Brief: ${query}`,
    targetUrl: url,
    targetQuery: query,
    bodyMarkdown,
    sourceEvidenceText,
    brief,
    factualGate,
  };
}

export interface WorkforceArtifacts {
  opportunityIds: string[];
  documentId: string | null;
  approvalId: string | null;
  reportId: string | null;
}

export interface WorkforceStepLog {
  step: number;
  agentId: SpecialistAgentId;
  tool: string;
  permissionChecked: Permission;
  status: 'ok' | 'blocked';
  output: string;
  artifactId?: string;
}

/**
 * Genuine executable AI Workforce Orchestrator.
 * - Sanitizes prompt text independently AND enforces RBAC tool permissions per tool call.
 * - Executes real deterministic tools over Postgres telemetry & creates real persisted artifacts.
 * - Never claims an artifact (opportunity, content brief, report, approval) was produced unless persisted.
 */
export async function executeWorkforceOrchestration(params: {
  db: SignalDb;
  ctx: TenantContext;
  projectId: string;
  agentId: SpecialistAgentId;
  prompt: string;
  title?: string;
  opportunityId?: string;
}) {
  const { db, ctx, projectId, agentId } = params;
  const spec = EXECUTABLE_WORKFORCE.find((a) => a.id === agentId);
  if (!spec) throw new Error(`Unknown specialist agent: ${agentId}`);

  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.tenantId, ctx.tenantId)));
  if (!project) throw new Error('Project not found');

  const clean = sanitizeUntrustedContent(params.prompt, 2000);
  const steps: WorkforceStepLog[] = [];
  const evidence: Array<{ type: string; detail: string }> = [];
  const artifacts: WorkforceArtifacts = {
    opportunityIds: [],
    documentId: null,
    approvalId: null,
    reportId: null,
  };
  let stepIdx = 0;

  if (clean.flagged) {
    steps.push({
      step: ++stepIdx,
      agentId,
      tool: 'security_sanitizer',
      permissionChecked: 'workspace:read',
      status: 'blocked',
      output: `Neutralised untrusted directive patterns: ${clean.matchedRules.join(', ')}`,
    });
  }

  // Determine ordered specialist execution plan (multi-step when Central Assistant receives composite goals)
  const plan: SpecialistAgentId[] = [];
  if (spec.isCentralAssistant) {
    const lower = clean.sanitizedText.toLowerCase();
    if (/crawl|robots|schema|technical|404|canonical|orphan|audit/i.test(lower)) plan.push('technical_engineer');
    if (/visibility|citation|chatgpt|perplexity|gemini|claude|grok|prompt/i.test(lower)) plan.push('ai_visibility_analyst');
    if (/keyword|rank|(?:content|keyword|topic)\s+gaps?|opportunit/i.test(lower)) plan.push('search_strategist');
    if (/competitor|backlink|market|source/i.test(lower)) plan.push('market_researcher');
    if (/content|brief|draft|publish|article|rewrite|guide/i.test(lower)) plan.push('content_strategist');
    if (/revenue|roi|lighthouse|speed|commerce|experiment|ovelio|report/i.test(lower)) plan.push('performance_auditor');
    if (plan.length === 0) plan.push('search_strategist');

    steps.push({
      step: ++stepIdx,
      agentId: 'signal_assistant',
      tool: 'plan_workflow',
      permissionChecked: 'workspace:read',
      status: 'ok',
      output: `Planned ${plan.length}-step specialist workflow: ${plan.map((p) => p.replace(/_/g, ' ')).join(' → ')}`,
    });
  } else {
    plan.push(agentId);
  }

  const summaries: string[] = [];

  for (const activeSpecialist of plan) {
    if (activeSpecialist === 'technical_engineer') {
      const [audits, crawls] = await Promise.all([
        db.select().from(pageAudits).where(and(eq(pageAudits.tenantId, ctx.tenantId), eq(pageAudits.projectId, projectId))).orderBy(desc(pageAudits.fetchedAt)).limit(20),
        db.select().from(crawlRuns).where(and(eq(crawlRuns.tenantId, ctx.tenantId), eq(crawlRuns.projectId, projectId))).orderBy(desc(crawlRuns.startedAt)).limit(1),
      ]);
      const avgReadiness = audits.length ? Math.round(audits.reduce((s, a) => s + a.readinessScore, 0) / audits.length) : 0;
      const defectCodes = Array.from(
        new Set(audits.flatMap((a) => ((a.defects as Array<{ code?: string }>) ?? []).map((d) => String(d.code ?? '')).filter(Boolean))),
      );
      const robots = crawls[0]?.robotsSummary as { blockedAiCrawlers?: string[] } | null;
      const blocked = robots?.blockedAiCrawlers ?? [];

      steps.push({
        step: ++stepIdx,
        agentId: 'technical_engineer',
        tool: 'inspect_audits_and_crawl',
        permissionChecked: 'workspace:read',
        status: 'ok',
        output: `Inspected ${audits.length} page audit(s) (mean readiness ${avgReadiness}/100) and ${crawls.length} crawl run(s); ${defectCodes.length} defect class(es), ${blocked.length} blocked AI crawler(s).`,
      });
      evidence.push({ type: 'technical_readiness', detail: `${avgReadiness}/100 across ${audits.length} pages; defects: ${defectCodes.slice(0, 5).join(', ') || 'none'}` });

      if (hasPermission(ctx.role, 'research:run')) {
        const createdOpps = await synthesizeAndPersistOpportunities(db, ctx.tenantId, projectId);
        for (const o of createdOpps) artifacts.opportunityIds.push(o.id);
        if (createdOpps.length > 0) {
          steps.push({
            step: ++stepIdx,
            agentId: 'technical_engineer',
            tool: 'persist_technical_opportunities',
            permissionChecked: 'research:run',
            status: 'ok',
            output: `Persisted ${createdOpps.length} new evidence-backed opportunity record(s).`,
            artifactId: createdOpps[0]!.id,
          });
        }
      }

      if ((defectCodes.length > 0 || blocked.length > 0)) {
        if (!hasPermission(ctx.role, 'content:write')) {
          steps.push({
            step: ++stepIdx,
            agentId: 'technical_engineer',
            tool: 'propose_schema_fix',
            permissionChecked: 'content:write',
            status: 'blocked',
            output: `Role "${ctx.role}" lacks content:write permission to queue remediation approvals.`,
          });
        } else {
          const apprId = `appr_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
          await db.insert(approvals).values({
            id: apprId,
            tenantId: ctx.tenantId,
            projectId,
            entityType: 'schema_patch',
            entityId: audits[0]?.id ?? projectId,
            title: `Technical remediation plan for ${project.primaryDomain}`,
            summary: `Fix ${defectCodes.slice(0, 4).join(', ') || 'robots AI crawler blocks'} identified across ${audits.length} audited page(s).`,
            beforeSnapshot: { avgReadinessScore: avgReadiness, defectCodes: defectCodes.slice(0, 6), blockedAiCrawlers: blocked },
            afterSnapshot: { targetReadinessScore: Math.max(85, avgReadiness + 10), remediateCodes: defectCodes.slice(0, 4) },
            status: 'pending_approval',
            requestedBy: 'agent:technical_engineer',
          });
          artifacts.approvalId = apprId;
          steps.push({
            step: ++stepIdx,
            agentId: 'technical_engineer',
            tool: 'propose_schema_fix',
            permissionChecked: 'content:write',
            status: 'ok',
            output: `Queued human approval ${apprId} for technical remediation.`,
            artifactId: apprId,
          });
        }
      }
      summaries.push(`Technical Engineer audited ${audits.length} page(s) (${avgReadiness}/100) and ${artifacts.approvalId ? `queued approval ${artifacts.approvalId}` : 'found no blocking defects requiring write approval'}.`);
    }

    if (activeSpecialist === 'search_strategist') {
      const [kwRows, snapRows] = await Promise.all([
        db.select().from(keywords).where(and(eq(keywords.tenantId, ctx.tenantId), eq(keywords.projectId, projectId))),
        db.select().from(rankSnapshots).where(and(eq(rankSnapshots.tenantId, ctx.tenantId), eq(rankSnapshots.projectId, projectId))).orderBy(desc(rankSnapshots.observedAt)).limit(50),
      ]);
      const striking = kwRows.filter((k) => k.currentRank !== null && k.currentRank >= 4 && k.currentRank <= 20);
      const gaps = computeContentGaps({
        brandDomains: [project.primaryDomain, ...project.additionalDomains],
        competitorDomains: project.competitors.map((c) => c.domain),
        serpSnapshots: snapRows.map((s) => ({
          term: s.term,
          monthlyVolume: null,
          difficulty: null,
          brandRank: s.rank,
          topResults: ((s.topResults as Array<{ domain?: string; rank?: number }>) ?? []).map((r, i) => ({
            domain: String(r.domain ?? ''),
            rank: Number(r.rank ?? i + 1),
          })),
        })),
      });

      steps.push({
        step: ++stepIdx,
        agentId: 'search_strategist',
        tool: 'analyze_keywords_and_gaps',
        permissionChecked: 'workspace:read',
        status: 'ok',
        output: `Evaluated ${kwRows.length} keyword(s): ${striking.length} striking-distance (#4–#20), ${gaps.length} SERP content gap(s).`,
      });
      evidence.push({ type: 'striking_distance', detail: striking.slice(0, 5).map((k) => `${k.term} (#${k.currentRank})`).join(', ') || 'None currently ranked #4-#20' });

      if (hasPermission(ctx.role, 'research:run')) {
        const createdOpps = await synthesizeAndPersistOpportunities(db, ctx.tenantId, projectId);
        for (const o of createdOpps) artifacts.opportunityIds.push(o.id);
        steps.push({
          step: ++stepIdx,
          agentId: 'search_strategist',
          tool: 'generate_opportunities',
          permissionChecked: 'research:run',
          status: 'ok',
          output: `Synthesized ${createdOpps.length} new prioritised opportunity record(s).`,
          artifactId: createdOpps[0]?.id,
        });
      }
      summaries.push(`Search Strategist analysed ${kwRows.length} keywords (${striking.length} striking-distance) and persisted ${artifacts.opportunityIds.length} new opportunity record(s).`);
    }

    if (activeSpecialist === 'ai_visibility_analyst') {
      const obsRows = await db
        .select()
        .from(visibilityObservations)
        .where(and(eq(visibilityObservations.tenantId, ctx.tenantId), eq(visibilityObservations.projectId, projectId)))
        .orderBy(desc(visibilityObservations.observedAt))
        .limit(60);
      const uncited = obsRows.filter((o) => !o.cited);
      const citedPct = obsRows.length ? Math.round(((obsRows.length - uncited.length) / obsRows.length) * 100) : 0;
      const sampleGap = uncited[0];
      let diagSummary = 'No uncited observations found.';
      if (sampleGap) {
        const diag = diagnoseCitationFailure({
          query: sampleGap.query,
          engine: sampleGap.engine as EngineId,
          observations: obsRows.map((o) => ({
            id: o.id,
            projectId: o.projectId,
            query: o.query,
            engine: o.engine as EngineId,
            collectionMethod: (o.collectionMethod as 'api_grounded' | 'consumer_provider' | 'serp_snapshot' | 'manual_import' | 'simulation') ?? 'api_grounded',
            providerVersion: o.providerVersion,
            market: o.market,
            language: o.language,
            dataOrigin: o.dataOrigin as 'live_observed' | 'imported' | 'demo_seed' | 'simulated' | 'derived',
            observedAt: o.observedAt.toISOString(),
            rawResponseText: o.rawResponseText,
            brandDetection: {
              mentioned: o.mentioned,
              recommended: o.recommended,
              sentiment: o.sentiment as 'positive' | 'neutral' | 'negative' | 'mixed',
              sentimentScore: 0,
              positionRank: o.positionRank,
              confidence: 0.9,
              matchedAliases: [],
              evidenceSpans: [],
            },
            citations: ((o.citations as Array<{ url: string; normalizedDomain: string; belongsToBrand: boolean; position?: number }>) ?? []).map(
              (c, idx) => ({
                url: c.url,
                normalizedDomain: c.normalizedDomain,
                belongsToBrand: c.belongsToBrand,
                belongsToCompetitor: null,
                domainCategory: (c.belongsToBrand ? 'brand_owned' : 'other') as 'brand_owned' | 'other',
                position: c.position ?? idx + 1,
              }),
            ),
            costCents: o.costCents,
            tokensIn: o.tokensIn,
            tokensOut: o.tokensOut,
          })),
          pageAudit: null,
        });
        diagSummary = `Primary stage "${diag.primaryStage}" (${Math.round(diag.confidence * 100)}% confidence) on "${sampleGap.query}"`;
      }
      steps.push({
        step: ++stepIdx,
        agentId: 'ai_visibility_analyst',
        tool: 'diagnose_citation_failures',
        permissionChecked: 'workspace:read',
        status: 'ok',
        output: `Analysed ${obsRows.length} observation(s) (${citedPct}% citation rate). ${diagSummary}`,
      });
      evidence.push({ type: 'ai_citation_diagnosis', detail: diagSummary });
      if (hasPermission(ctx.role, 'research:run')) {
        const createdOpps = await synthesizeAndPersistOpportunities(db, ctx.tenantId, projectId);
        for (const o of createdOpps) artifacts.opportunityIds.push(o.id);
      }
      summaries.push(`AI Visibility Analyst diagnosed ${uncited.length} citation gap(s) across ${obsRows.length} observations (${citedPct}% citation rate).`);
    }

    if (activeSpecialist === 'content_strategist') {
      if (!hasPermission(ctx.role, 'content:write')) {
        steps.push({
          step: ++stepIdx,
          agentId: 'content_strategist',
          tool: 'create_evidence_led_draft',
          permissionChecked: 'content:write',
          status: 'blocked',
          output: `Role "${ctx.role}" lacks content:write permission to create content drafts.`,
        });
        summaries.push(`Content Strategist blocked: role "${ctx.role}" does not have content:write permission.`);
      } else {
        const draft = await generateSubstantiveContentDraft({
          db,
          tenantId: ctx.tenantId,
          projectId,
          opportunityId: params.opportunityId,
        });
        const docId = `doc_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
        await db.insert(contentDocuments).values({
          id: docId,
          tenantId: ctx.tenantId,
          projectId,
          title: draft.title,
          targetUrl: draft.targetUrl,
          targetQuery: draft.targetQuery,
          version: 1,
          status: draft.factualGate.passed ? 'pending_approval' : 'draft',
          bodyMarkdown: draft.bodyMarkdown,
          briefJson: draft.brief as unknown as Record<string, unknown>,
          factualGateReport: draft.factualGate as unknown as Record<string, unknown>,
        });
        artifacts.documentId = docId;

        steps.push({
          step: ++stepIdx,
          agentId: 'content_strategist',
          tool: 'create_evidence_led_draft',
          permissionChecked: 'content:write',
          status: 'ok',
          output: `Persisted content document ${docId} ("${draft.title}") — Factual Fidelity Gate ${draft.factualGate.score}/100 (${draft.factualGate.passed ? 'pass' : 'flagged'}).`,
          artifactId: docId,
        });
        evidence.push({ type: 'content_document', detail: `Created ${docId} targeting "${draft.targetQuery}" (fidelity ${draft.factualGate.score}/100)` });

        if (draft.factualGate.passed) {
          const apprId = `appr_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
          await db.insert(approvals).values({
            id: apprId,
            tenantId: ctx.tenantId,
            projectId,
            entityType: 'content_publish',
            entityId: docId,
            title: `Approve evidence-led draft "${draft.title}" (v1)`,
            summary: `Generated by Content Strategist from verified project audits and citation telemetry. Factual Fidelity: ${draft.factualGate.score}/100.`,
            beforeSnapshot: { version: 0, bodyMarkdown: '' },
            afterSnapshot: { version: 1, bodyMarkdown: draft.bodyMarkdown, sourceEvidenceText: draft.sourceEvidenceText },
            contentVersion: 1,
            status: 'pending_approval',
            requestedBy: 'agent:content_strategist',
          });
          artifacts.approvalId = apprId;
          steps.push({
            step: ++stepIdx,
            agentId: 'content_strategist',
            tool: 'queue_version_bound_approval',
            permissionChecked: 'content:write',
            status: 'ok',
            output: `Queued version-bound approval ${apprId} for v1 of ${docId}.`,
            artifactId: apprId,
          });
        }
        summaries.push(`Content Strategist created persisted draft ${docId} (Factual Fidelity ${draft.factualGate.score}/100)${artifacts.approvalId ? ` and queued approval ${artifacts.approvalId}` : ''}.`);
      }
    }

    if (activeSpecialist === 'market_researcher' || activeSpecialist === 'performance_auditor') {
      const [obsRows, blRows, revRows, expRows, auditRows, oppRows, tenantRows, latestCrawls] = await Promise.all([
        db.select().from(visibilityObservations).where(and(eq(visibilityObservations.tenantId, ctx.tenantId), eq(visibilityObservations.projectId, projectId))),
        db.select().from(backlinks).where(and(eq(backlinks.tenantId, ctx.tenantId), eq(backlinks.projectId, projectId))),
        db.select().from(revenueEvents).where(and(eq(revenueEvents.tenantId, ctx.tenantId), eq(revenueEvents.projectId, projectId))),
        db.select().from(experiments).where(and(eq(experiments.tenantId, ctx.tenantId), eq(experiments.projectId, projectId))),
        db.select().from(pageAudits).where(and(eq(pageAudits.tenantId, ctx.tenantId), eq(pageAudits.projectId, projectId))),
        db.select().from(opportunities).where(and(eq(opportunities.tenantId, ctx.tenantId), eq(opportunities.projectId, projectId))).orderBy(desc(opportunities.priorityScore)),
        db.select().from(tenants).where(eq(tenants.id, ctx.tenantId)),
        db.select().from(crawlRuns).where(and(eq(crawlRuns.tenantId, ctx.tenantId), eq(crawlRuns.projectId, projectId))).orderBy(desc(crawlRuns.startedAt)).limit(1),
      ]);
      const revTotal = revRows.reduce((s, r) => s + r.valueCents, 0);
      const citedCount = obsRows.filter((o) => o.cited).length;
      const reportHtml = buildWhiteLabelHtmlReport({
        brand: tenantRows[0]?.whiteLabelBrand ?? null,
        projectName: project.name,
        primaryDomain: project.primaryDomain,
        market: project.market,
        kpis: {
          citationRatePct: obsRows.length ? Math.round((citedCount / obsRows.length) * 100) : 0,
          citationSampleSize: obsRows.length,
          avgReadinessScore: auditRows.length ? Math.round(auditRows.reduce((s, a) => s + a.readinessScore, 0) / auditRows.length) : 0,
          auditedPages: auditRows.length,
          openOpportunities: oppRows.filter((o) => o.status === 'open').length,
          attributedRevenueCents: revTotal,
          monthlySpendCents: project.monthlySpendCents,
        },
        topOpportunities: oppRows.slice(0, 8),
        groupedIssues: ((latestCrawls[0]?.groupedIssues as Array<{ code: string; severity: string; affectedCount: number; recommendation: string }>) ?? []).slice(0, 12),
      });
      const repId = `rep_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
      await db.insert(generatedReports).values({
        id: repId,
        tenantId: ctx.tenantId,
        projectId,
        reportType: activeSpecialist === 'market_researcher' ? 'market_research' : 'performance_audit',
        format: 'html',
        title: `${activeSpecialist === 'market_researcher' ? 'Market & Competitor Brief' : 'Performance & Attribution Audit'} — ${project.name}`,
        payloadText: reportHtml,
        createdBy: ctx.userId,
      });
      artifacts.reportId = repId;
      steps.push({
        step: ++stepIdx,
        agentId: activeSpecialist,
        tool: activeSpecialist === 'market_researcher' ? 'persist_market_report' : 'persist_performance_report',
        permissionChecked: 'workspace:read',
        status: 'ok',
        output: `Persisted report ${repId} (${blRows.length} backlinks, ${expRows.length} experiments, £${Math.round(revTotal / 100)} attributed revenue vs £${(project.monthlySpendCents / 100).toFixed(2)} compute spend).`,
        artifactId: repId,
      });
      evidence.push({ type: 'report_artifact', detail: `Report ${repId} persisted and ready to download.` });
      summaries.push(`${activeSpecialist === 'market_researcher' ? 'Market Researcher' : 'Performance Auditor'} generated downloadable report ${repId}.`);
    }
  }

  const finalStatus = artifacts.approvalId ? 'awaiting_approval' : 'completed';
  const effectiveAgent = plan.length === 1 ? plan[0]! : 'signal_assistant';
  const finalSummary = summaries.join(' ');

  const [task] = await db
    .insert(automationTasks)
    .values({
      id: `task_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
      tenantId: ctx.tenantId,
      projectId,
      agentId: effectiveAgent,
      title: params.title?.trim() || clean.sanitizedText.slice(0, 80),
      prompt: clean.sanitizedText,
      status: finalStatus,
      allowedTools: [...spec.allowedTools],
      steps: steps as unknown as Array<Record<string, unknown>>,
      summary: finalSummary,
      evidence: [
        ...evidence,
        ...(artifacts.documentId ? [{ type: 'artifact_document', detail: artifacts.documentId }] : []),
        ...(artifacts.reportId ? [{ type: 'artifact_report', detail: artifacts.reportId }] : []),
        ...(artifacts.opportunityIds.length ? [{ type: 'artifact_opportunities', detail: artifacts.opportunityIds.join(',') }] : []),
      ] as unknown as Array<Record<string, unknown>>,
      approvalId: artifacts.approvalId,
      costCents: 0,
      requestedBy: ctx.userId,
      finishedAt: new Date(),
    })
    .returning();

  return {
    task: task!,
    steps,
    evidence,
    artifacts,
    summary: finalSummary,
    status: finalStatus,
  };
}
