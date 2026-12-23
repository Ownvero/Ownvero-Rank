import { assertStandardSerpQuery, dataForSeoLocation, normalizeHostname, reportedUsdCents } from '@ownvero-rank/contracts';
import { classifyKeywordIntent, type SearchIntent } from './seo-adapters.js';

/**
 * DataForSEO v3 Search Intelligence Adapter (adapted from every-app/open-seo & Canonry/canonry patterns).
 * Supports Keyword Explorer, Live SERP Analysis (incl. AI Overviews & PAA), Domain Explorer,
 * Competitor Discovery, Backlinks, and Content Gaps.
 *
 * Honesty invariant: unknown metrics remain `null` — never substituted with fabricated defaults.
 */

export class SearchProviderUnavailableError extends Error {
  readonly code = 'PROVIDER_UNAVAILABLE';
  constructor(
    message: string,
    public readonly remediation: string,
  ) {
    super(message);
  }
}

export interface DataForSeoCredentials {
  /** Either "login:password" or a base64 Basic token stored in the encrypted vault under provider=dataforseo. */
  rawKey: string;
}

export interface KeywordMetricRecord {
  term: string;
  intent: SearchIntent;
  monthlyVolume: number | null;
  difficulty: number | null;
  cpcPence: number | null;
  competitionLevel: string | null;
  monthlyTrends: Array<{ year: number; month: number; searchVolume: number }>;
  relatedQuestions: string[];
  dataOrigin: 'live_observed';
}

export interface SerpOrganicItem {
  rank: number;
  url: string;
  domain: string;
  title: string;
  description: string | null;
}

export interface SerpAnalysisResult {
  term: string;
  market: string;
  language: string;
  aiOverviewPresent: boolean;
  aiOverviewText: string | null;
  aiOverviewCitations: Array<{ url: string; domain: string; title?: string }>;
  peopleAlsoAsk: string[];
  serpFeatures: string[];
  organicResults: SerpOrganicItem[];
  brandRank: number | null;
  brandUrl: string | null;
  costCents: number;
  dataOrigin: 'live_observed';
}

export interface DomainExplorerResult {
  domain: string;
  market: string;
  organicKeywordsTotal: number | null;
  estimatedTrafficMonthly: number | null;
  backlinksTotal: number | null;
  referringDomainsTotal: number | null;
  domainRank: number | null;
  topKeywords: Array<{
    term: string;
    rank: number | null;
    monthlyVolume: number | null;
    difficulty: number | null;
    cpcPence: number | null;
    url: string | null;
  }>;
  competitors: Array<{
    domain: string;
    avgPosition: number | null;
    intersections: number;
    estimatedTraffic: number | null;
  }>;
  costCents: number;
  dataOrigin: 'live_observed';
}

export interface BacklinkItem {
  sourceDomain: string;
  sourceUrl: string;
  targetUrl: string;
  anchorText: string | null;
  domainRank: number | null;
  isDofollow: boolean;
  isLost: boolean;
  dataOrigin: 'live_observed';
}

export interface ContentGapItem {
  term: string;
  intent: SearchIntent;
  monthlyVolume: number | null;
  difficulty: number | null;
  brandRank: number | null;
  competitorRanks: Array<{ domain: string; rank: number }>;
}

function languageCodeFor(language: string): string {
  return (language.split('-')[0] || 'en').toLowerCase();
}

function buildAuthHeader(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (!trimmed) {
    throw new SearchProviderUnavailableError(
      'No DataForSEO credentials configured',
      'Add DataForSEO credentials ("login:password" or base64 token) in Settings → Integrations.',
    );
  }
  if (trimmed.includes(':')) {
    return `Basic ${Buffer.from(trimmed, 'utf8').toString('base64')}`;
  }
  return trimmed.startsWith('Basic ') ? trimmed : `Basic ${trimmed}`;
}

export type FetchLike = typeof fetch;

export class DataForSeoClient {
  private readonly authHeader: string;
  private readonly baseUrl: string;
  private readonly fetchFn: FetchLike;
  private readonly beforeDispatch?: () => Promise<void>;

  constructor(
    rawKey: string | undefined,
    opts?: { baseUrl?: string; fetchImpl?: FetchLike; beforeDispatch?: () => Promise<void> },
  ) {
    if (!rawKey?.trim()) {
      throw new SearchProviderUnavailableError(
        'No DataForSEO credentials are stored for this workspace',
        'Store your DataForSEO API credentials ("login:password") in Settings → Integrations, or import keyword/backlink CSVs.',
      );
    }
    this.authHeader = buildAuthHeader(rawKey);
    this.baseUrl = opts?.baseUrl ?? 'https://api.dataforseo.com';
    if (this.baseUrl !== 'https://api.dataforseo.com') throw new Error('Unsupported DataForSEO credential destination.');
    this.fetchFn = opts?.fetchImpl ?? fetch;
    this.beforeDispatch = opts?.beforeDispatch;
  }

