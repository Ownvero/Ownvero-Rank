import type { DiagnosisStage, Opportunity } from '@ownvero-rank/contracts';

/**
 * Proprietary Ownvero Rank Opportunity Engine.
 * Prioritises actions transparently by commercial value, evidence strength,
 * statistical confidence, compute/execution cost, effort, and factual/SEO risk.
 */

export interface OpportunityScoringInput {
  id: string;
  projectId: string;
  title: string;
  summary: string;
  category: Opportunity['category'];
  estimatedMonthlyValueCents: number;
  evidenceStrength: number; // 0..1
  confidence: number; // 0..1
  estimatedCostCents: number;
  effortLevel: 'low' | 'medium' | 'high';
  riskLevel: 'low' | 'medium' | 'high';
  targetUrl?: string | null;
  targetQuery?: string | null;
  linkedDiagnosisStage?: DiagnosisStage | null;
  dataOrigin?: Opportunity['dataOrigin'];
}

export function scoreOpportunity(input: OpportunityScoringInput): Opportunity {
  // Normalize commercial value on a log scale (£100 -> ~0.45, £1,000 -> ~0.75, £10,000+ -> 1.0)
  const valueGbp = Math.max(1, input.estimatedMonthlyValueCents / 100);
  const valueNorm = Math.min(1, Math.log10(valueGbp + 1) / 4);

  const effortMultiplier = input.effortLevel === 'low' ? 1.0 : input.effortLevel === 'medium' ? 0.85 : 0.68;
  const riskPenalty = input.riskLevel === 'low' ? 0 : input.riskLevel === 'medium' ? 8 : 20;
  const costEfficiency = input.estimatedCostCents <= 250 ? 1.0 : input.estimatedCostCents <= 1000 ? 0.92 : 0.8;

  const rawScore =
    (valueNorm * 40 +
      Math.max(0, Math.min(1, input.evidenceStrength)) * 30 +
      Math.max(0, Math.min(1, input.confidence)) * 20 +
      costEfficiency * 10) *
      effortMultiplier -
    riskPenalty;

  const priorityScore = Math.max(1, Math.min(99, Math.round(rawScore)));

  return {
    id: input.id,
    projectId: input.projectId,
    title: input.title,
    summary: input.summary,
    category: input.category,
    priorityScore,
    estimatedMonthlyValueCents: input.estimatedMonthlyValueCents,
    evidenceStrength: input.evidenceStrength,
    confidence: input.confidence,
    estimatedCostCents: input.estimatedCostCents,
    effortLevel: input.effortLevel,
    riskLevel: input.riskLevel,
    targetUrl: input.targetUrl ?? null,
    targetQuery: input.targetQuery ?? null,
    linkedDiagnosisStage: input.linkedDiagnosisStage ?? null,
    status: 'open',
    dataOrigin: input.dataOrigin ?? 'live_observed',
  };
}

export function rankOpportunities(items: readonly OpportunityScoringInput[]): Opportunity[] {
  return items.map(scoreOpportunity).sort((a, b) => b.priorityScore - a.priorityScore);
}
