import { describe, expect, it } from 'vitest';
import {
  computeContentGaps,
  DataForSeoClient,
  fetchBingWebmasterQueries,
  fetchGa4SearchTraffic,
  fetchGoogleBusinessProfileMetrics,
  fetchGoogleSearchConsoleQueries,
  fetchLighthouseMetrics,
  importBacklinksFromCsv,
  importKeywordsFromCsv,
  parseRobotsTxt,
  runMultiPageSiteCrawl,
  SearchProviderUnavailableError,
} from './index.js';
import type { SafeFetchResult } from './safe-http.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('@ownvero-rank/search-infra completion adapters & multi-page crawler', () => {
  it('DataForSEO client fails honestly without credentials and parses Keyword/SERP/Domain/Backlinks fixtures cleanly', async () => {
    expect(() => new DataForSeoClient(undefined)).toThrow(SearchProviderUnavailableError);

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('keyword_suggestions')) {
        return jsonResponse({
          status_code: 20000,
          cost: 0.015,
          tasks: [{
            result: [{
              items: [
                {
                  keyword: 'screenwriting software uk',
                  keyword_info: { search_volume: 1900, cpc: 2.4, competition_level: 'MEDIUM', monthly_searches: [{ year: 2026, month: 10, search_volume: 2100 }] },
                  keyword_properties: { keyword_difficulty: 42 },
                  search_intent_info: { main_intent: 'commercial' },
                },
                {
                  keyword: 'unknown metric keyword',
                  keyword_info: { search_volume: null, cpc: null },
                  keyword_properties: { keyword_difficulty: null },
                },
              ],
            }],
          }],
        });
      }
      if (url.includes('serp/google/organic')) {
        return jsonResponse({
          status_code: 20000,
          cost: 0.002,
          tasks: [{
            result: [{
              item_types: ['ai_overview', 'organic', 'people_also_ask'],
              items: [
                {
                  type: 'ai_overview',
                  markdown: 'Top screenwriting tools include Final Draft and Celtx.',
                  references: [{ url: 'https://finaldraft.com/', domain: 'finaldraft.com', title: 'Final Draft' }],
                },
                { type: 'organic', rank_group: 1, url: 'https://finaldraft.com/', domain: 'finaldraft.com', title: 'Final Draft' },
                { type: 'organic', rank_group: 4, url: 'https://acme-scripts.example/editor', domain: 'acme-scripts.example', title: 'Acme Scripts' },
                { type: 'people_also_ask', items: [{ title: 'What software do BBC screenwriters use?' }] },
              ],
            }],
          }],
        });
      }
      if (url.includes('ranked_keywords')) {
        return jsonResponse({
          status_code: 20000,
          cost: 0.01,
          tasks: [{
            result: [{
              total_count: 140,
              metrics: { organic: { etv: 3200 } },
              items: [{
                keyword_data: { keyword: 'screenplay formatting tool', keyword_info: { search_volume: 900, cpc: 1.5 }, keyword_properties: { keyword_difficulty: 35 } },
                ranked_serp_element: { serp_item: { rank_group: 3, url: 'https://acme-scripts.example/format' } },
              }],
            }],
          }],
        });
      }
      if (url.includes('competitors_domain')) {
        return jsonResponse({
          status_code: 20000,
          cost: 0.01,
          tasks: [{
            result: [{
              items: [{ domain: 'finaldraft.com', avg_position: 2.1, intersections: 48, full_domain_metrics: { organic: { etv: 95000 } } }],
            }],
          }],
        });
      }
      if (url.includes('backlinks/backlinks')) {
        return jsonResponse({
          status_code: 20000,
          cost: 0.02,
          tasks: [{
            result: [{
              items: [{ domain_from: 'nofilmschool.com', url_from: 'https://nofilmschool.com/tools', url_to: 'https://acme-scripts.example/', anchor: 'Acme Scripts', domain_from_rank: 78, dofollow: true, is_lost: false }],
            }],
          }],
        });
      }
      throw new Error(`Unexpected URL ${url}`);
    };

    const client = new DataForSeoClient('user:pass', { fetchImpl: mockFetch });
    const kw = await client.exploreKeywords({ seeds: ['screenwriting software'], market: 'UK', language: 'en-GB' });
    expect(kw.keywords).toHaveLength(2);
    expect(kw.keywords[0]?.monthlyVolume).toBe(1900);
    expect(kw.keywords[1]?.monthlyVolume).toBeNull(); // unknown metrics stay null!

    const serp = await client.analyzeSerp({ term: 'screenwriting software uk', market: 'UK', language: 'en-GB', brandDomains: ['acme-scripts.example'] });
    expect(serp.aiOverviewPresent).toBe(true);
    expect(serp.brandRank).toBe(4);
    expect(serp.peopleAlsoAsk).toContain('What software do BBC screenwriters use?');

    const domain = await client.exploreDomain({ domain: 'acme-scripts.example', market: 'UK', language: 'en-GB' });
    expect(domain.organicKeywordsTotal).toBe(140);
    expect(domain.competitors[0]?.domain).toBe('finaldraft.com');

    const bl = await client.fetchBacklinks({ domain: 'acme-scripts.example' });
    expect(bl.backlinks[0]?.sourceDomain).toBe('nofilmschool.com');

    const gaps = computeContentGaps({
      brandDomains: ['acme-scripts.example'],
      competitorDomains: ['finaldraft.com'],
      serpSnapshots: [
        { term: 'script breakdown tool', monthlyVolume: 1200, difficulty: 40, brandRank: null, topResults: [{ domain: 'finaldraft.com', rank: 2 }] },
      ],
    });
    expect(gaps).toHaveLength(1);
    expect(gaps[0]?.term).toBe('script breakdown tool');
  });

  it('blocks redirect forwarding on first-party requests', async () => {
    const hosts: string[] = [];
    const fetchImpl: typeof fetch = async (input, options) => {
      expect(options?.redirect).toBe('error');
      hosts.push(new URL(String(input)).hostname);
      return jsonResponse({ lighthouseResult: {} });
    };
    const options = { fetchImpl, accessToken: 'fixture', apiKey: 'fixture', siteUrl: 'https://acme.example/',
      startDate: '2026-10-01', endDate: '2026-10-31' };
    await fetchGoogleSearchConsoleQueries(options);
    await fetchGa4SearchTraffic({ ...options, propertyId: '123' });
    await fetchBingWebmasterQueries(options);
    await fetchGoogleBusinessProfileMetrics({ ...options, locationId: '123' });
    await fetchLighthouseMetrics({ ...options, url: options.siteUrl });
    expect(hosts).toEqual(['www.googleapis.com', 'analyticsdata.googleapis.com', 'ssl.bing.com',
      'businessprofileperformance.googleapis.com', 'www.googleapis.com']);
  });

  it('first-party adapters (GSC, GA4, Bing, GBP, Lighthouse) validate credentials and parse contract fixtures', async () => {
    await expect(fetchGoogleSearchConsoleQueries({ siteUrl: 'https://acme.example/', startDate: '2026-10-01', endDate: '2026-10-31' })).rejects.toThrow(SearchProviderUnavailableError);

    const gsc = await fetchGoogleSearchConsoleQueries({
      accessToken: 'tok',
      siteUrl: 'https://acme.example/',
      startDate: '2026-10-01',
      endDate: '2026-10-31',
      fetchImpl: async () => jsonResponse({ rows: [{ keys: ['script editor', 'https://acme.example/'], clicks: 120, impressions: 1800, ctr: 0.0667, position: 4.2 }] }),
    });
    expect(gsc[0]?.clicks).toBe(120);

    const ga4 = await fetchGa4SearchTraffic({
      accessToken: 'tok',
      propertyId: '12345',
      startDate: '30daysAgo',
      endDate: 'today',
      fetchImpl: async () => jsonResponse({ rows: [{ dimensionValues: [{ value: 'chatgpt.com' }, { value: '/pricing' }], metricValues: [{ value: '84' }, { value: '6' }, { value: '2400' }] }] }),
    });
    expect(ga4[0]?.isAiReferral).toBe(true);

    const bing = await fetchBingWebmasterQueries({
      apiKey: 'bkey',
      siteUrl: 'https://acme.example/',
      fetchImpl: async () => jsonResponse({ d: [{ Query: 'screenplay app', Clicks: 45, Impressions: 700, AvgImpressionPosition: 3.5 }] }),
    });
    expect(bing[0]?.clicks).toBe(45);

    const gbp = await fetchGoogleBusinessProfileMetrics({
      accessToken: 'tok',
      locationId: 'loc-1',
      fetchImpl: async () => jsonResponse({
        multiDailyMetricTimeSeries: [{
          dailyMetricTimeSeries: [{ dailyMetric: 'WEBSITE_CLICKS', timeSeries: { datedValues: [{ value: '12' }, { value: '18' }] } }],
        }],
      }),
    });
    expect(gbp.websiteClicks).toBe(30);

    const lh = await fetchLighthouseMetrics({
      url: 'https://acme.example/',
      fetchImpl: async () => jsonResponse({
        lighthouseResult: {
          categories: { performance: { score: 0.92 }, accessibility: { score: 0.96 }, 'best-practices': { score: 1 }, seo: { score: 0.98 } },
          audits: { 'largest-contentful-paint': { numericValue: 1850 }, 'cumulative-layout-shift': { numericValue: 0.04 }, 'server-response-time': { numericValue: 210 } },
        },
      }),
    });
    expect(lh.performanceScore).toBe(92);
    expect(lh.lcpMs).toBe(1850);
  });

  it('imports CSV keywords and backlinks while keeping unknown metrics strictly null', () => {
    const kwCsv = `Keyword,Volume,KD,CPC,Position,URL
"screenplay software",1400,38,£2.10,5,https://acme.example/editor
"free script template",,,-,N/A,`;
    const kws = importKeywordsFromCsv(kwCsv);
    expect(kws).toHaveLength(2);
    expect(kws[0]?.monthlyVolume).toBe(1400);
    expect(kws[0]?.cpcPence).toBe(210);
    expect(kws[1]?.monthlyVolume).toBeNull();
    expect(kws[1]?.difficulty).toBeNull();
    expect(kws[1]?.cpcPence).toBeNull();
    expect(kws[1]?.currentRank).toBeNull();

    const blCsv = `Referring Page URL,Target URL,Anchor,DR,Type
https://blog.example/review,https://acme.example/,Acme Editor,64,dofollow
https://forum.example/thread,https://acme.example/,check it,41,nofollow`;
    const bls = importBacklinksFromCsv(blCsv);
    expect(bls).toHaveLength(2);
    expect(bls[0]?.isDofollow).toBe(true);
    expect(bls[1]?.isDofollow).toBe(false);
  });

  it('multi-page crawler discovers sitemap URLs, flags robots AI blocks, detects orphan pages, skips unchanged hashes, and groups issues', async () => {
    const robots = parseRobotsTxt(`User-agent: PerplexityBot\nDisallow: /\nUser-agent: GPTBot\nDisallow: /\nSitemap: https://acme.example/sitemap.xml`);
    expect(robots.aiCrawlerAccess['PerplexityBot']).toBe('disallowed');
    expect(robots.aiCrawlerAccess['OAI-SearchBot']).toBe('allowed');

    const fixtures: Record<string, { status: number; body: string }> = {
      'https://acme.example/robots.txt': { status: 200, body: `User-agent: PerplexityBot\nDisallow: /\nSitemap: https://acme.example/sitemap.xml` },
      'https://acme.example/sitemap.xml': {
        status: 200,
        body: `<urlset><url><loc>https://acme.example/</loc></url><url><loc>https://acme.example/pricing</loc></url><url><loc>https://acme.example/orphan-guide</loc></url></urlset>`,
      },
      'https://acme.example/': {
        status: 200,
        body: `<html lang="en"><head><meta name="viewport" content="width=device-width"><title>Acme Screenwriting Platform Home</title><link rel="canonical" href="https://acme.example/"><script src="/a.js"></script><script src="/b.js"></script><script src="/c.js"></script></head><body><main><h1>Acme Platform</h1><a href="/pricing">Pricing</a><img src="http://cdn.acme.example/hero.jpg" /><p>${'Screenwriting workflow details '.repeat(55)}</p></main></body></html>`,
      },
      'https://acme.example/pricing': {
        status: 200,
        body: `<html lang="en"><head><meta name="viewport" content="width=device-width"><title>Acme Pricing Plans for Writers</title><link rel="canonical" href="https://acme.example/pricing"></head><body><h1>Pricing</h1><input type="email" name="email" /><p>${'Transparent pricing details '.repeat(55)}</p></body></html>`,
      },
      'https://acme.example/orphan-guide': {
        status: 200,
        body: `<html lang="en"><head><meta name="viewport" content="width=device-width"><title>Orphan Guide Page Example Title</title><link rel="canonical" href="https://acme.example/orphan-guide"></head><body><h1>Orphan Guide</h1><p>Short orphan page.</p></body></html>`,
      },
    };

    const fetchPage = async (url: string): Promise<SafeFetchResult> => {
      const f = fixtures[url];
      return {
        status: f?.status ?? 404,
        finalUrl: url,
        redirectHops: 0,
        headers: {},
        body: f?.body ?? '',
        truncated: false,
        elapsedMs: 85,
      };
    };

    const first = await runMultiPageSiteCrawl({ seedUrl: 'https://acme.example/', maxPages: 10, fetchPage });
    expect(first.pagesCrawled).toBe(3);
    expect(first.orphanUrls).toContain('https://acme.example/orphan-guide');
    const codes = new Set(first.groupedIssues.map((i) => i.code));
    expect(codes.has('ROBOTS_BLOCKS_AI_SEARCH_BOTS')).toBe(true);
    expect(codes.has('ORPHAN_PAGE')).toBe(true);
    expect(codes.has('MIXED_CONTENT_ASSETS')).toBe(true);
    expect(codes.has('RENDER_BLOCKING_SCRIPTS')).toBe(true);
    expect(codes.has('A11Y_UNLABELLED_FORM_INPUTS')).toBe(true);

    // Second incremental run with identical hashes reports all 3 pages unchanged
    const hashes = new Map(first.pages.map((p) => [p.url, p.contentHash]));
    const second = await runMultiPageSiteCrawl({ seedUrl: 'https://acme.example/', maxPages: 10, previousHashes: hashes, fetchPage });
    expect(second.pagesUnchanged).toBe(3);
  });
});
