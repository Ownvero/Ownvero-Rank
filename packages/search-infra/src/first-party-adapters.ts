import { SearchProviderUnavailableError, type FetchLike } from './dataforseo-adapter.js';

/**
 * First-Party Search, Analytics, Local & Lighthouse Adapters
 * (adapted from iannuttall/seo & Canonry integration interfaces).
 * - Google Search Console (Search Analytics API v3)
 * - Google Analytics 4 (Data API v1beta)
 * - Bing Webmaster Tools API
 * - Google Business Profile (My Business Performance / Locations API)
 * - Google PageSpeed Insights / Lighthouse API v5
 *
 * Every adapter fails honestly with SearchProviderUnavailableError and exact
 * credential setup instructions when no token is stored in the encrypted vault.
 */

// First-party APIs return a mix of numbers and decimal strings. Only an
// explicitly supplied value in the metric's domain is a measurement.
function metric(value: unknown, kind: 'count' | 'fraction' | 'position' | 'revenue' | 'nonnegative'): number | null {
  const n = typeof value === 'string' && /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value) ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > Number.MAX_SAFE_INTEGER) return null;
  if (kind === 'revenue') return n; // Includes refunds.
  if (n < 0 || (kind === 'count' && !Number.isInteger(n)) ||
      (kind === 'position' && n < 1) || (kind === 'fraction' && n > 1)) return null;
  return n;
}

function rounded(n: number | null, scale: number): number | null {
  return n === null ? null : Math.round(n * scale) / scale;
}

function dimension(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

export interface GscQueryRow {
  query: string;
  page: string | null;
  clicks: number | null;
  impressions: number | null;
  ctr: number | null;
  position: number | null;
  dataOrigin: 'live_observed';
}

export async function fetchGoogleSearchConsoleQueries(params: {
  accessToken?: string;
  siteUrl: string;
  startDate: string;
  endDate: string;
  rowLimit?: number;
  fetchImpl?: FetchLike;
}): Promise<GscQueryRow[]> {
  if (!params.accessToken?.trim()) {
    throw new SearchProviderUnavailableError(
      'Google Search Console OAuth token is not configured',
      'Store a Google Search Console OAuth access token under provider "gsc" in Settings → Integrations, or import a GSC CSV export.',
    );
  }
  const fetchFn = params.fetchImpl ?? fetch;
  const encoded = encodeURIComponent(params.siteUrl);
  const resp = await fetchFn(
    `https://www.googleapis.com/webmasters/v3/sites/${encoded}/searchAnalytics/query`,
    {
      method: 'POST',
      redirect: 'error', signal: AbortSignal.timeout(25_000),
      headers: {
        Authorization: `Bearer ${params.accessToken.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        startDate: params.startDate,
        endDate: params.endDate,
        dimensions: ['query', 'page'],
        rowLimit: Math.min(250, params.rowLimit ?? 100),
      }),
    },
  );
  if (!resp.ok) throw new Error(`GSC API HTTP ${resp.status}`);
  const data = (await resp.json()) as {
    rows?: Array<{ keys?: string[]; clicks?: number; impressions?: number; ctr?: number; position?: number }>;
  };
  return (data.rows ?? []).map((r) => ({
    query: r.keys?.[0] ?? '',
    page: r.keys?.[1] ?? null,
    clicks: metric(r.clicks, 'count'),
    impressions: metric(r.impressions, 'count'),
    ctr: rounded(metric(r.ctr, 'fraction'), 10000),
    position: rounded(metric(r.position, 'position'), 10),
    dataOrigin: 'live_observed',
  }));
}

export interface Ga4ChannelLandingRow {
  sessionSource: string | null;
  landingPage: string | null;
  sessions: number | null;
  conversions: number | null;
  totalRevenue: number | null;
  isAiReferral: boolean | null;
  dataOrigin: 'live_observed';
}

export async function fetchGa4SearchTraffic(params: {
  accessToken?: string;
  propertyId: string;
  startDate: string;
  endDate: string;
  fetchImpl?: FetchLike;
}): Promise<Ga4ChannelLandingRow[]> {
  if (!params.accessToken?.trim()) {
    throw new SearchProviderUnavailableError(
      'Google Analytics 4 OAuth token is not configured',
      'Store a GA4 Data API OAuth token under provider "ga4" in Settings → Integrations.',
    );
  }
  const fetchFn = params.fetchImpl ?? fetch;
  const resp = await fetchFn(
    `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(params.propertyId)}:runReport`,
    {
      method: 'POST',
      redirect: 'error', signal: AbortSignal.timeout(25_000),
      headers: {
        Authorization: `Bearer ${params.accessToken.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        dateRanges: [{ startDate: params.startDate, endDate: params.endDate }],
        dimensions: [{ name: 'sessionSource' }, { name: 'landingPage' }],
        metrics: [{ name: 'sessions' }, { name: 'conversions' }, { name: 'totalRevenue' }],
        limit: 100,
      }),
    },
  );
  if (!resp.ok) throw new Error(`GA4 Data API HTTP ${resp.status}`);
  const data = (await resp.json()) as {
    rows?: Array<{
      dimensionValues?: Array<{ value?: string }>;
      metricValues?: Array<{ value?: string }>;
    }>;
  };
  return (data.rows ?? []).map((r) => {
    const src = dimension(r.dimensionValues?.[0]?.value);
    return {
      sessionSource: src,
      landingPage: dimension(r.dimensionValues?.[1]?.value),
      sessions: metric(r.metricValues?.[0]?.value, 'count'),
      conversions: metric(r.metricValues?.[1]?.value, 'nonnegative'),
      totalRevenue: metric(r.metricValues?.[2]?.value, 'revenue'),
      isAiReferral: src === null ? null : /chatgpt|openai|perplexity|claude\.ai|gemini|copilot|grok/i.test(src),
      dataOrigin: 'live_observed',
    };
  });
}

