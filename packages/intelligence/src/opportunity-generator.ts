import crypto from 'node:crypto';
import type { DiagnosisStage, EngineId, Opportunity, PageAuditResult, VisibilityObservation } from '@ownvero-rank/contracts';
import type { GroupedCrawlIssue, RobotsPolicySummary } from '@ownvero-rank/search-infra';
import { diagnoseCitationFailure } from './citation-diagnosis.js';
import { scoreOpportunity } from './opportunity-engine.js';

/**
 * Automatically generates evidence-backed, prioritised opportunities from
 * website audits, multi-page crawls, robots AI-bot blocks, keyword rankings,
 * and AI visibility citation gaps.
 */

export interface RichOpportunity extends Opportunity {
  affectedPages: string[];
  proposedSolution: string;
  successCriteria: string;
  evidenceRefs: Array<{ type: string; ref: string; detail: string }>;
}

export interface OpportunityGenerationInput {
  projectId: string;
  primaryDomain: string;
  audits: ReadonlyArray<PageAuditResult & { auditId?: string }>;
  latestCrawl?: {
    robots?: RobotsPolicySummary | null;
    groupedIssues?: ReadonlyArray<GroupedCrawlIssue>;
    orphanUrls?: readonly string[];
    internalLinkOpportunities?: ReadonlyArray<{
      sourceUrl: string;
      targetUrl: string;
      suggestedAnchorText: string;
      sharedTopics: string[];
      targetInboundCount: number;
      evidence: string;
    }>;
  } | null;
  keywords: ReadonlyArray<{
    term: string;
    monthlyVolume: number | null;
    currentRank: number | null;
    targetUrl: string | null;
    aiOverviewPresent: boolean;
    dataOrigin?: Opportunity['dataOrigin'];
  }>;
  observations: ReadonlyArray<VisibilityObservation>;
}

