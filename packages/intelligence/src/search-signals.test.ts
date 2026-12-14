import { describe, expect, it } from 'vitest';
import { measureClickChange, weeklyClickOutlook } from './search-signals.js';

describe('Search performance attribution', () => {
  it('separates offsetting changes in impressions and CTR and reconciles to the click difference', () => {
    expect(measureClickChange({ clicks: 10, impressions: 100 }, { clicks: 10, impressions: 200 }))
      .toEqual({ net: 0, fromImpressions: 7.5, fromCtr: -7.5 });
  });
});

describe('Weekly click outlook', () => {
  const daily = Array.from({ length: 112 }, (_, index) => ({
    date: new Date(Date.UTC(2025, 0, 1 + index)).toISOString().slice(0, 10),
    clicks: index % 14 < 7 ? 1 : 2,
  }));

  it('reports the empirical range, error against a previous-week baseline and dated evidence', () => {
    expect(weeklyClickOutlook(daily)).toMatchObject({
      reason: null,
      next: { from: '2025-04-23', to: '2025-04-29', estimate: 14, low: 7, high: 21 },
      backtest: { meanAbsoluteError: 7, baselineError: 7, covered: 4, trials: 4 },
      anomaly: null,
    });
  });

  it('withholds the forecast and all tests across missing calendar dates, even with older observations', () => {
    for (const rows of [[], daily.slice(1), [{ date: '2024-12-31', clicks: 10 }, ...daily.filter((_, i) => i !== 27)]]) {
      expect(weeklyClickOutlook(rows)).toMatchObject({
        daysRequired: 112, observedDays: rows.length ? 111 : 0, reason: 'incomplete',
        next: null, anomaly: null, backtest: null, weeks: [],
      });
    }
  });

  it('identifies an unusual week without leaking its results into its forecast or range', () => {
    const spike = weeklyClickOutlook(daily.map((row, i) => i < 105 ? row : { ...row, clicks: 5 }));
    expect(spike.weeks.at(-1)).toMatchObject({
      clicks: 35, prediction: { estimate: 7, low: 0, high: 14 },
    });
    expect(spike).toMatchObject({ anomaly: 'above', backtest: { covered: 3 } });
    const drop = weeklyClickOutlook(daily.map((row, i) => ({ ...row, clicks: i < 105 ? 10 + row.clicks : 0 })));
    expect(drop).toMatchObject({ anomaly: 'below', backtest: { covered: 3 } });
  });

  it('withholds unreliable estimates while preserving observed values and test results', () => {
    const trend = (values: number[]) => weeklyClickOutlook(
      daily.map((d, i) => ({ ...d, clicks: values[Math.floor(i / 7)]! })));
    expect(trend(Array(16).fill(0))).toMatchObject({ reason: 'flat', next: null, backtest: { covered: 4 } });
    expect(trend([...Array(12).fill(0), 1, 2, 4, 8]))
      .toMatchObject({ reason: 'unstable', next: null, backtest: { covered: 0 } });
    expect(trend(Array.from({ length: 16 }, (_, i) => i)))
      .toMatchObject({ reason: 'weaker_than_baseline', next: null, backtest: { covered: 4, baselineError: 7, meanAbsoluteError: 14 } });
  });
});