export interface BingQueryRow {
  query: string;
  clicks: number | null;
  impressions: number | null;
  avgImpressionPosition: number | null;
  dataOrigin: 'live_observed';
}

export async function fetchBingWebmasterQueries(params: {
  apiKey?: string;
  siteUrl: string;
  fetchImpl?: FetchLike;
}): Promise<BingQueryRow[]> {
  if (!params.apiKey?.trim()) {
    throw new SearchProviderUnavailableError(
      'Bing Webmaster Tools API key is not configured',
      'Store your Bing Webmaster API key under provider "bing_webmaster" in Settings → Integrations.',
    );
  }
  const fetchFn = params.fetchImpl ?? fetch;
  const url = `https://ssl.bing.com/webmaster/api.svc/json/GetQueryStats?apikey=${encodeURIComponent(params.apiKey.trim())}&siteUrl=${encodeURIComponent(params.siteUrl)}`;
  const resp = await fetchFn(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) });
  if (!resp.ok) throw new Error(`Bing Webmaster API HTTP ${resp.status}`);
  const data = (await resp.json()) as {
    d?: Array<{ Query?: string; Clicks?: number; Impressions?: number; AvgImpressionPosition?: number }>;
  };
  return (data.d ?? []).map((r) => ({
    query: r.Query ?? '',
    clicks: metric(r.Clicks, 'count'),
    impressions: metric(r.Impressions, 'count'),
    avgImpressionPosition: metric(r.AvgImpressionPosition, 'position'),
    dataOrigin: 'live_observed',
  }));
}

interface ProfilePoint {
  date?: { year: number; month: number; day: number };
  value?: string | number;
}

function profileCount(point: ProfilePoint | null): number | null {
  if (point?.value !== undefined) return metric(point.value, 'count');
  // Google omits the value for zero on a dated point. An absent series is unknown.
  // https://businessprofileperformance.googleapis.com/$discovery/rest?version=v1#DatedValue
  if (!point?.date) return null;
  const { year, month, day } = point.date;
  if (![year, month, day].every(Number.isInteger)) return null;
  const stamp = new Date(Date.UTC(year, month - 1, day));
  return stamp.getUTCFullYear() === year && stamp.getUTCMonth() + 1 === month && stamp.getUTCDate() === day
    ? 0 : null;
}

export interface BusinessProfileSnapshot {
  locationName: string;
  websiteClicks: number | null;
  callClicks: number | null;
  directionRequests: number | null;
  searchImpressions: number | null;
  dataOrigin: 'live_observed';
}

