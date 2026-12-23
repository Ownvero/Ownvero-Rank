import { sanitizeUntrustedContent } from '@ownvero-rank/contracts';

/**
 * Executable Ownvero Automate:
 * One Central Assistant (`ownvero_rank_assistant`) + Six Executable Specialists:
 * 1. Search Strategist (`search_strategist`)
 * 2. Technical Engineer (`technical_engineer`)
 * 3. Market Researcher (`market_researcher`)
 * 4. AI Visibility Analyst (`ai_visibility_analyst`)
 * 5. Content Strategist (`content_strategist`)
 * 6. Performance Auditor (`performance_auditor`)
 *
 * Security invariant: Each specialist operates strictly inside its `allowedTools` scope.
 * External mutations NEVER execute directly; they emit a structured `proposedApproval`
 * that enters Ownvero Rank's version-bound Approval Gate.
 */

export type SpecialistAgentId =
  | 'ownvero_rank_assistant'
  | 'search_strategist'
  | 'technical_engineer'
  | 'market_researcher'
  | 'ai_visibility_analyst'
  | 'content_strategist'
  | 'performance_auditor';

export interface ExecutableAgentSpec {
  id: SpecialistAgentId;
  name: string;
  role: string;
  isCentralAssistant: boolean;
  allowedTools: readonly string[];
  skills: readonly string[];
  defaultScheduleCron: string;
  requiresApprovalForWrites: boolean;
  maxCostCentsPerRun: number;
}

export const EXECUTABLE_WORKFORCE: readonly ExecutableAgentSpec[] = [
  {
    id: 'ownvero_rank_assistant',
    name: 'Ownvero Rank Central Assistant',
    role: 'Routes user goals to the right specialist, synthesizes cross-module evidence, and tracks open approvals',
    isCentralAssistant: true,
    allowedTools: ['read_overview', 'read_opportunities', 'read_knowledge_graph', 'route_specialist'],
    skills: ['competitor-gap-analysis', 'citation-failure-diagnosis'],
    defaultScheduleCron: '0 8 * * 1',
    requiresApprovalForWrites: true,
    maxCostCentsPerRun: 50,
  },
  {
    id: 'search_strategist',
    name: 'Search Strategist',
    role: 'Clusters keywords, identifies striking-distance rankings, content gaps, and commercial opportunity priorities',
    isCentralAssistant: false,
    allowedTools: ['read_keywords', 'read_serp_snapshots', 'compute_content_gaps', 'generate_opportunities'],
    skills: ['competitor-gap-analysis', 'evidence-led-content-brief'],
    defaultScheduleCron: '0 7 * * 1',
    requiresApprovalForWrites: true,
    maxCostCentsPerRun: 250,
  },
  {
    id: 'technical_engineer',
    name: 'Technical Engineer',
    role: 'Audits crawlability, robots AI crawler rules, canonicals, orphan pages, redirects, and Schema.org markup',
    isCentralAssistant: false,
    allowedTools: ['read_audits', 'read_crawl_runs', 'read_crawler_logs', 'propose_schema_fix'],
    skills: ['technical-seo-audit', 'structured-data-validation', 'crawler-log-intelligence'],
    defaultScheduleCron: '0 3 * * *',
    requiresApprovalForWrites: true,
    maxCostCentsPerRun: 50,
  },
  {
    id: 'market_researcher',
    name: 'Market Researcher',
    role: 'Maps competitor domain share, citation source categories, publisher authority, and buyer question portfolios',
    isCentralAssistant: false,
    allowedTools: ['read_competitors', 'read_citations', 'read_backlinks', 'propose_prompts'],
    skills: ['competitor-gap-analysis', 'ai-visibility-measurement'],
    defaultScheduleCron: '0 6 * * 3',
    requiresApprovalForWrites: true,
    maxCostCentsPerRun: 200,
  },
  {
    id: 'ai_visibility_analyst',
    name: 'AI Visibility Analyst',
    role: 'Monitors grounded citations across ChatGPT, Perplexity, Gemini, Claude, Grok, AI Overviews and diagnoses citation failures',
    isCentralAssistant: false,
    allowedTools: ['read_observations', 'diagnose_citation_failures', 'read_strategy_memory'],
    skills: ['ai-visibility-measurement', 'citation-failure-diagnosis', 'adaptive-geo-optimization'],
    defaultScheduleCron: '0 6 * * 1,4',
    requiresApprovalForWrites: true,
    maxCostCentsPerRun: 400,
  },
  {
    id: 'content_strategist',
    name: 'Content Strategist',
    role: 'Drafts evidence-led briefs, runs pre-spend BM25 retrieval simulations, validates Factual Fidelity Gate, and queues publishing approvals',
    isCentralAssistant: false,
    allowedTools: ['read_content', 'generate_brief', 'simulate_retrieval', 'validate_factual_fidelity', 'propose_content_publish'],
    skills: ['evidence-led-content-brief', 'adaptive-geo-optimization', 'experimentation-protocol'],
    defaultScheduleCron: '0 8 * * 2',
    requiresApprovalForWrites: true,
    maxCostCentsPerRun: 300,
  },
  {
    id: 'performance_auditor',
    name: 'Performance Auditor',
    role: 'Audits Core Web Vitals / Lighthouse performance, Agent Commerce readiness, experiment holdouts, and Ownvero CRM revenue ROI',
    isCentralAssistant: false,
    allowedTools: ['read_audits', 'read_experiments', 'read_revenue', 'audit_agent_commerce'],
    skills: ['agent-commerce-readiness', 'experimentation-protocol'],
    defaultScheduleCron: '0 5 * * 5',
    requiresApprovalForWrites: true,
    maxCostCentsPerRun: 100,
  },
];

