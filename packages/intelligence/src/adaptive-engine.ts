import type { CitationFailureDiagnosis, EngineId, OptimisationStage } from '@ownvero-rank/contracts';
import { simulateContentIntervention, type SimulationDocument, type RetrievalSimulationResult } from './simulation-engine.js';

/**
 * Proprietary Ownvero Rank Adaptive Optimisation Engine, Strategy Memory,
 * Factual Fidelity Gate, Opt-In k-Anonymised Benchmarking Network,
 * and 10-Stage Closed-Loop Orchestrator.
 *
 * Conceptual lineage:
 * - AutoGEO (MIT, 49456df23677): engine-specific preference priors.
 * - AgenticGEO (Apache-2.0, 922e5f562a01): critic-guided iterative refinement.
 * - MAGEO (Reference-only, unlicensed): experience-to-skill memory concept (zero code copied).
 */

export interface StrategyRecord {
  id: string;
  strategyKey: string;
  version: number;
  name: string;
  description: string;
  applicableEngines: string[];
  applicableIntents: string[];
  successes: number;
  failures: number;
  avgLift: number;
  avgCostCents: number;
  confidence: number;
  limitations: string;
  status: 'active' | 'superseded' | 'rolled_back';
  expiresAt?: string | null;
}

export interface StrategySelectionResult {
  selected: StrategyRecord;
  ucbScore: number;
  rationale: string;
  alternatives: Array<{ strategyKey: string; ucbScore: number }>;
}

/**
 * Contextual UCB1 strategy selector balancing exploitation (proven avgLift + success rate)
 * with exploration (uncertainty bonus) and cost efficiency.
 */
export function selectAdaptiveStrategy(params: {
  strategies: readonly StrategyRecord[];
  engine: EngineId;
  intent: string;
  recommendedKeys?: readonly string[];
}): StrategySelectionResult {
  const now = Date.now();
  const eligible = params.strategies.filter((s) => {
    if (s.status !== 'active') return false;
    if (s.expiresAt && new Date(s.expiresAt).getTime() < now) return false;
    return true;
  });

  if (eligible.length === 0) {
    throw new Error('No active, non-expired strategies available in Strategy Memory');
  }

  const totalTrials = eligible.reduce((sum, s) => sum + s.successes + s.failures, 0) + 1;

  const scored = eligible.map((s) => {
    const n = s.successes + s.failures;
    const successRate = n > 0 ? s.successes / n : 0.5;
    const engineMatch = s.applicableEngines.includes(params.engine) ? 0.18 : 0;
    const intentMatch = s.applicableIntents.includes(params.intent) ? 0.12 : 0;
    const diagBoost = (params.recommendedKeys ?? []).includes(s.strategyKey) ? 0.15 : 0;
    const costPenalty = Math.min(0.12, (s.avgCostCents / 1000) * 0.1);
    const exploration = Math.sqrt((2 * Math.log(totalTrials + 1)) / (n + 1)) * 0.25;

    const ucbScore =
      Math.round((successRate * 0.45 + Math.max(0, s.avgLift) * 0.55 + engineMatch + intentMatch + diagBoost + exploration - costPenalty) * 1000) /
      1000;

    return { strategy: s, ucbScore };
  });

  scored.sort((a, b) => b.ucbScore - a.ucbScore);
  const top = scored[0]!;

  return {
    selected: top.strategy,
    ucbScore: top.ucbScore,
    rationale: `Selected "${top.strategy.name}" v${top.strategy.version} (UCB=${top.ucbScore}, historical lift=${(top.strategy.avgLift * 100).toFixed(1)}%, n=${top.strategy.successes + top.strategy.failures}) for ${params.engine} (${params.intent}).`,
    alternatives: scored.slice(1, 4).map((x) => ({ strategyKey: x.strategy.strategyKey, ucbScore: x.ucbScore })),
  };
}

export interface FactualFidelityIssue {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  excerpt: string;
}

export interface FactualFidelityReport {
  passed: boolean;
  score: number;
  issues: FactualFidelityIssue[];
  checkedAt: string;
}

/**
 * Deterministic Factual Fidelity & Anti-Hallucination Gate.
 * Rejects ungrounded numeric claims not present in source facts, hype/guarantees,
 * speculative llms.txt ranking claims, and keyword stuffing.
 */