export async function fetchGoogleBusinessProfileMetrics(params: {
  accessToken?: string;
  locationId: string;
  days?: number;
  fetchImpl?: FetchLike;
}): Promise<BusinessProfileSnapshot> {
  if (!params.accessToken?.trim()) {
    throw new SearchProviderUnavailableError(
      'Google Business Profile OAuth token is not configured',
      'Store a Google Business Profile OAuth token under provider "gbp" in Settings → Integrations.',
    );
  }
  const fetchFn = params.fetchImpl ?? fetch;
  const end = new Date();
  const start = new Date(Date.now() - Math.max(1, Math.min(180, params.days ?? 30)) * 86_400_000);
  const rangeParams =
    `&dailyRange.startDate.year=${start.getUTCFullYear()}` +
    `&dailyRange.startDate.month=${start.getUTCMonth() + 1}` +
    `&dailyRange.startDate.day=${start.getUTCDate()}` +
    `&dailyRange.endDate.year=${end.getUTCFullYear()}` +
    `&dailyRange.endDate.month=${end.getUTCMonth() + 1}` +
    `&dailyRange.endDate.day=${end.getUTCDate()}`;
  const url = `https://businessprofileperformance.googleapis.com/v1/locations/${encodeURIComponent(params.locationId)}:fetchMultiDailyMetricsTimeSeries?dailyMetrics=WEBSITE_CLICKS&dailyMetrics=CALL_CLICKS&dailyMetrics=BUSINESS_DIRECTION_REQUESTS&dailyMetrics=BUSINESS_IMPRESSIONS_DESKTOP_SEARCH${rangeParams}`;
  const resp = await fetchFn(url, {
    redirect: 'error', signal: AbortSignal.timeout(20_000),
    headers: { Authorization: `Bearer ${params.accessToken.trim()}` },
  });
  if (!resp.ok) throw new Error(`GBP API HTTP ${resp.status}`);
  const data = (await resp.json()) as {
    multiDailyMetricTimeSeries?: Array<{
      dailyMetricTimeSeries?: Array<{
        dailyMetric?: string;
        timeSeries?: { datedValues?: ProfilePoint[] };
      }>;
    }>;
  };
  const totals = new Map<string, number | null>();
  for (const group of data.multiDailyMetricTimeSeries ?? []) {
    for (const s of group.dailyMetricTimeSeries ?? []) {
      const key = s.dailyMetric;
      if (!key || totals.get(key) === null) continue;
      const points = s.timeSeries?.datedValues;
      let sum: number | null = points?.length ? totals.get(key) ?? 0 : null;
      for (const point of points ?? []) {
        const count = profileCount(point);
        if (sum === null || count === null || !Number.isSafeInteger(sum + count)) {
          sum = null;
          break;
        }
        sum += count;
      }
      totals.set(key, sum);
    }
  }
  return {
    locationName: params.locationId,
    websiteClicks: totals.get('WEBSITE_CLICKS') ?? null,
    callClicks: totals.get('CALL_CLICKS') ?? null,
    directionRequests: totals.get('BUSINESS_DIRECTION_REQUESTS') ?? null,
    searchImpressions: totals.get('BUSINESS_IMPRESSIONS_DESKTOP_SEARCH') ?? null,
    dataOrigin: 'live_observed',
  };
}

export interface LighthouseMetrics {
  url: string;
  strategy: 'mobile' | 'desktop';
  performanceScore: number | null;
  accessibilityScore: number | null;
  bestPracticesScore: number | null;
  seoScore: number | null;
  lcpMs: number | null;
  cls: number | null;
  inpMs: number | null;
  ttfbMs: number | null;
  measuredAt: string;
  dataOrigin: 'live_observed';
}

export async function fetchLighthouseMetrics(params: {
  url: string;
  apiKey?: string;
  strategy?: 'mobile' | 'desktop';
  fetchImpl?: FetchLike;
}): Promise<LighthouseMetrics> {
  const strategy = params.strategy ?? 'mobile';
  const fetchFn = params.fetchImpl ?? fetch;
  const qs = new URLSearchParams({
    url: params.url,
    strategy,
  });
  qs.append('category', 'performance');
  qs.append('category', 'accessibility');
  qs.append('category', 'best-practices');
  qs.append('category', 'seo');
  if (params.apiKey?.trim()) qs.set('key', params.apiKey.trim());

  const resp = await fetchFn(
    `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${qs.toString()}`,
    { redirect: 'error', signal: AbortSignal.timeout(45_000) },
  );
  if (!resp.ok) {
    throw new SearchProviderUnavailableError(
      `PageSpeed Insights / Lighthouse API returned HTTP ${resp.status}`,
      'Add a Google PageSpeed API key under provider "google" in Settings → Integrations to avoid anonymous quota limits.',
    );
  }
  const data = (await resp.json()) as {
    lighthouseResult?: {
      categories?: Record<string, { score?: number | null }>;
      audits?: Record<string, { numericValue?: number | null }>;
    };
  };
  const cats = data.lighthouseResult?.categories ?? {};
  const audits = data.lighthouseResult?.audits ?? {};
  const pct = (score?: number | null) => {
    const value = metric(score, 'fraction');
    return value === null ? null : Math.round(value * 100);
  };
  const audit = (key: string, scale = 1) => rounded(metric(audits[key]?.numericValue, 'nonnegative'), scale);

  return {
    url: params.url,
    strategy,
    performanceScore: pct(cats.performance?.score),
    accessibilityScore: pct(cats.accessibility?.score),
    bestPracticesScore: pct(cats['best-practices']?.score),
    seoScore: pct(cats.seo?.score),
    lcpMs: audit('largest-contentful-paint'),
    cls: audit('cumulative-layout-shift', 1000),
    inpMs: audit('interaction-to-next-paint'),
    ttfbMs: audit('server-response-time'),
    measuredAt: new Date().toISOString(),
    dataOrigin: 'live_observed',
  };
}
