import type { ClickChange, ClickWeek, WeeklyClickOutlook } from '@ownvero-rank/contracts';

type Counts = { clicks: number; impressions: number };

// Average the two possible orders of changing impressions and CTR. This splits
// their interaction equally and leaves no unattributed clicks before rounding.
export function measureClickChange(prior: Counts, current: Counts): ClickChange {
  const net = current.clicks - prior.clicks;
  const meanCtr = (prior.clicks / prior.impressions + current.clicks / current.impressions) / 2;
  const fromImpressions = Math.round((current.impressions - prior.impressions) * meanCtr * 100) / 100;
  return { net, fromImpressions, fromCtr: Math.round((net - fromImpressions) * 100) / 100 };
}

const training = 3;
const calibration = 9;
const trials = 4;
const daysPerWeek = 7;
export const outlookDays = daysPerWeek * (training + calibration + trials);
const dayMs = 86_400_000;

/** Ordered, daily imported totals. Anchor all weeks at the last reporting date. */
export function weeklyClickOutlook(history: { date: string; clicks: number }[]): WeeklyClickOutlook {
  const end = Date.parse(history.at(-1)?.date ?? '');
  const daily = history.slice(-outlookDays).filter(d => end - Date.parse(d.date) < outlookDays * dayMs);
  const model = 'weekly_median_v1';
  if (daily.length !== outlookDays || daily.some((d, i) => end - Date.parse(d.date) !== (outlookDays - i - 1) * dayMs)) {
    return { model, daysRequired: outlookDays, observedDays: daily.length, reason: 'incomplete',
      next: null, anomaly: null, backtest: null, weeks: [] };
  }
  const weeks: ClickWeek[] = [];
  const errors: number[] = [];
  let covered = 0, error = 0, baseline = 0;
  function median() {
    const recent = weeks.slice(-training).map(w => w.clicks).sort((a, b) => a - b);
    return recent[1]!;
  }
  function predict() {
    const estimate = median();
    // 8th of the previous 9 absolute errors. A nominal 80% band, without
    // assuming time series residuals are independent or normally distributed.
    const radius = errors.slice(-calibration).sort((a, b) => a - b)[7]!;
    return { estimate, low: Math.max(0, estimate - radius), high: estimate + radius };
  }
  for (let i = 0; i < daily.length; i += daysPerWeek) {
    const week = daily.slice(i, i + daysPerWeek);
    const clicks = week.reduce((sum, d) => sum + d.clicks, 0);
    const prediction = errors.length >= calibration ? predict() : null;
    if (weeks.length >= training) {
      const estimate = prediction?.estimate ?? median();
      const miss = Math.abs(estimate - clicks);
      if (prediction) {
        error += miss;
        baseline += Math.abs(weeks.at(-1)!.clicks - clicks);
        if (clicks >= prediction.low && clicks <= prediction.high) covered++;
      }
      errors.push(miss);
    }
    weeks.push({ from: week[0]!.date, to: week.at(-1)!.date, clicks, prediction });
  }
  const last = weeks.at(-1)!;
  const after = (days: number) => new Date(Date.parse(last.to) + days * dayMs).toISOString().slice(0, 10);
  const band = last.prediction!;
  const outlook = predict();
  const reason = covered < 3 ? 'unstable' : error > baseline ? 'weaker_than_baseline'
    : outlook.low === outlook.high ? 'flat' : null;
  return {
    model, weeks, daysRequired: outlookDays, observedDays: daily.length, reason,
    anomaly: last.clicks > band.high ? 'above' : last.clicks < band.low ? 'below' : null,
    backtest: { meanAbsoluteError: error / trials, baselineError: baseline / trials, covered, trials },
    next: reason ? null : { from: after(1), to: after(daysPerWeek), ...outlook },
  };
}
