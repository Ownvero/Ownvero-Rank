import { MODEL_PRICING_REGISTRY, RETIRED_TARIFFS } from '@ownvero-rank/contracts';

/**
 * Difference in differences on citation rates. The unit of inference is a
 * registered query, never a replay or an individual repeated provider call.
 * See Hoeffding (1963), Theorem 2, https://www.cs.rpi.edu/academics/courses/spring06/random/hoefding.pdf
 * and https://dimewiki.worldbank.org/Difference-in-Differences for assumptions.
 */
const WEEK = 7 * 86_400_000;
const WEEKS = 4;
// A conservative floor, not a power guarantee. At 16 queries per arm,
// the 95% half-width is still about 96 percentage points.
const MIN_QUERIES = 16;
const legacyTariffs = new Set([...Object.keys(MODEL_PRICING_REGISTRY), ...RETIRED_TARIFFS]);
const ALPHA = 0.05;
export const MEASUREMENT_WINDOW_MS = WEEK * WEEKS;

export interface ObservationPoint {
  query: string;
  cited: boolean;
  observedAt: Date;
  costCents: number;
  providerVersion?: string;
  market?: string;
  language?: string;
  collectionMethod?: string;
}

type Period = { trials: number; rate: number; completeQueries: number };
export interface ExperimentMeasurement {
  treatmentBefore: Period;
  treatmentAfter: Period;
  controlBefore: Period;
  controlAfter: Period;
  controlled: boolean;
  /** Legacy numeric field. Use adjustedLift to distinguish an unavailable estimate from a measured zero. */
  netLift: number;
  adjustedLift: number | null;
  pValue: number | null;
  status: 'insufficient_sample' | 'inconclusive' | 'significant_gain' | 'significant_regression';
  succeeded: boolean;
  observationCostCents: number;
  confidenceInterval: { low: number; high: number } | null;
  reasons: string[];
  methodology: {
    estimator: string;
    inference: string;
    minimumQueriesPerArm: number;
    treatmentQueries: number;
    controlQueries: number;
    interventionAt: string;
    windowEndsAt: string;
    cohort: Pick<ObservationPoint, 'providerVersion' | 'market' | 'language' | 'collectionMethod'> | null;
    limitations: string;
  };
}

function arm(queries: string[]) {
  const weeks = new Map([...new Set(queries)].sort().map(q => [q,
    Array.from({ length: WEEKS * 2 }, () => ({ hits: 0, trials: 0 })),
  ]));
  function period(offset: number) {
    let trials = 0;
    let completeQueries = 0;
    let sum = 0;
    for (const values of weeks.values()) {
      const bins = values.slice(offset, offset + WEEKS);
      trials += bins.reduce((s, b) => s + b.trials, 0);
      if (!bins.every(b => b.trials > 0)) continue;
      completeQueries++;
      sum += bins.reduce((s, b) => s + b.hits / b.trials, 0) / WEEKS;
    }
    return { trials, completeQueries, rate: completeQueries ? sum / completeQueries : 0 };
  }
  return { weeks, before: () => period(0), after: () => period(WEEKS) };
}