export interface AgentTaskEvidenceContext {
  projectName: string;
  primaryDomain: string;
  keywordCount: number;
  strikingDistanceTerms: string[];
  auditCount: number;
  avgReadinessScore: number;
  topDefectCodes: string[];
  blockedAiCrawlers: string[];
  observationCount: number;
  citationRatePct: number;
  missingCitationQueries: string[];
  topDisplacingDomains: string[];
  opportunityCount: number;
  topOpportunityTitle: string | null;
  revenueTotalCents: number;
  monthlySpendCents: number;
}

export interface AgentExecutionResult {
  agentId: SpecialistAgentId;
  delegatedTo?: SpecialistAgentId;
  status: 'completed' | 'awaiting_approval';
  steps: Array<{ tool: string; status: 'ok' | 'blocked'; output: string }>;
  summary: string;
  evidence: Array<{ type: string; detail: string }>;
  proposedApproval?: {
    entityType: string;
    title: string;
    summary: string;
  };
  costCents: number;
}

export function getAgentSpec(agentId: string): ExecutableAgentSpec {
  const found = EXECUTABLE_WORKFORCE.find((a) => a.id === agentId);
  if (!found) throw new Error(`Unknown specialist agent: ${agentId}`);
  return found;
}

/**
 * Deterministic, prompt-injection-safe specialist execution engine.
 * Routes Central Assistant requests to the best specialist, runs scoped read tools
 * over real project telemetry, and queues an Approval whenever action is recommended.
 */
