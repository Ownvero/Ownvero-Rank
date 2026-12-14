export type ClickChange = { net: number; fromImpressions: number; fromCtr: number };

type DateSpan = { from: string; to: string };
type Estimate = { estimate: number; low: number; high: number };
export type ClickWeek = DateSpan & { clicks: number; prediction: Estimate | null };
export type WeeklyClickOutlook = {
  model: 'weekly_median_v1';
  daysRequired: number;
  observedDays: number;
  reason: 'incomplete' | 'unstable' | 'flat' | 'weaker_than_baseline' | null;
  weeks: ClickWeek[];
  next: DateSpan & Estimate | null;
  backtest: { meanAbsoluteError: number; baselineError: number; covered: number; trials: number } | null;
  anomaly: 'above' | 'below' | null;
};