  private async post<T>(path: string, body: unknown[]): Promise<{ tasks: T[]; costCents: number }> {
    await this.beforeDispatch?.();
    const resp = await this.fetchFn(`${this.baseUrl}${path}`, {
      method: 'POST', redirect: 'error',
      signal: AbortSignal.timeout(30_000),
      headers: {
        Authorization: this.authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (!resp.ok) {
      throw new Error(`DataForSEO HTTP ${resp.status} on ${path}`);
    }
    const json = (await resp.json()) as {
      status_code?: number;
      status_message?: string;
      cost?: number;
      tasks?: T[];
    };
    if (json.status_code !== 20000 || !Array.isArray(json.tasks) || json.tasks.length !== body.length
      || json.tasks.some(task => {
        const entry = task as { status_code?: number; result?: unknown[] };
        return (entry.status_code != null && entry.status_code !== 20000) || !Array.isArray(entry.result);
      })) throw new Error('DataForSEO task incomplete or unsuccessful.');
    return { tasks: json.tasks, costCents: reportedUsdCents(json.cost) };
  }

  async exploreKeywords(params: {
    seeds: string[];
    market: string;
    language: string;
    brandAliases?: string[];
    limit?: number;
  }): Promise<{ keywords: KeywordMetricRecord[]; costCents: number }> {
    const loc = dataForSeoLocation(params.market);
    const lang = languageCodeFor(params.language);
    const uniqueSeeds = Array.from(new Set(params.seeds.map((s) => s.trim()).filter(Boolean))).slice(0, 5);
    if (uniqueSeeds.length === 0) return { keywords: [], costCents: 0 };
    const perSeedLimit = Math.min(100, Math.max(5, Math.ceil((params.limit ?? 30) / uniqueSeeds.length)));
    const { tasks, costCents } = await this.post<{
      result?: Array<{
        items?: Array<{
          keyword?: string;
          keyword_info?: {
            search_volume?: number | null;
            cpc?: number | null;
            competition_level?: string | null;
            monthly_searches?: Array<{ year: number; month: number; search_volume: number }>;
          };
          keyword_properties?: { keyword_difficulty?: number | null };
          search_intent_info?: { main_intent?: string | null };
        }>;
      }>;
    }>(
      '/v3/dataforseo_labs/google/keyword_suggestions/live',
      uniqueSeeds.map((seed) => ({
        keyword: seed,
        location_code: loc,
        language_code: lang,
        include_seed_keyword: true,
        limit: perSeedLimit,
      })),
    );

    const seenTerms = new Set<string>();
    const items = tasks.flatMap((t) => t.result?.[0]?.items ?? []);
    const keywords: KeywordMetricRecord[] = items
      .filter((i) => {
        if (typeof i.keyword !== 'string' || !i.keyword.trim()) return false;
        const norm = i.keyword.trim().toLowerCase();
        if (seenTerms.has(norm)) return false;
        seenTerms.add(norm);
        return true;
      })
      .slice(0, Math.min(100, params.limit ?? 30))
      .map((i) => {
        const term = i.keyword!.trim();
        const info = i.keyword_info;
        const cpcVal = typeof info?.cpc === 'number' ? Math.round(info.cpc * 100) : null;
        const rawIntent = i.search_intent_info?.main_intent?.toLowerCase();
        const intent: SearchIntent =
          rawIntent === 'commercial' || rawIntent === 'informational' || rawIntent === 'transactional' || rawIntent === 'navigational'
            ? rawIntent
            : classifyKeywordIntent(term, params.brandAliases);

        return {
          term,
          intent,
          monthlyVolume: typeof info?.search_volume === 'number' ? info.search_volume : null,
          difficulty:
            typeof i.keyword_properties?.keyword_difficulty === 'number'
              ? Math.round(i.keyword_properties.keyword_difficulty)
              : null,
          cpcPence: cpcVal,
          competitionLevel: info?.competition_level ?? null,
          monthlyTrends: (info?.monthly_searches ?? []).map((m) => ({
            year: m.year,
            month: m.month,
            searchVolume: m.search_volume,
          })),
          relatedQuestions: [],
          dataOrigin: 'live_observed',
        };
      });

    return { keywords, costCents };
  }

  async analyzeSerp(params: {
    term: string;
    market: string;
    language: string;
    brandDomains?: readonly string[];
    engine?: 'google' | 'bing';
  }): Promise<SerpAnalysisResult> {
    assertStandardSerpQuery(params.term);
    const loc = dataForSeoLocation(params.market);
    const lang = languageCodeFor(params.language);
    const endpoint =
      params.engine === 'bing'
        ? '/v3/serp/bing/organic/live/advanced'
        : '/v3/serp/google/organic/live/advanced';

    const { tasks, costCents } = await this.post<{
      result?: Array<{
        item_types?: string[];
        items?: Array<{
          type?: string;
          rank_group?: number;
          rank_absolute?: number;
          url?: string;
          domain?: string;
          title?: string;
          description?: string;
          markdown?: string;
          text?: string;
          references?: Array<{ url?: string; domain?: string; title?: string }>;
          items?: Array<{ title?: string; url?: string; domain?: string }>;
        }>;
      }>;
    }>(endpoint, [
      {
        keyword: params.term,
        location_code: loc,
        language_code: lang,
        depth: 20,
      },
    ]);

    const res = tasks[0]?.result?.[0];
    const items = res?.items ?? [];
    const serpFeatures = res?.item_types ?? [];

    const organicResults: SerpOrganicItem[] = [];
    const peopleAlsoAsk: string[] = [];
    let aiOverviewPresent = false;
    let aiOverviewText: string | null = null;
    const aiOverviewCitations: Array<{ url: string; domain: string; title?: string }> = [];

    for (const item of items) {
      if (item.type === 'organic' && item.url) {
        organicResults.push({
          rank: item.rank_group ?? item.rank_absolute ?? organicResults.length + 1,
          url: item.url,
          domain: normalizeHostname(item.domain ?? item.url),
          title: item.title ?? '',
          description: item.description ?? null,
        });
      } else if (item.type === 'ai_overview') {
        aiOverviewPresent = true;
        aiOverviewText = item.markdown ?? item.text ?? null;
        for (const ref of item.references ?? []) {
          if (ref.url) {
            aiOverviewCitations.push({
              url: ref.url,
              domain: normalizeHostname(ref.domain ?? ref.url),
              title: ref.title,
            });
          }
        }
      } else if (item.type === 'people_also_ask') {
        for (const q of item.items ?? []) {
          if (q.title) peopleAlsoAsk.push(q.title);
        }
      }
    }

    const brandTargets = (params.brandDomains ?? []).map(normalizeHostname).filter(Boolean);
    const matchedBrand = organicResults.find((r) =>
      brandTargets.some((d) => r.domain === d || r.domain.endsWith(`.${d}`)),
    );

    return {
      term: params.term,
      market: params.market,
      language: params.language,
      aiOverviewPresent,
      aiOverviewText,
      aiOverviewCitations,
      peopleAlsoAsk,
      serpFeatures,
      organicResults,
      brandRank: matchedBrand?.rank ?? null,
      brandUrl: matchedBrand?.url ?? null,
      costCents,
      dataOrigin: 'live_observed',
    };
  }

  async exploreDomain(params: {
    domain: string;
    market: string;
    language: string;
  }): Promise<DomainExplorerResult> {
    const cleanDomain = normalizeHostname(params.domain);
    const loc = dataForSeoLocation(params.market);
    const lang = languageCodeFor(params.language);

    const [rankedRes, compRes] = await Promise.all([
      this.post<{
        result?: Array<{
          total_count?: number;
          metrics?: { organic?: { etv?: number; count?: number } };
          items?: Array<{
            keyword_data?: {
              keyword?: string;
              keyword_info?: { search_volume?: number | null; cpc?: number | null };
              keyword_properties?: { keyword_difficulty?: number | null };
            };
            ranked_serp_element?: {
              serp_item?: { rank_group?: number | null; url?: string | null };
            };
          }>;
        }>;
      }>('/v3/dataforseo_labs/google/ranked_keywords/live', [
        { target: cleanDomain, location_code: loc, language_code: lang, limit: 25 },
      ]),
      this.post<{
        result?: Array<{
          items?: Array<{
            domain?: string;
            avg_position?: number | null;
            intersections?: number;
            full_domain_metrics?: { organic?: { etv?: number | null } };
          }>;
        }>;
      }>('/v3/dataforseo_labs/google/competitors_domain/live', [
        { target: cleanDomain, location_code: loc, language_code: lang, limit: 10 },
      ]),
    ]);

    const r0 = rankedRes.tasks[0]?.result?.[0];
    const topKeywords = (r0?.items ?? [])
      .filter((i) => i.keyword_data?.keyword)
      .map((i) => ({
        term: i.keyword_data!.keyword!,
        rank: i.ranked_serp_element?.serp_item?.rank_group ?? null,
        monthlyVolume: i.keyword_data?.keyword_info?.search_volume ?? null,
        difficulty: i.keyword_data?.keyword_properties?.keyword_difficulty ?? null,
        cpcPence:
          typeof i.keyword_data?.keyword_info?.cpc === 'number'
            ? Math.round(i.keyword_data.keyword_info.cpc * 100)
            : null,
        url: i.ranked_serp_element?.serp_item?.url ?? null,
      }));

    const competitors = (compRes.tasks[0]?.result?.[0]?.items ?? [])
      .filter((c) => c.domain && normalizeHostname(c.domain) !== cleanDomain)
      .map((c) => ({
        domain: normalizeHostname(c.domain!),
        avgPosition: typeof c.avg_position === 'number' ? Math.round(c.avg_position * 10) / 10 : null,
        intersections: Number(c.intersections ?? 0),
        estimatedTraffic:
          typeof c.full_domain_metrics?.organic?.etv === 'number'
            ? Math.round(c.full_domain_metrics.organic.etv)
            : null,
      }));

    const costCents = Math.round((rankedRes.costCents + compRes.costCents) * 1e6) / 1e6;

    return {
      domain: cleanDomain,
      market: params.market,
      organicKeywordsTotal: typeof r0?.total_count === 'number' ? r0.total_count : null,
      estimatedTrafficMonthly:
        typeof r0?.metrics?.organic?.etv === 'number' ? Math.round(r0.metrics.organic.etv) : null,
      backlinksTotal: null,
      referringDomainsTotal: null,
      domainRank: null,
      topKeywords,
      competitors,
      costCents,
      dataOrigin: 'live_observed',
    };
  }

  async fetchBacklinks(params: { domain: string; limit?: number }): Promise<{
    backlinks: BacklinkItem[];
    costCents: number;
  }> {
    const cleanDomain = normalizeHostname(params.domain);
    const { tasks, costCents } = await this.post<{
      result?: Array<{
        items?: Array<{
          domain_from?: string;
          url_from?: string;
          url_to?: string;
          anchor?: string | null;
          domain_from_rank?: number | null;
          dofollow?: boolean;
          is_lost?: boolean;
        }>;
      }>;
    }>('/v3/backlinks/backlinks/live', [
      { target: cleanDomain, mode: 'as_is', limit: Math.min(100, params.limit ?? 30) },
    ]);

    const items = tasks[0]?.result?.[0]?.items ?? [];
    const backlinks: BacklinkItem[] = items
      .filter((i) => i.url_from && i.url_to)
      .map((i) => ({
        sourceDomain: normalizeHostname(i.domain_from ?? i.url_from!),
        sourceUrl: i.url_from!,
        targetUrl: i.url_to!,
        anchorText: i.anchor ?? null,
        domainRank: typeof i.domain_from_rank === 'number' ? i.domain_from_rank : null,
        isDofollow: i.dofollow !== false,
        isLost: Boolean(i.is_lost),
        dataOrigin: 'live_observed',
      }));

    return { backlinks, costCents };
  }
}

/**
 * Deterministic Content Gap finder across brand vs competitor keyword/SERP snapshots.
 * Works both on live DataForSEO outputs and on imported/persisted rankings without extra API spend.
 */
export function computeContentGaps(params: {
  brandDomains: readonly string[];
  serpSnapshots: ReadonlyArray<{
    term: string;
    monthlyVolume?: number | null;
    difficulty?: number | null;
    brandRank: number | null;
    topResults: ReadonlyArray<{ domain: string; rank: number }>;
  }>;
  competitorDomains: readonly string[];
}): ContentGapItem[] {
  const compSet = new Set(params.competitorDomains.map(normalizeHostname));
  const brandSet = new Set(params.brandDomains.map(normalizeHostname));
  const gaps: ContentGapItem[] = [];

  for (const snap of params.serpSnapshots) {
    const compRanks = snap.topResults
      .filter((r) => {
        const d = normalizeHostname(r.domain);
        return !brandSet.has(d) && (compSet.size === 0 || compSet.has(d)) && r.rank <= 10;
      })
      .map((r) => ({ domain: normalizeHostname(r.domain), rank: r.rank }));

    if (compRanks.length > 0 && (snap.brandRank === null || snap.brandRank > 10)) {
      gaps.push({
        term: snap.term,
        intent: classifyKeywordIntent(snap.term),
        monthlyVolume: snap.monthlyVolume ?? null,
        difficulty: snap.difficulty ?? null,
        brandRank: snap.brandRank,
        competitorRanks: compRanks,
      });
    }
  }

  return gaps.sort((a, b) => (b.monthlyVolume ?? -1) - (a.monthlyVolume ?? -1));
}
