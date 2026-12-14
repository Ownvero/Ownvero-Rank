import { describe, expect, it } from 'vitest';
import {
  fetchBingWebmasterQueries, fetchGa4SearchTraffic, fetchGoogleBusinessProfileMetrics,
  fetchGoogleSearchConsoleQueries, fetchLighthouseMetrics,
} from './index.js';

const options = {
  accessToken: 'fixture', apiKey: 'fixture', siteUrl: 'https://acme.example/',
  startDate: '2026-11-01', endDate: '2026-11-30',
};
const fixture = (body: unknown): typeof fetch => async () => Response.json(body);

describe('first-party evidence distinguishes absent metrics from reported zero', () => {
  it('leaves missing or invalid Search Console metrics unknown', async () => {
    const rows = await fetchGoogleSearchConsoleQueries({ ...options, fetchImpl: fixture({ rows: [
      { keys: ['alpha'], clicks: 0, impressions: 500, ctr: 0, position: 9.42 },
      { keys: ['beta'] },
      { keys: ['gamma'], clicks: false, impressions: -1, ctr: 2, position: 0 },
    ] }) });
    expect(rows[0]).toMatchObject({ clicks: 0, impressions: 500, ctr: 0, position: 9.4 });
    for (const row of rows.slice(1)) expect(row).toMatchObject({ clicks: null, impressions: null, ctr: null, position: null });
  });

  it('preserves explicit Bing zeros and withholds invalid counts and ranks', async () => {
    const rows = await fetchBingWebmasterQueries({ ...options, fetchImpl: fixture({ d: [
      { Query: 'alpha', Clicks: 0, Impressions: 0 },
      { Query: 'beta', Impressions: 1.25, AvgImpressionPosition: -1 },
    ] }) });
    expect(rows[0]).toMatchObject({ clicks: 0, impressions: 0, avgImpressionPosition: null });
    expect(rows[1]).toMatchObject({ clicks: null, impressions: null, avgImpressionPosition: null });
  });

  it('does not attribute missing Analytics dimensions to the home page or make up revenue', async () => {
    const rows = await fetchGa4SearchTraffic({ ...options, propertyId: '1', fetchImpl: fixture({ rows: [
      { metricValues: [{ value: '0' }, { value: '1.25' }, { value: '-24.58' }] },
      { metricValues: [{ value: ' ' }, { value: 'NaN' }] },
    ] }) });
    expect(rows[0]).toMatchObject({ landingPage: null, sessionSource: null, isAiReferral: null,
      sessions: 0, conversions: 1.25, totalRevenue: -24.58 });
    expect(rows[1]).toMatchObject({ sessions: null, conversions: null, totalRevenue: null });
  });

  it('honours the Business Profile dated zero rule without inferring missing series or partial sums', async () => {
    const snapshot = await fetchGoogleBusinessProfileMetrics({ ...options, locationId: '1', fetchImpl: fixture({
      multiDailyMetricTimeSeries: [{ dailyMetricTimeSeries: [
        { dailyMetric: 'WEBSITE_CLICKS', timeSeries: { datedValues: [{ date: { year: 2026, month: 11, day: 1 } }] } },
        { dailyMetric: 'CALL_CLICKS', timeSeries: { datedValues: [{ value: '3' }, { value: '' }] } },
        { dailyMetric: 'BUSINESS_DIRECTION_REQUESTS', timeSeries: { datedValues: [] } },
      ] }],
    }) });
    expect(snapshot).toMatchObject({ websiteClicks: 0, callClicks: null, directionRequests: null, searchImpressions: null });
  });

  it('does not treat malformed or missing dates as implicit Business Profile zeros', async () => {
    const snapshot = await fetchGoogleBusinessProfileMetrics({ ...options, locationId: '1', fetchImpl: fixture({
      multiDailyMetricTimeSeries: [{ dailyMetricTimeSeries: [
        { dailyMetric: 'CALL_CLICKS', timeSeries: { datedValues: [{ date: { year: 2026, month: 2, day: 29 } }] } },
        { dailyMetric: 'BUSINESS_DIRECTION_REQUESTS', timeSeries: { datedValues: [{}] } },
      ] }],
    }) });
    expect(snapshot).toMatchObject({ callClicks: null, directionRequests: null });
  });

  it('keeps valid Lighthouse zero scores and discards out of range or missing lab values', async () => {
    const metrics = await fetchLighthouseMetrics({ ...options, url: options.siteUrl, fetchImpl: fixture({
      lighthouseResult: { categories: { performance: { score: 0 }, accessibility: { score: 123 } },
        audits: { 'largest-contentful-paint': { numericValue: -1 } } },
    }) });
    expect(metrics).toMatchObject({ performanceScore: 0, accessibilityScore: null, lcpMs: null, cls: null });
  });
});
