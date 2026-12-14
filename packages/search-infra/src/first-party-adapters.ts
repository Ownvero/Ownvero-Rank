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

export interface GscQueryRow {
  query: string;
  page: string | null;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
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
    clicks: Number(r.clicks ?? 0),
    impressions: Number(r.impressions ?? 0),
    ctr: Math.round(Number(r.ctr ?? 0) * 10000) / 10000,
    position: Math.round(Number(r.position ?? 0) * 10) / 10,
    dataOrigin: 'live_observed',
  }));
}

export interface Ga4ChannelLandingRow {
  sessionSource: string;
  landingPage: string;
  sessions: number;
  conversions: number;
  totalRevenue: number;
  isAiReferral: boolean;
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
    const src = r.dimensionValues?.[0]?.value ?? '';
    return {
      sessionSource: src,
      landingPage: r.dimensionValues?.[1]?.value ?? '/',
      sessions: Number(r.metricValues?.[0]?.value ?? 0),
      conversions: Number(r.metricValues?.[1]?.value ?? 0),
      totalRevenue: Number(r.metricValues?.[2]?.value ?? 0),
      isAiReferral: /chatgpt|openai|perplexity|claude\.ai|gemini|copilot|grok/i.test(src),
      dataOrigin: 'live_observed',
    };
  });
}

export interface BingQueryRow {
  query: string;
  clicks: number;
  impressions: number;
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
    clicks: Number(r.Clicks ?? 0),
    impressions: Number(r.Impressions ?? 0),
    avgImpressionPosition: typeof r.AvgImpressionPosition === 'number' ? r.AvgImpressionPosition : null,
    dataOrigin: 'live_observed',
  }));
}

export interface BusinessProfileSnapshot {
  locationName: string;
  websiteClicks: number;
  callClicks: number;
  directionRequests: number;
  searchImpressions: number;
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
        timeSeries?: { datedValues?: Array<{ value?: string | number }> };
      }>;
    }>;
  };
  const totals: Record<string, number> = {};
  for (const group of data.multiDailyMetricTimeSeries ?? []) {
    for (const s of group.dailyMetricTimeSeries ?? []) {
      const sum = (s.timeSeries?.datedValues ?? []).reduce((acc, v) => acc + Number(v.value ?? 0), 0);
      if (s.dailyMetric) totals[s.dailyMetric] = (totals[s.dailyMetric] ?? 0) + sum;
    }
  }
  return {
    locationName: params.locationId,
    websiteClicks: totals.WEBSITE_CLICKS ?? 0,
    callClicks: totals.CALL_CLICKS ?? 0,
    directionRequests: totals.BUSINESS_DIRECTION_REQUESTS ?? 0,
    searchImpressions: totals.BUSINESS_IMPRESSIONS_DESKTOP_SEARCH ?? 0,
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
  const pct = (s?: number | null) => (typeof s === 'number' ? Math.round(s * 100) : null);

  return {
    url: params.url,
    strategy,
    performanceScore: pct(cats.performance?.score),
    accessibilityScore: pct(cats.accessibility?.score),
    bestPracticesScore: pct(cats['best-practices']?.score),
    seoScore: pct(cats.seo?.score),
    lcpMs: typeof audits['largest-contentful-paint']?.numericValue === 'number' ? Math.round(audits['largest-contentful-paint'].numericValue) : null,
    cls: typeof audits['cumulative-layout-shift']?.numericValue === 'number' ? Math.round(audits['cumulative-layout-shift'].numericValue * 1000) / 1000 : null,
    inpMs: typeof audits['interaction-to-next-paint']?.numericValue === 'number' ? Math.round(audits['interaction-to-next-paint'].numericValue) : null,
    ttfbMs: typeof audits['server-response-time']?.numericValue === 'number' ? Math.round(audits['server-response-time'].numericValue) : null,
    measuredAt: new Date().toISOString(),
    dataOrigin: 'live_observed',
  };
}