export function measureExperimentOutcome(input: {
  interventionAt: Date;
  treatmentQueries: string[];
  controlQueries: string[];
  holdoutQueries?: string[];
  observations: ObservationPoint[];
  asOf?: Date;
}): ExperimentMeasurement {
  const reasons = new Set<string>();
  const at = input.interventionAt.getTime();
  const now = (input.asOf ?? new Date()).getTime();
  const end = at + MEASUREMENT_WINDOW_MS;
  if (now < end) reasons.add('window_incomplete');

  // Exact prompt text defines membership. Normalised aliases cannot count twice or cross arms.
  const registered = new Set<string>();
  for (const q of [...input.treatmentQueries, ...input.controlQueries, ...(input.holdoutQueries ?? [])]) {
    const key = q.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
    if (!key || registered.has(key)) reasons.add('empty_or_overlapping_queries');
    registered.add(key);
  }
  const treatment = arm(input.treatmentQueries);
  const control = arm(input.controlQueries);
  const n = treatment.weeks.size;
  const m = control.weeks.size;
  if (!m) reasons.add('no_control');
  if (n < MIN_QUERIES || m < MIN_QUERIES) reasons.add('too_few_distinct_queries');
  let cohort: ExperimentMeasurement['methodology']['cohort'] = null;
  let observationCostCents = 0;
  for (const point of input.observations) {
    const time = point.observedAt.getTime();
    const index = Math.floor((time - at) / WEEK) + WEEKS;
    if (!Number.isFinite(index) || index < 0 || index >= WEEKS * 2 || time > now) continue;
    const bins = treatment.weeks.get(point.query) ?? control.weeks.get(point.query);
    if (!bins) continue;
    const { providerVersion, market, language, collectionMethod } = point;
    if ([providerVersion, market, language, collectionMethod].some(value => !value?.trim() || /^(unknown|unspecified|n\/a)$/i.test(value.trim())) ||
        legacyTariffs.has(providerVersion ?? '') || /^(declared:|local:)/.test(providerVersion ?? '') ||
        !['api_grounded', 'consumer_provider', 'serp_snapshot'].includes(collectionMethod ?? '')) {
      reasons.add('unverified_cohort');
    }
    cohort ??= { providerVersion, market, language, collectionMethod };
    if (cohort.providerVersion !== providerVersion || cohort.market !== market ||
        cohort.language !== language || cohort.collectionMethod !== collectionMethod) {
      reasons.add('cohort_changed');
    }
    bins[index]!.trials++;
    bins[index]!.hits += Number(point.cited);
    if (time >= at && treatment.weeks.has(point.query)) observationCostCents += point.costCents;
  }
  const treatmentBefore = treatment.before();
  const treatmentAfter = treatment.after();
  const controlBefore = control.before();
  const controlAfter = control.after();
  if (treatmentBefore.completeQueries !== n || treatmentAfter.completeQueries !== n ||
      controlBefore.completeQueries !== m || controlAfter.completeQueries !== m) reasons.add('missing_query_weeks');

  const controlled = reasons.size === 0;
  // Legacy numeric field is neutral when unavailable. adjustedLift remains explicitly null.
  const netLift = controlled ? (treatmentAfter.rate - treatmentBefore.rate) - (controlAfter.rate - controlBefore.rate) : 0;
  let status: ExperimentMeasurement['status'] = 'insufficient_sample';
  let confidenceInterval: ExperimentMeasurement['confidenceInterval'] = null;
  let pValue: number | null = null;
  if (controlled) {
    // Each independent query change is in [-1,1]. The sum of squared ranges of
    // the weighted changes is 4/n + 4/m. Repeated calls cannot tighten this bound.
    const varianceProxy = 1 / n + 1 / m;
    const radius = Math.sqrt(2 * varianceProxy * Math.log(2 / ALPHA));
    // Keep the upper bound positive even if exp underflows for a very large cohort.
    pValue = Math.min(1, Math.max(1e-15, 2 * Math.exp(-(netLift ** 2) / (2 * varianceProxy))));
    confidenceInterval = { low: Math.max(-2, netLift - radius), high: Math.min(2, netLift + radius) };
    status = confidenceInterval.low > 0 ? 'significant_gain'
      : confidenceInterval.high < 0 ? 'significant_regression' : 'inconclusive';
  }
  return {
    treatmentBefore, treatmentAfter, controlBefore, controlAfter, controlled, netLift, pValue, status,
    adjustedLift: controlled ? netLift : null, confidenceInterval, succeeded: status === 'significant_gain', observationCostCents, reasons: [...reasons].sort(),
    methodology: {
      estimator: 'Citation rate difference in differences. Equal weight per query and per seven-day bin in the 28 days before and after experiment creation. Only complete query periods contribute to rates.',
      inference: 'Two-sided Hoeffding upper bound on p and conservative 95% interval for independent query changes. No inference or usable net lift when controlled is false.',
      minimumQueriesPerArm: MIN_QUERIES, treatmentQueries: n, controlQueries: m,
      interventionAt: input.interventionAt.toISOString(), windowEndsAt: new Date(end).toISOString(),
      cohort: reasons.has('cohort_changed') || reasons.has('unverified_cohort') ? null : cohort,
      limitations: 'Association only. Creation time is a proxy. Prompt independence, parallel trends, no spillover and stable provider behaviour are assumptions. Recorded provider labels may mask model changes.',
    },
  };
}