export function generateOpportunitiesFromEvidence(
  input: OpportunityGenerationInput,
): RichOpportunity[] {
  const results: RichOpportunity[] = [];
  const seenKeys = new Set<string>();

  const pushUnique = (
    dedupKey: string,
    scored: Opportunity,
    extra: {
      affectedPages: string[];
      proposedSolution: string;
      successCriteria: string;
      evidenceRefs: Array<{ type: string; ref: string; detail: string }>;
    },
  ) => {
    if (seenKeys.has(dedupKey)) return;
    seenKeys.add(dedupKey);
    results.push({ ...scored, ...extra });
  };

  // 1. Robots.txt blocking AI search indexing crawlers
  const blockedSearchBots = (input.latestCrawl?.robots?.blockedAiCrawlers ?? []).filter((b) =>
    ['OAI-SearchBot', 'PerplexityBot', 'Claude-SearchBot'].includes(b),
  );
  if (blockedSearchBots.length > 0) {
    const scored = scoreOpportunity({
      id: `opp_${crypto.randomUUID().slice(0, 10)}`,
      projectId: input.projectId,
      title: `Unblock AI search indexing crawlers in robots.txt (${blockedSearchBots.join(', ')})`,
      summary: `robots.txt currently disallows ${blockedSearchBots.join(', ')}, preventing live citation indexing while keeping training-bot opt-outs independent. Monetary impact unknown until revenue telemetry is connected.`,
      category: 'technical_seo',
      estimatedMonthlyValueCents: 0,
      evidenceStrength: 0.96,
      confidence: 0.92,
      estimatedCostCents: 0,
      effortLevel: 'low',
      riskLevel: 'low',
      targetUrl: `https://${input.primaryDomain}/robots.txt`,
      linkedDiagnosisStage: 'discovery_blocked',
      dataOrigin: 'live_observed',
    });
    pushUnique('robots_ai_search_block', scored, {
      affectedPages: [`https://${input.primaryDomain}/robots.txt`],
      proposedSolution: `Allow User-agent: ${blockedSearchBots.join(', ')} on public content routes while preserving Disallow rules on admin/private paths and any opted-out training bots.`,
      successCriteria: 'Next scheduled site crawl reports 0 blocked AI search crawlers and verified 200 hits in AI crawler logs within 7 days.',
      evidenceRefs: [{ type: 'robots', ref: `https://${input.primaryDomain}/robots.txt`, detail: `Blocked: ${blockedSearchBots.join(', ')}` }],
    });
  }

  // 2. Grouped critical/high website crawl issues
  const groupedIssues = input.latestCrawl?.groupedIssues ?? [];
  for (const issue of groupedIssues.filter((i) => i.severity === 'critical' || i.severity === 'high').slice(0, 4)) {
    if (issue.code === 'ROBOTS_BLOCKS_AI_SEARCH_BOTS') continue;
    const scored = scoreOpportunity({
      id: `opp_${crypto.randomUUID().slice(0, 10)}`,
      projectId: input.projectId,
      title: `Resolve ${issue.code.replace(/_/g, ' ').toLowerCase()} across ${issue.affectedCount} page(s)`,
      summary: `${issue.message}. Observed across ${issue.affectedCount} URL(s) during site crawl. Monetary impact unknown until revenue telemetry is connected.`,
      category: 'technical_seo',
      estimatedMonthlyValueCents: 0,
      evidenceStrength: 0.9,
      confidence: 0.88,
      estimatedCostCents: 0,
      effortLevel: issue.affectedCount > 5 ? 'medium' : 'low',
      riskLevel: 'low',
      targetUrl: issue.affectedUrls[0] ?? null,
      linkedDiagnosisStage: 'crawl_index_defect',
      dataOrigin: 'live_observed',
    });
    pushUnique(`crawl_${issue.code}`, scored, {
      affectedPages: issue.affectedUrls.slice(0, 10),
      proposedSolution: issue.recommendation,
      successCriteria: `Re-crawl reports 0 pages affected by ${issue.code} and site readiness improves by >= 8 points.`,
      evidenceRefs: [{ type: 'crawl_issue', ref: issue.code, detail: issue.sampleEvidence }],
    });
  }

  // 2b. Internal linking & orphan page remediation opportunities
  const internalLinkOpps = input.latestCrawl?.internalLinkOpportunities ?? [];
  const orphanUrls = input.latestCrawl?.orphanUrls ?? [];
  if (internalLinkOpps.length > 0) {
    const topLinks = internalLinkOpps.slice(0, 5);
    const scored = scoreOpportunity({
      id: `opp_${crypto.randomUUID().slice(0, 10)}`,
      projectId: input.projectId,
      title: `Add ${topLinks.length} contextual internal link(s) to under-linked & orphan pages`,
      summary: `Site crawl identified ${internalLinkOpps.length} internal linking recommendation(s) across ${orphanUrls.length} orphan URL(s) and low-inbound pages (top: link "${topLinks[0]!.suggestedAnchorText}" from ${topLinks[0]!.sourceUrl} → ${topLinks[0]!.targetUrl}).`,
      category: 'technical_seo',
      estimatedMonthlyValueCents: 0,
      evidenceStrength: 0.88,
      confidence: 0.84,
      estimatedCostCents: 0,
      effortLevel: 'low',
      riskLevel: 'low',
      targetUrl: topLinks[0]!.targetUrl,
      linkedDiagnosisStage: 'crawl_index_defect',
      dataOrigin: 'live_observed',
    });
    pushUnique('crawl_internal_links', scored, {
      affectedPages: Array.from(new Set(topLinks.flatMap((l) => [l.sourceUrl, l.targetUrl]))).slice(0, 10),
      proposedSolution: topLinks
        .map((l) => `Link from ${l.sourceUrl} to ${l.targetUrl} using anchor "${l.suggestedAnchorText}" (${l.evidence}).`)
        .join(' '),
      successCriteria: 'Next multi-page crawl confirms 0 orphan sitemap URLs and >= 2 contextual inbound links to priority pages.',
      evidenceRefs: topLinks.map((l) => ({ type: 'internal_link', ref: l.targetUrl, detail: l.evidence })),
    });
  } else if (orphanUrls.length > 0) {
    const scored = scoreOpportunity({
      id: `opp_${crypto.randomUUID().slice(0, 10)}`,
      projectId: input.projectId,
      title: `Link ${orphanUrls.length} orphan sitemap page(s) into site navigation`,
      summary: `${orphanUrls.length} URL(s) listed in sitemap.xml have 0 inbound internal links from crawled pages.`,
      category: 'technical_seo',
      estimatedMonthlyValueCents: 0,
      evidenceStrength: 0.86,
      confidence: 0.84,
      estimatedCostCents: 0,
      effortLevel: 'low',
      riskLevel: 'low',
      targetUrl: orphanUrls[0] ?? null,
      linkedDiagnosisStage: 'crawl_index_defect',
      dataOrigin: 'live_observed',
    });
    pushUnique('crawl_orphan_pages', scored, {
      affectedPages: orphanUrls.slice(0, 10),
      proposedSolution: `Add contextual links from topically related hub or service pages to: ${orphanUrls.slice(0, 5).join(', ')}.`,
      successCriteria: 'Re-crawl reports 0 ORPHAN_PAGE defects across sitemap URLs.',
      evidenceRefs: orphanUrls.slice(0, 5).map((u) => ({ type: 'orphan_page', ref: u, detail: '0 internal inbound links' })),
    });
  }

  // 3. Single-page audit critical/high defects if no multi-page crawl yet
  if (groupedIssues.length === 0) {
    for (const audit of input.audits.slice(0, 5)) {
      const highDefects = audit.defects.filter((d) => d.severity === 'critical' || d.severity === 'high');
      if (highDefects.length === 0) continue;
      const top = highDefects[0]!;
      const scored = scoreOpportunity({
        id: `opp_${crypto.randomUUID().slice(0, 10)}`,
        projectId: input.projectId,
        title: `Fix ${highDefects.length} high-priority technical defect(s) on ${new URL(audit.url).pathname || '/'}`,
        summary: `${top.message} (${highDefects.map((d) => d.code).join(', ')}). Current page readiness is ${audit.readinessScore}/100.`,
        category: 'technical_seo',
        estimatedMonthlyValueCents: 0,
        evidenceStrength: 0.88,
        confidence: 0.85,
        estimatedCostCents: 0,
        effortLevel: 'low',
        riskLevel: 'low',
        targetUrl: audit.url,
        linkedDiagnosisStage: 'crawl_index_defect',
        dataOrigin: audit.dataOrigin,
      });
      pushUnique(`audit_${audit.url}`, scored, {
        affectedPages: [audit.url],
        proposedSolution: highDefects.map((d) => `${d.code}: ${d.recommendation}`).join(' '),
        successCriteria: `Page readiness on ${audit.url} rises from ${audit.readinessScore}/100 to >= 85/100 with 0 critical/high defects.`,
        evidenceRefs: [
          ...(audit.auditId ? [{ type: 'audit_baseline', ref: audit.auditId, detail: audit.fetchedAt }] : []),
          ...highDefects.slice(0, 3).map((d) => ({ type: 'page_audit', ref: d.code, detail: d.evidence })),
        ],
      });
    }
  }

  // 4. AI visibility citation gaps (brand absent while competitors/publishers cited)
  const byQueryEngine = new Map<string, VisibilityObservation[]>();
  for (const obs of input.observations) {
    const key = `${obs.query.toLowerCase()}||${obs.engine}`;
    byQueryEngine.set(key, [...(byQueryEngine.get(key) ?? []), obs]);
  }
  for (const [, group] of byQueryEngine) {
    const sample = group[0]!;
    const citedCount = group.filter((o) => o.citations.some((c) => c.belongsToBrand)).length;
    if (citedCount > 0) continue;
    const matchingAudit = input.audits.find((a) =>
      input.keywords.some((k) => k.term.toLowerCase() === sample.query.toLowerCase() && k.targetUrl === a.url),
    );
    const diag = diagnoseCitationFailure({
      query: sample.query,
      engine: sample.engine as EngineId,
      observations: group,
      pageAudit: matchingAudit ?? null,
    });
    const kwMatch = input.keywords.find((k) => k.term.toLowerCase() === sample.query.toLowerCase());
    const vol = kwMatch?.monthlyVolume ?? null;
    const scored = scoreOpportunity({
      id: `opp_${crypto.randomUUID().slice(0, 10)}`,
      projectId: input.projectId,
      title: `Close AI citation gap on ${sample.engine} for "${sample.query}"`,
      summary: `Brand has 0/${group.length} citations on ${sample.engine}. Primary observable diagnosis: ${diag.primaryStage.replace(/_/g, ' ')}.${diag.displacingDomains.length ? ` Displaced by ${diag.displacingDomains.slice(0, 3).join(', ')}.` : ''}${vol === null ? ' Monthly demand unknown.' : ''}`,
      category: 'ai_visibility',
      estimatedMonthlyValueCents: vol !== null ? Math.min(600000, Math.max(0, vol * 180)) : 0,
      evidenceStrength: Math.min(0.95, 0.72 + group.length * 0.06),
      confidence: diag.confidence,
      estimatedCostCents: 140,
      effortLevel: 'medium',
      riskLevel: 'low',
      targetUrl: kwMatch?.targetUrl ?? matchingAudit?.url ?? null,
      targetQuery: sample.query,
      linkedDiagnosisStage: diag.primaryStage as DiagnosisStage,
      dataOrigin: sample.dataOrigin,
    });
    pushUnique(`vis_${sample.query.toLowerCase()}`, scored, {
      affectedPages: kwMatch?.targetUrl ? [kwMatch.targetUrl] : [],
      proposedSolution: `Apply strategy "${diag.recommendedStrategyKeys[0] ?? 'answer_first_pricing_table'}": add concise factual lead, verifiable data table, and matching Schema.org markup; validate in Simulation Engine before submitting for approval.`,
      successCriteria: `Earn brand citation in >= 40% of repeated ${sample.engine} probes (n >= 10) for "${sample.query}" while preserving organic rankings on holdout queries.`,
      evidenceRefs: diag.observableEvidence.map((ev, i) => ({
        type: 'visibility_diagnosis',
        ref: `${sample.engine}:${i + 1}`,
        detail: ev,
      })),
    });
  }

  // 5. Striking-distance keyword opportunities (organic rank #4–#20)
  for (const kw of input.keywords) {
    if (kw.currentRank === null || kw.currentRank < 4 || kw.currentRank > 20) continue;
    const scored = scoreOpportunity({
      id: `opp_${crypto.randomUUID().slice(0, 10)}`,
      projectId: input.projectId,
      title: `Move striking-distance query "${kw.term}" from rank #${kw.currentRank} into top 3`,
      summary: `Currently ranking #${kw.currentRank}${kw.monthlyVolume !== null ? ` (${kw.monthlyVolume.toLocaleString('en-GB')}/mo demand)` : ' (monthly volume unknown)'}${kw.aiOverviewPresent ? ' with Google AI Overview active' : ''}.`,
      category: 'content_refresh',
      estimatedMonthlyValueCents: kw.monthlyVolume !== null ? Math.min(500000, Math.max(0, kw.monthlyVolume * 150)) : 0,
      evidenceStrength: kw.monthlyVolume !== null ? 0.84 : 0.68,
      confidence: 0.76,
      estimatedCostCents: 110,
      effortLevel: 'low',
      riskLevel: 'low',
      targetUrl: kw.targetUrl,
      targetQuery: kw.term,
      linkedDiagnosisStage: 'relevance_structure_gap',
      dataOrigin: kw.dataOrigin ?? 'imported',
    });
    pushUnique(`kw_${kw.term.toLowerCase()}`, scored, {
      affectedPages: kw.targetUrl ? [kw.targetUrl] : [],
      proposedSolution: `Refresh target page with evidence-led brief targeting "${kw.term}", strengthen internal anchor links from topical hub pages, and add validated FAQ/Service JSON-LD.`,
      successCriteria: `Rank improves from #${kw.currentRank} to top 3 within 28 days without regressing control queries.`,
      evidenceRefs: [{ type: 'keyword_rank', ref: kw.term, detail: `Rank #${kw.currentRank}, volume=${kw.monthlyVolume ?? 'unknown'}` }],
    });
  }

  return results.sort((a, b) => b.priorityScore - a.priorityScore);
}