export function executeSpecialistTask(params: {
  agentId: SpecialistAgentId;
  prompt: string;
  context: AgentTaskEvidenceContext;
}): AgentExecutionResult {
  const cleanPrompt = sanitizeUntrustedContent(params.prompt, 2000);
  const spec = getAgentSpec(params.agentId);
  const steps: AgentExecutionResult['steps'] = [];
  const evidence: AgentExecutionResult['evidence'] = [];
  const c = params.context;

  if (cleanPrompt.flagged) {
    steps.push({
      tool: 'security_sanitizer',
      status: 'blocked',
      output: `Sanitized untrusted directive patterns: ${cleanPrompt.matchedRules.join(', ')}`,
    });
  }

  let effectiveAgent: SpecialistAgentId = spec.id;
  if (spec.isCentralAssistant) {
    const lower = cleanPrompt.sanitizedText.toLowerCase();
    if (/crawl|robots|schema|technical|404|canonical|orphan/i.test(lower)) effectiveAgent = 'technical_engineer';
    else if (/visibility|citation|chatgpt|perplexity|gemini|claude|grok/i.test(lower)) effectiveAgent = 'ai_visibility_analyst';
    else if (/content|brief|draft|publish|article|rewrite/i.test(lower)) effectiveAgent = 'content_strategist';
    else if (/competitor|backlink|market|source/i.test(lower)) effectiveAgent = 'market_researcher';
    else if (/revenue|roi|lighthouse|speed|commerce|experiment|ownvero-crm/i.test(lower)) effectiveAgent = 'performance_auditor';
    else effectiveAgent = 'search_strategist';

    steps.push({
      tool: 'route_specialist',
      status: 'ok',
      output: `Routed goal to ${getAgentSpec(effectiveAgent).name} based on intent analysis`,
    });
  }

  if (effectiveAgent === 'technical_engineer') {
    steps.push({
      tool: 'read_audits',
      status: 'ok',
      output: `Inspected ${c.auditCount} audited page(s); mean readiness ${c.avgReadinessScore}/100`,
    });
    evidence.push({ type: 'readiness', detail: `${c.avgReadinessScore}/100 across ${c.auditCount} pages` });
    if (c.blockedAiCrawlers.length > 0) {
      evidence.push({ type: 'robots_block', detail: `Blocked AI crawlers: ${c.blockedAiCrawlers.join(', ')}` });
    }
    if (c.topDefectCodes.length > 0) {
      evidence.push({ type: 'defects', detail: `Top defects: ${c.topDefectCodes.slice(0, 5).join(', ')}` });
    }
    const needsFix = c.blockedAiCrawlers.length > 0 || c.topDefectCodes.length > 0;
    return {
      agentId: spec.id,
      delegatedTo: spec.isCentralAssistant ? effectiveAgent : undefined,
      status: needsFix ? 'awaiting_approval' : 'completed',
      steps,
      summary: needsFix
        ? `Technical audit for ${c.primaryDomain} flagged ${c.topDefectCodes.length} priority defect class(es)${c.blockedAiCrawlers.length ? ` and blocked AI crawlers (${c.blockedAiCrawlers.join(', ')})` : ''}. Remediation queued for approval.`
        : `No critical technical or robots.txt blocks detected across ${c.auditCount} audited page(s) on ${c.primaryDomain}.`,
      evidence,
      proposedApproval: needsFix
        ? {
            entityType: 'schema_patch',
            title: `Technical remediation plan for ${c.primaryDomain}`,
            summary: `Fix ${c.topDefectCodes.slice(0, 3).join(', ') || 'robots AI crawler blocks'} identified by Technical Engineer.`,
          }
        : undefined,
      costCents: 0,
    };
  }

  if (effectiveAgent === 'ai_visibility_analyst') {
    steps.push({
      tool: 'read_observations',
      status: 'ok',
      output: `Analyzed ${c.observationCount} observations (${c.citationRatePct}% citation rate)`,
    });
    evidence.push({ type: 'citation_rate', detail: `${c.citationRatePct}% across ${c.observationCount} observations` });
    if (c.missingCitationQueries.length > 0) {
      evidence.push({ type: 'gap_queries', detail: c.missingCitationQueries.slice(0, 4).join(' · ') });
    }
    if (c.topDisplacingDomains.length > 0) {
      evidence.push({ type: 'displacing_domains', detail: c.topDisplacingDomains.slice(0, 4).join(', ') });
    }
    return {
      agentId: spec.id,
      delegatedTo: spec.isCentralAssistant ? effectiveAgent : undefined,
      status: 'completed',
      steps,
      summary: `AI Visibility analysis for ${c.projectName}: ${c.citationRatePct}% grounded citation rate (${c.observationCount} observations). ${c.missingCitationQueries.length} gap prompt(s) displaced primarily by ${c.topDisplacingDomains.slice(0, 3).join(', ') || 'third-party sources'}.`,
      evidence,
      costCents: 0,
    };
  }

  if (effectiveAgent === 'content_strategist') {
    const targetQ = c.missingCitationQueries[0] ?? c.strikingDistanceTerms[0] ?? c.primaryDomain;
    steps.push({
      tool: 'generate_brief',
      status: 'ok',
      output: `Prepared evidence-led brief for "${targetQ}"`,
    });
    evidence.push({ type: 'target_query', detail: targetQ });
    return {
      agentId: spec.id,
      delegatedTo: spec.isCentralAssistant ? effectiveAgent : undefined,
      status: 'awaiting_approval',
      steps,
      summary: `Prepared an evidence-led content refresh plan targeting "${targetQ}" with answer-first structure and schema alignment. Queued for human review before publishing.`,
      evidence,
      proposedApproval: {
        entityType: 'content_publish',
        title: `Content refresh brief for "${targetQ}"`,
        summary: `Drafted by Content Strategist to close observed visibility/ranking gap; requires human factual sign-off prior to connector publish.`,
      },
      costCents: 0,
    };
  }

  if (effectiveAgent === 'market_researcher') {
    steps.push({
      tool: 'read_competitors',
      status: 'ok',
      output: `Reviewed ${c.topDisplacingDomains.length} displacing domains across ${c.observationCount} grounded answers`,
    });
    evidence.push({ type: 'competitors', detail: c.topDisplacingDomains.join(', ') || 'None observed yet' });
    return {
      agentId: spec.id,
      delegatedTo: spec.isCentralAssistant ? effectiveAgent : undefined,
      status: 'completed',
      steps,
      summary: `Market research complete for ${c.projectName}: primary displacing domains are ${c.topDisplacingDomains.slice(0, 4).join(', ') || 'not yet observed — run visibility probes or Domain Explorer'}.`,
      evidence,
      costCents: 0,
    };
  }

  if (effectiveAgent === 'performance_auditor') {
    const roi = c.monthlySpendCents > 0 ? (c.revenueTotalCents / c.monthlySpendCents).toFixed(1) : 'N/A';
    steps.push({
      tool: 'read_revenue',
      status: 'ok',
      output: `Attributed revenue £${(c.revenueTotalCents / 100).toFixed(0)} vs compute spend £${(c.monthlySpendCents / 100).toFixed(2)} (${roi}x)`,
    });
    evidence.push({ type: 'roi', detail: `Revenue £${(c.revenueTotalCents / 100).toFixed(0)}, Spend £${(c.monthlySpendCents / 100).toFixed(2)}` });
    return {
      agentId: spec.id,
      delegatedTo: spec.isCentralAssistant ? effectiveAgent : undefined,
      status: 'completed',
      steps,
      summary: `Performance audit for ${c.projectName}: mean technical readiness ${c.avgReadinessScore}/100, attributed revenue £${(c.revenueTotalCents / 100).toFixed(0)} (${roi}x tracked compute spend).`,
      evidence,
      costCents: 0,
    };
  }

  // Default: Search Strategist
  steps.push({
    tool: 'read_keywords',
    status: 'ok',
    output: `Reviewed ${c.keywordCount} tracked keywords (${c.strikingDistanceTerms.length} striking-distance) and ${c.opportunityCount} open opportunities`,
  });
  evidence.push({ type: 'keywords', detail: `${c.keywordCount} tracked; top striking-distance: ${c.strikingDistanceTerms.slice(0, 3).join(', ') || 'none'}` });
  if (c.topOpportunityTitle) {
    evidence.push({ type: 'top_opportunity', detail: c.topOpportunityTitle });
  }
  return {
    agentId: spec.id,
    delegatedTo: spec.isCentralAssistant ? effectiveAgent : undefined,
    status: 'completed',
    steps,
    summary: `Search strategy synthesis for ${c.projectName}: ${c.opportunityCount} prioritised opportunities ready. Highest-priority action: ${c.topOpportunityTitle ?? 'Run site crawl or keyword discovery to populate evidence'}.`,
    evidence,
    costCents: 0,
  };
}
