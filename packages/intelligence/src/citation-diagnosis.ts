import type {
  CitationFailureDiagnosis,
  DiagnosisStage,
  EngineId,
  PageAuditResult,
  VisibilityObservation,
} from '@ownvero-rank/contracts';

/**
 * Observable Citation Failure Diagnosis.
 * Strictly diagnoses observable discovery, crawl/index, retrieval, relevance/structure,
 * authority corroboration, and competitor displacement problems without inventing
 * inaccessible proprietary search-engine internals.
 */

export interface DiagnosisInput {
  query: string;
  engine: EngineId;
  observations: readonly VisibilityObservation[];
  pageAudit?: PageAuditResult | null;
  crawlerBlocked?: boolean;
  retrievalScore?: number; // 0..1 from Search Simulation Engine
}

export function diagnoseCitationFailure(input: DiagnosisInput): CitationFailureDiagnosis {
  const matching = input.observations.filter(
    (o) => o.query.toLowerCase() === input.query.toLowerCase() && o.engine === input.engine,
  );
  const evidence: string[] = [];
  const secondaryStages: DiagnosisStage[] = [];
  const displacingDomains = new Set<string>();

  for (const obs of matching) {
    for (const c of obs.citations) {
      if (!c.belongsToBrand) displacingDomains.add(c.normalizedDomain);
    }
  }

  const citedCount = matching.filter((o) => o.citations.some((c) => c.belongsToBrand)).length;
  if (matching.length > 0 && citedCount === matching.length) {
    return {
      query: input.query,
      engine: input.engine,
      primaryStage: 'healthy',
      secondaryStages: [],
      confidence: Math.min(0.95, 0.65 + matching.length * 0.08),
      observableEvidence: [`Brand domain cited in ${citedCount}/${matching.length} observations on ${input.engine}.`],
      displacingDomains: Array.from(displacingDomains),
      recommendedStrategyKeys: ['verifiable_statistics_citations'],
      caveat: 'Based strictly on observable responses and page diagnostics; monitor periodically for regression.',
    };
  }

  // Stage 1: Discovery / Crawler access blocked
  if (input.crawlerBlocked) {
    evidence.push('Server logs or robots directives indicate AI/search crawlers received 403/429/block responses.');
    secondaryStages.push('discovery_blocked');
  }

  // Stage 2: Technical crawl / index defects on target page
  const audit = input.pageAudit;
  const criticalIndexDefects = (audit?.defects ?? []).filter(
    (d) =>
      d.code === 'META_ROBOTS_NOINDEX' ||
      d.code === 'HTTP_4XX_ERROR' ||
      d.code === 'HTTP_5XX_ERROR' ||
      d.code === 'CANONICAL_CROSS_DOMAIN',
  );
  if (criticalIndexDefects.length > 0) {
    evidence.push(
      `Target URL has ${criticalIndexDefects.length} indexability defect(s): ${criticalIndexDefects.map((d) => d.code).join(', ')}.`,
    );
    secondaryStages.push('crawl_index_defect');
  }

  // Stage 3: Retrieval gap (low lexical/passage overlap in controlled simulation)
  if (typeof input.retrievalScore === 'number' && input.retrievalScore < 0.35) {
    evidence.push(`Controlled retrieval simulation scored ${(input.retrievalScore * 100).toFixed(0)}% passage relevance (<35% threshold).`);
    secondaryStages.push('retrieval_gap');
  }

  // Stage 4: Relevance, structure, or schema readiness defects
  const structureDefects = (audit?.defects ?? []).filter(
    (d) =>
      d.category === 'content_readiness' ||
      d.category === 'structured_data' ||
      d.code === 'META_DESCRIPTION_MISSING' ||
      d.code === 'H1_MISSING',
  );
  if (structureDefects.length > 0) {
    evidence.push(
      `Observable page structure/schema gaps: ${structureDefects.map((d) => d.code).join(', ')}.`,
    );
    secondaryStages.push('relevance_structure_gap');
  }

  // Stage 5: Competitor or third-party displacement
  if (displacingDomains.size > 0) {
    evidence.push(
      `${input.engine} grounded on ${Array.from(displacingDomains).slice(0, 4).join(', ')} instead of the brand domain.`,
    );
    secondaryStages.push('competitor_displacement');
  } else {
    evidence.push('Brand domain absent from observed citations; external corroboration may be insufficient.');
    secondaryStages.push('authority_corroboration_gap');
  }

  const primaryStage = secondaryStages[0] ?? 'authority_corroboration_gap';
  const rest = secondaryStages.slice(1);

  const strategyMap: Record<DiagnosisStage, string[]> = {
    discovery_blocked: ['crawler_access_remediation'],
    crawl_index_defect: ['technical_indexability_fix', 'validated_service_offer_schema'],
    retrieval_gap: ['answer_first_pricing_table', 'verifiable_statistics_citations'],
    relevance_structure_gap: ['answer_first_pricing_table', 'validated_service_offer_schema'],
    competitor_displacement: ['answer_first_pricing_table', 'verifiable_statistics_citations', 'entity_disambiguation_corroboration'],
    authority_corroboration_gap: ['entity_disambiguation_corroboration', 'verifiable_statistics_citations'],
    healthy: [],
  };

  return {
    query: input.query,
    engine: input.engine,
    primaryStage,
    secondaryStages: rest,
    confidence: Math.min(0.92, 0.55 + Math.min(0.35, evidence.length * 0.1)),
    observableEvidence: evidence,
    displacingDomains: Array.from(displacingDomains),
    recommendedStrategyKeys: strategyMap[primaryStage],
    caveat:
      'Diagnosis reflects observable crawler, DOM, retrieval simulation, and citation evidence only; proprietary engine ranking weights are not directly observable.',
  };
}
