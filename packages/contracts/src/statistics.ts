/**
 * Honest statistical measurement engine for AI Visibility & Experimentation.
 * Never invents statistical significance on small samples; explicitly reports
 * Wilson score 95% confidence intervals and sample sufficiency.
 */

export interface WilsonInterval {
  rate: number;
  low: number;
  high: number;
  successes: number;
  trials: number;
  sufficientSample: boolean;
}

/**
 * Wilson score interval for a binomial proportion (z = 1.96 for 95% CI).
 */
export function wilsonConfidenceInterval(successes: number, trials: number, z = 1.96): WilsonInterval {
  if (trials <= 0) {
    return { rate: 0, low: 0, high: 0, successes: 0, trials: 0, sufficientSample: false };
  }
  const p = Math.max(0, Math.min(1, successes / trials));
  const z2 = z * z;
  const denom = 1 + z2 / trials;
  const center = (p + z2 / (2 * trials)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials))) / denom;

  return {
    rate: Math.round(p * 1000) / 1000,
    low: Math.max(0, Math.round((center - half) * 1000) / 1000),
    high: Math.min(1, Math.round((center + half) * 1000) / 1000),
    successes,
    trials,
    sufficientSample: trials >= 10,
  };
}

export interface TwoProportionTestResult {
  baselineRate: number;
  treatmentRate: number;
  absoluteLift: number;
  zScore: number | null;
  pValue: number | null;
  statisticallySignificant: boolean;
  status: 'significant_gain' | 'significant_regression' | 'inconclusive' | 'insufficient_sample';
}

function normalCdf(x: number): number {
  // Abramowitz & Stegun 7.1.26 approximation for erf
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * absX);
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const poly = ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t;
  const erf = 1 - poly * Math.exp(-absX * absX);
  return 0.5 * (1 + sign * erf);
}

export function compareProportions(params: {
  baselineSuccesses: number;
  baselineTrials: number;
  treatmentSuccesses: number;
  treatmentTrials: number;
  alpha?: number;
}): TwoProportionTestResult {
  const { baselineSuccesses, baselineTrials, treatmentSuccesses, treatmentTrials, alpha = 0.05 } = params;
  const p1 = baselineTrials > 0 ? baselineSuccesses / baselineTrials : 0;
  const p2 = treatmentTrials > 0 ? treatmentSuccesses / treatmentTrials : 0;
  const lift = Math.round((p2 - p1) * 1000) / 1000;

  if (baselineTrials < 10 || treatmentTrials < 10) {
    return {
      baselineRate: Math.round(p1 * 1000) / 1000,
      treatmentRate: Math.round(p2 * 1000) / 1000,
      absoluteLift: lift,
      zScore: null,
      pValue: null,
      statisticallySignificant: false,
      status: 'insufficient_sample',
    };
  }

  const pooled = (baselineSuccesses + treatmentSuccesses) / (baselineTrials + treatmentTrials);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / baselineTrials + 1 / treatmentTrials));
  if (se === 0) {
    return {
      baselineRate: Math.round(p1 * 1000) / 1000,
      treatmentRate: Math.round(p2 * 1000) / 1000,
      absoluteLift: lift,
      zScore: 0,
      pValue: 1,
      statisticallySignificant: false,
      status: 'inconclusive',
    };
  }

  const z = (p2 - p1) / se;
  const pValue = Math.round(2 * (1 - normalCdf(Math.abs(z))) * 10000) / 10000;
  const significant = pValue < alpha;

  return {
    baselineRate: Math.round(p1 * 1000) / 1000,
    treatmentRate: Math.round(p2 * 1000) / 1000,
    absoluteLift: lift,
    zScore: Math.round(z * 100) / 100,
    pValue,
    statisticallySignificant: significant,
    status: !significant ? 'inconclusive' : lift > 0 ? 'significant_gain' : 'significant_regression',
  };
}

export interface VisibilitySummary {
  totalObservations: number;
  mentionRate: WilsonInterval;
  citationRate: WilsonInterval;
  recommendationRate: WilsonInterval;
  avgSentimentScore: number;
  shareOfVoiceByDomain: Array<{ domain: string; citations: number; sharePct: number; isBrand: boolean }>;
  byEngine: Array<{
    engine: string;
    observations: number;
    mentionRate: number;
    citationRate: number;
    avgCostCents: number;
  }>;
}

export function summarizeVisibilityObservations(
  observations: ReadonlyArray<{
    engine: string;
    mentioned: boolean;
    cited: boolean;
    recommended: boolean;
    sentimentScore: number;
    costCents: number;
    citations: ReadonlyArray<{ normalizedDomain: string; belongsToBrand: boolean }>;
  }>,
): VisibilitySummary {
  const n = observations.length;
  const mentions = observations.filter((o) => o.mentioned).length;
  const cited = observations.filter((o) => o.cited).length;
  const rec = observations.filter((o) => o.recommended).length;
  const avgSentiment =
    n > 0 ? Math.round((observations.reduce((s, o) => s + o.sentimentScore, 0) / n) * 100) / 100 : 0;

  const domainCounts = new Map<string, { count: number; isBrand: boolean }>();
  let totalCitations = 0;
  for (const obs of observations) {
    for (const c of obs.citations) {
      totalCitations += 1;
      const cur = domainCounts.get(c.normalizedDomain) ?? { count: 0, isBrand: c.belongsToBrand };
      cur.count += 1;
      cur.isBrand = cur.isBrand || c.belongsToBrand;
      domainCounts.set(c.normalizedDomain, cur);
    }
  }

  const shareOfVoiceByDomain = Array.from(domainCounts.entries())
    .map(([domain, info]) => ({
      domain,
      citations: info.count,
      sharePct: totalCitations > 0 ? Math.round((info.count / totalCitations) * 1000) / 10 : 0,
      isBrand: info.isBrand,
    }))
    .sort((a, b) => b.citations - a.citations);

  const engineGroups = new Map<string, typeof observations[number][]>();
  for (const obs of observations) {
    const group = engineGroups.get(obs.engine) ?? [];
    group.push(obs);
    engineGroups.set(obs.engine, group);
  }

  const byEngine = Array.from(engineGroups.entries()).map(([engine, list]) => ({
    engine,
    observations: list.length,
    mentionRate: Math.round((list.filter((x) => x.mentioned).length / Math.max(1, list.length)) * 1000) / 10,
    citationRate: Math.round((list.filter((x) => x.cited).length / Math.max(1, list.length)) * 1000) / 10,
    avgCostCents: Math.round((list.reduce((s, x) => s + x.costCents, 0) / Math.max(1, list.length)) * 100) / 100,
  }));

  return {
    totalObservations: n,
    mentionRate: wilsonConfidenceInterval(mentions, n),
    citationRate: wilsonConfidenceInterval(cited, n),
    recommendationRate: wilsonConfidenceInterval(rec, n),
    avgSentimentScore: avgSentiment,
    shareOfVoiceByDomain,
    byEngine,
  };
}