export function evaluateFactualFidelity(params: {
  candidateText: string;
  sourceEvidenceText: string;
  brandName: string;
}): FactualFidelityReport {
  const issues: FactualFidelityIssue[] = [];
  const text = params.candidateText;

  // 1. Forbidden unverified superlatives / guarantees
  const hypeRe = /\b(#1\s+in\s+the\s+(uk|world)|100%\s+guaranteed|guaranteed\s+top\s+ranking|instant\s+ai\s+ranking|secret\s+algorithm)\b/gi;
  let m: RegExpExecArray | null;
  while ((m = hypeRe.exec(text)) !== null) {
    issues.push({
      code: 'UNVERIFIED_GUARANTEE_OR_SUPERLATIVE',
      severity: 'error',
      message: 'Candidate contains an unverifiable guarantee or absolute superlative claim',
      excerpt: m[0],
    });
  }

  // 2. Speculative tactics presented as proven ranking factors (e.g., llms.txt)
  if (/llms\.txt\s+(guarantees|boosts|is\s+a\s+proven\s+ranking\s+factor)/i.test(text)) {
    issues.push({
      code: 'SPECULATIVE_TACTIC_AS_FACT',
      severity: 'error',
      message: 'Speculative tactic (llms.txt) stated as a proven ranking factor',
      excerpt: 'llms.txt ranking claim',
    });
  }

  // 3. Ungrounded percentage claims not supported by sourceEvidenceText
  const sourceNumbers = new Set(
    (params.sourceEvidenceText.match(/\b\d+(?:\.\d+)?%/g) ?? []).map((x) => x.trim()),
  );
  const candidatePercentages = text.match(/\b\d+(?:\.\d+)?%/g) ?? [];
  for (const pct of candidatePercentages) {
    if (!sourceNumbers.has(pct)) {
      issues.push({
        code: 'UNGROUNDED_STATISTIC',
        severity: 'error',
        message: `Percentage statistic "${pct}" does not appear in verified source evidence`,
        excerpt: pct,
      });
    }
  }

  // 4. Keyword / brand stuffing guard (>6% of total words repeating exact brand name)
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length >= 40 && params.brandName.length >= 2) {
    const brandEsc = params.brandName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const brandMatches = text.match(new RegExp(`\\b${brandEsc}\\b`, 'gi')) ?? [];
    const density = brandMatches.length / words.length;
    if (density > 0.06) {
      issues.push({
        code: 'BRAND_STUFFING_DETECTED',
        severity: 'error',
        message: `Brand repetition density ${(density * 100).toFixed(1)}% exceeds 6% naturalness limit`,
        excerpt: `${brandMatches.length} mentions in ${words.length} words`,
      });
    }
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warnCount = issues.filter((i) => i.severity === 'warning').length;
  const score = Math.max(0, 100 - errorCount * 30 - warnCount * 8);

  return {
    passed: errorCount === 0 && score >= 75,
    score,
    issues,
    checkedAt: new Date().toISOString(),
  };
}

/**
 * Controlled, reversible Strategy Memory update from verified live outcomes.
 * Never mutates in-place without incrementing version and preserving rollback ability.
 */
export function learnFromVerifiedOutcome(
  strategy: StrategyRecord,
  outcome: { verifiedLiveLift: number; actualCostCents: number; succeeded: boolean },
): StrategyRecord {
  const prevN = strategy.successes + strategy.failures;
  const nextN = prevN + 1;
  const nextSuccesses = strategy.successes + (outcome.succeeded ? 1 : 0);
  const nextFailures = strategy.failures + (outcome.succeeded ? 0 : 1);
  const nextAvgLift =
    Math.round(((strategy.avgLift * prevN + outcome.verifiedLiveLift) / nextN) * 1000) / 1000;
  const nextAvgCost =
    Math.round(((strategy.avgCostCents * prevN + outcome.actualCostCents) / nextN) * 100) / 100;
  const nextConfidence = Math.min(0.97, Math.round((0.5 + Math.min(0.47, nextN * 0.03)) * 100) / 100);

  return {
    ...strategy,
    version: strategy.version + 1,
    successes: nextSuccesses,
    failures: nextFailures,
    avgLift: nextAvgLift,
    avgCostCents: nextAvgCost,
    confidence: nextConfidence,
  };
}

export interface StrategyRegressionAssessment {
  regressed: boolean;
  shouldRollback: boolean;
  reason: string;
}

/** Evaluates whether a verified outcome signals a bounded regression requiring rollback guardrail. */
export function detectStrategyRegression(
  previous: StrategyRecord,
  outcome: { verifiedLiveLift: number; status: 'significant_gain' | 'no_effect' | 'significant_regression' | 'insufficient_sample' },
): StrategyRegressionAssessment {
  if (outcome.status === 'significant_regression' || outcome.verifiedLiveLift <= -0.05) {
    return {
      regressed: true,
      shouldRollback: true,
      reason: `Verified live outcome regressed (${(outcome.verifiedLiveLift * 100).toFixed(1)}pp net lift vs prior baseline ${(previous.avgLift * 100).toFixed(1)}pp); bounded guardrail blocks promotion and recommends rollback.`,
    };
  }
  return {
    regressed: false,
    shouldRollback: false,
    reason: 'No statistically significant regression detected.',
  };
}

/** Creates a deterministic rolled-back StrategyRecord restoring prior verified weights with incremented version. */
export function buildRolledBackStrategy(
  current: StrategyRecord,
  restoreTarget: Pick<StrategyRecord, 'successes' | 'failures' | 'avgLift' | 'avgCostCents' | 'confidence'>,
): StrategyRecord {
  return {
    ...current,
    version: current.version + 1,
    successes: restoreTarget.successes,
    failures: restoreTarget.failures,
    avgLift: restoreTarget.avgLift,
    avgCostCents: restoreTarget.avgCostCents,
    confidence: restoreTarget.confidence,
  };
}

/**
 * Opt-in k-Anonymised Benchmarking Network aggregator.
 * Enforces strict consent (`benchmarkOptIn === true`) and k-anonymity (`k >= 5` distinct tenants)
 * while stripping all tenant/domain/brand identifiers.
 */
export interface AnonymisedBenchmarkPrior {
  strategyKey: string;
  contributingTenants: number;
  medianLift: number;
  avgSuccessRate: number;
  avgCostCents: number;
}

export function aggregateAnonymisedBenchmarks(
  records: ReadonlyArray<{
    tenantId: string;
    benchmarkOptIn: boolean;
    strategyKey: string;
    successes: number;
    failures: number;
    avgLift: number;
    avgCostCents: number;
  }>,
  minK = 5,
): AnonymisedBenchmarkPrior[] {
  const optedIn = records.filter((r) => r.benchmarkOptIn);
  const byKey = new Map<string, typeof optedIn>();

  for (const rec of optedIn) {
    byKey.set(rec.strategyKey, [...(byKey.get(rec.strategyKey) ?? []), rec]);
  }

  const priors: AnonymisedBenchmarkPrior[] = [];
  for (const [strategyKey, group] of byKey) {
    const distinctTenants = new Set(group.map((g) => g.tenantId)).size;
    if (distinctTenants < minK) continue; // k-anonymity threshold protects private deployments

    const lifts = group.map((g) => g.avgLift).sort((a, b) => a - b);
    const mid = Math.floor(lifts.length / 2);
    const medianLift =
      lifts.length % 2 === 0 ? ((lifts[mid - 1]! + lifts[mid]!) / 2) : lifts[mid]!;

    const totalS = group.reduce((s, g) => s + g.successes, 0);
    const totalN = group.reduce((s, g) => s + g.successes + g.failures, 0);
    const avgCost = group.reduce((s, g) => s + g.avgCostCents, 0) / group.length;

    priors.push({
      strategyKey,
      contributingTenants: distinctTenants,
      // Differential rounding to 2 decimal places
      medianLift: Math.round(medianLift * 100) / 100,
      avgSuccessRate: totalN > 0 ? Math.round((totalS / totalN) * 100) / 100 : 0,
      avgCostCents: Math.round(avgCost),
    });
  }

  return priors.sort((a, b) => b.medianLift - a.medianLift);
}

export interface LoopStageRecord {
  stage: OptimisationStage;
  status: 'completed' | 'awaiting_approval' | 'blocked';
  timestamp: string;
  summary: string;
  dataOrigin: 'live_observed' | 'simulated' | 'demo_seed';
}

export interface OptimisationLoopTrace {
  loopId: string;
  query: string;
  engine: EngineId;
  diagnosis: CitationFailureDiagnosis;
  selectedStrategy: StrategySelectionResult;
  simulation: RetrievalSimulationResult;
  factualGate: FactualFidelityReport;
  readyForApproval: boolean;
  stages: LoopStageRecord[];
}

/**
 * Runs stages 1-7 of the 10-stage Ownvero Rank Closed Optimisation Loop up to the human Approval Gate:
 * Observe -> Diagnose -> Select -> Generate -> Simulate -> Validate -> Approve (halted for explicit human sign-off).
 * Stages 8-10 (Execute -> Measure -> Learn) run only after explicit approval transition.
 */
export function runPreApprovalOptimisationLoop(params: {
  loopId: string;
  query: string;
  engine: EngineId;
  intent: string;
  brandName: string;
  diagnosis: CitationFailureDiagnosis;
  strategies: readonly StrategyRecord[];
  baselineDoc: SimulationDocument;
  candidateDoc: SimulationDocument;
  competitorDocs: readonly SimulationDocument[];
  sourceEvidenceText: string;
}): OptimisationLoopTrace {
  const ts = () => new Date().toISOString();
  const stages: LoopStageRecord[] = [];

  stages.push({
    stage: 'observe',
    status: 'completed',
    timestamp: ts(),
    summary: `Collected baseline evidence for "${params.query}" on ${params.engine}`,
    dataOrigin: 'live_observed',
  });

  stages.push({
    stage: 'diagnose',
    status: 'completed',
    timestamp: ts(),
    summary: `Primary cause: ${params.diagnosis.primaryStage} (${(params.diagnosis.confidence * 100).toFixed(0)}% confidence)`,
    dataOrigin: 'live_observed',
  });

  const selectedStrategy = selectAdaptiveStrategy({
    strategies: params.strategies,
    engine: params.engine,
    intent: params.intent,
    recommendedKeys: params.diagnosis.recommendedStrategyKeys,
  });

  stages.push({
    stage: 'select',
    status: 'completed',
    timestamp: ts(),
    summary: selectedStrategy.rationale,
    dataOrigin: 'live_observed',
  });

  stages.push({
    stage: 'generate',
    status: 'completed',
    timestamp: ts(),
    summary: `Prepared candidate intervention draft (${params.candidateDoc.bodyText.split(/\s+/).length} words)`,
    dataOrigin: 'simulated',
  });

  const simulation = simulateContentIntervention({
    query: params.query,
    baselineBrandDoc: params.baselineDoc,
    candidateBrandDoc: params.candidateDoc,
    competitorDocs: params.competitorDocs,
  });

  stages.push({
    stage: 'simulate',
    status: simulation.passedSimulationGate ? 'completed' : 'blocked',
    timestamp: ts(),
    summary: `Simulated retrieval score ${simulation.baselineBrandScore} -> ${simulation.candidateBrandScore} (${(simulation.predictedRelativeLift * 100).toFixed(1)}% relative lift)`,
    dataOrigin: 'simulated',
  });

  const factualGate = evaluateFactualFidelity({
    candidateText: params.candidateDoc.bodyText,
    sourceEvidenceText: params.sourceEvidenceText,
    brandName: params.brandName,
  });

  stages.push({
    stage: 'validate',
    status: factualGate.passed ? 'completed' : 'blocked',
    timestamp: ts(),
    summary: `Factual fidelity gate ${factualGate.passed ? 'PASSED' : 'BLOCKED'} (${factualGate.score}/100, ${factualGate.issues.length} issue(s))`,
    dataOrigin: 'live_observed',
  });

  const readyForApproval = simulation.passedSimulationGate && factualGate.passed;
  stages.push({
    stage: 'approve',
    status: readyForApproval ? 'awaiting_approval' : 'blocked',
    timestamp: ts(),
    summary: readyForApproval
      ? 'Queued for human approval with rollback snapshot before execution'
      : 'Blocked from approval until simulation and factual fidelity gates pass',
    dataOrigin: 'live_observed',
  });

  return {
    loopId: params.loopId,
    query: params.query,
    engine: params.engine,
    diagnosis: params.diagnosis,
    selectedStrategy,
    simulation,
    factualGate,
    readyForApproval,
    stages,
  };
}
