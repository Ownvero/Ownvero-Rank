import * as cheerio from 'cheerio';
import { assertSafeOutboundUrl } from '@ownvero-rank/contracts';
import { safeFetch, type SafeFetchResult } from './safe-http.js';

/**
 * URL-first business discovery for onboarding.
 *
 * Deterministic and evidence-led: every finding cites the URL and snippet it came from, and
 * anything the site does not state is reported in `gaps` instead of being guessed. Bounded to a
 * handful of requests (homepage, robots.txt, sitemap(s), pricing/about pages).
 */
export interface Evidence {
  url: string;
  source: 'json-ld' | 'meta' | 'title' | 'heading' | 'nav' | 'sitemap' | 'robots' | 'link' | 'faq' | 'html';
  snippet: string;
}
export interface Finding<T = string> {
  value: T;
  confidence: 'high' | 'medium' | 'low';
  evidence: Evidence[];
}
export interface SiteDiscovery {
  inputUrl: string;
  finalUrl: string;
  fetchedAt: string;
  reachable: boolean;
  identity: { name: Finding | null; description: Finding | null; logoUrl: Finding | null; sameAs: Finding[] };
  businessTypes: Finding[];
  offerings: Finding[];
  pricing: { pageUrl: string | null; offers: Finding<{ name: string | null; price: string; currency: string | null }>[] };
  audiences: Finding[];
  buyerQuestions: Finding[];
  language: { declared: string | null; alternates: string[] };
  structure: {
    sitemapUrls: string[];
    pageCount: number | null;
    sections: Array<{ path: string; count: number }>;
    samplePages: string[];
  };
  robots: { fetched: boolean; sitemaps: string[]; blockedAiCrawlers: string[]; disallowAll: boolean };
  competitorCandidates: Finding[];
  seedKeywords: Array<{ term: string; source: string }>;
  seedPrompts: Array<{ text: string; source: string }>;
  gaps: string[];
}

export type DiscoveryFetcher = (url: string) => Promise<SafeFetchResult | null>;

const AI_CRAWLERS = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'PerplexityBot', 'Google-Extended', 'CCBot', 'Applebot-Extended', 'Bytespider'];
const GENERIC_NAV = new Set([
  'home', 'about', 'about us', 'contact', 'contact us', 'blog', 'news', 'login', 'log in', 'sign in', 'sign up', 'signup',
  'register', 'pricing', 'plans', 'careers', 'jobs', 'privacy', 'privacy policy', 'terms', 'cookies', 'help', 'support',
  'faq', 'faqs', 'docs', 'documentation', 'resources', 'company', 'menu', 'search', 'cart', 'account', 'my account',
  'get started', 'start free trial', 'free trial', 'book a demo', 'request a demo', 'learn more', 'read more', 'more',
  'english', 'skip to content', 'shop', 'store', 'download', 'press', 'partners', 'team', 'legal', 'sitemap',
]);
const AUDIENCE_STOP = new Set(['free', 'you', 'your', 'yourself', 'the', 'more', 'details', 'life', 'all', 'everyone', 'good', 'less', 'now', 'today', 'ever', 'years', 'example', 'instance', 'sale', 'a', 'an', 'this', 'that', 'it']);

const clean = (s: string | undefined | null) => (s ?? '').replace(/\s+/g, ' ').trim();
const clip = (s: string, n = 160) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const titleCase = (slug: string) => slug.split(/[-_]+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' ');

function pushUnique(list: Finding[], value: string, confidence: Finding['confidence'], ev: Evidence, max = 15) {
  const v = clean(value);
  if (!v || v.length > 90) return;
  const existing = list.find((f) => f.value.toLowerCase() === v.toLowerCase());
  if (existing) {
    if (existing.evidence.length < 3) existing.evidence.push(ev);
    if (confidence === 'high') existing.confidence = 'high';
    return;
  }
  if (list.length < max) list.push({ value: v, confidence, evidence: [ev] });
}

function jsonLdNodes($: cheerio.CheerioAPI): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  const visit = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(visit);
    if (n && typeof n === 'object') {
      const o = n as Record<string, unknown>;
      if (o['@graph']) visit(o['@graph']);
      if (o['@type']) out.push(o);
      for (const k of ['mainEntity', 'itemOffered', 'offers', 'publisher', 'brand', 'provider']) if (o[k] && typeof o[k] === 'object') visit(o[k]);
    }
  };
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      visit(JSON.parse($(el).text()));
    } catch {
      /* malformed JSON-LD is reported by the technical audit, not here */
    }
  });
  return out;
}

const typesOf = (n: Record<string, unknown>) => ([] as unknown[]).concat(n['@type'] ?? []).map(String);

export function parseRobots(text: string): { sitemaps: string[]; blockedAiCrawlers: string[]; disallowAll: boolean } {
  const sitemaps: string[] = [];
  const groups: Array<{ agents: string[]; disallowRoot: boolean }> = [];
  let current: { agents: string[]; disallowRoot: boolean } | null = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const val = m[2]!.trim();
    if (key === 'sitemap') sitemaps.push(val);
    else if (key === 'user-agent') {
      if (!current || !lastWasAgent) groups.push((current = { agents: [], disallowRoot: false }));
      current.agents.push(val.toLowerCase());
      lastWasAgent = true;
      continue;
    } else if (key === 'disallow' && current && val === '/') current.disallowRoot = true;
    lastWasAgent = false;
  }
  const blocked = (agent: string) => {
    const specific = groups.find((g) => g.agents.includes(agent.toLowerCase()));
    return specific ? specific.disallowRoot : Boolean(groups.find((g) => g.agents.includes('*'))?.disallowRoot);
  };
  return {
    sitemaps,
    blockedAiCrawlers: AI_CRAWLERS.filter(blocked),
    disallowAll: Boolean(groups.find((g) => g.agents.includes('*'))?.disallowRoot),
  };
}

export function parseSitemap(xml: string): { isIndex: boolean; locs: string[] } {
  const locs = Array.from(xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi), (m) => m[1]!.replace(/&amp;/g, '&'));
  return { isIndex: /<sitemapindex/i.test(xml), locs };
}

const defaultFetcher: DiscoveryFetcher = async (url) => {
  try {
    return await safeFetch(url, { timeoutMs: 8000, maxBytes: 3 * 1024 * 1024 });
  } catch {
    return null;
  }
};

export async function discoverSite(
  rawUrl: string,
  opts: { language?: string; fetcher?: DiscoveryFetcher } = {},
): Promise<SiteDiscovery> {
  const fetcher = opts.fetcher ?? defaultFetcher;
  const inputUrl = assertSafeOutboundUrl(/^https?:\/\//i.test(rawUrl.trim()) ? rawUrl.trim() : `https://${rawUrl.trim()}`);
  const origin = new URL(inputUrl).origin;
  const gaps: string[] = [];

  const [home, robotsRes] = await Promise.all([fetcher(inputUrl), fetcher(`${origin}/robots.txt`)]);
  const reachable = Boolean(home && home.status >= 200 && home.status < 400 && home.body);
  const finalUrl = home?.finalUrl ?? inputUrl;
  const finalOrigin = new URL(finalUrl).origin;
  const robots = robotsRes && robotsRes.status === 200 && !/<html/i.test(robotsRes.body)
    ? { fetched: true, ...parseRobots(robotsRes.body) }
    : { fetched: false, sitemaps: [], blockedAiCrawlers: [], disallowAll: false };

  const result: SiteDiscovery = {
    inputUrl,
    finalUrl,
    fetchedAt: new Date().toISOString(),
    reachable,
    identity: { name: null, description: null, logoUrl: null, sameAs: [] },
    businessTypes: [],
    offerings: [],
    pricing: { pageUrl: null, offers: [] },
    audiences: [],
    buyerQuestions: [],
    language: { declared: null, alternates: [] },
    structure: { sitemapUrls: [], pageCount: null, sections: [], samplePages: [] },
    robots,
    competitorCandidates: [],
    seedKeywords: [],
    seedPrompts: [],
    gaps,
  };

  if (!reachable) {
    gaps.push(`The homepage could not be fetched (${home ? `HTTP ${home.status}` : 'no response'}). Check the address or try again later.`);
  }

  // ── Sitemap (structure + competitor comparison pages) ──
  const sitemapCandidates = robots.sitemaps.length ? robots.sitemaps.slice(0, 2) : [`${finalOrigin}/sitemap.xml`];
  const pageUrls: string[] = [];
  for (const sm of sitemapCandidates) {
    const res = await fetcher(sm);
    if (!res || res.status !== 200) continue;
    const parsed = parseSitemap(res.body);
    result.structure.sitemapUrls.push(sm);
    if (parsed.isIndex) {
      const children = await Promise.all(parsed.locs.slice(0, 3).map((c) => fetcher(c)));
      for (const c of children) if (c?.status === 200) pageUrls.push(...parseSitemap(c.body).locs);
    } else pageUrls.push(...parsed.locs);
    if (pageUrls.length >= 2000) break;
  }
  const sameSitePages = Array.from(new Set(pageUrls)).filter((u) => {
    try {
      return new URL(u).hostname.replace(/^www\./, '') === new URL(finalOrigin).hostname.replace(/^www\./, '');
    } catch {
      return false;
    }
  });
  if (sameSitePages.length) {
    result.structure.pageCount = sameSitePages.length;
    const counts = new Map<string, number>();
    for (const u of sameSitePages) {
      const seg = new URL(u).pathname.split('/').filter(Boolean)[0];
      const key = seg ? `/${seg}` : '/';
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    result.structure.sections = Array.from(counts, ([path, count]) => ({ path, count })).sort((a, b) => b.count - a.count).slice(0, 12);
    result.structure.samplePages = sameSitePages.slice(0, 25);
  } else {
    gaps.push('No XML sitemap was found; site structure will be learned by crawling instead.');
  }

  let $: cheerio.CheerioAPI | null = null;
  if (reachable && home) {
    const q = cheerio.load(home.body);
    $ = q;
    const nodes = jsonLdNodes(q);
    const ev = (source: Evidence['source'], snippet: string, url = finalUrl): Evidence => ({ url, source, snippet: clip(clean(snippet)) });

    // Identity
    const orgTypes = ['Organization', 'Corporation', 'LocalBusiness', 'SoftwareApplication', 'WebApplication', 'OnlineStore', 'Store', 'ProfessionalService', 'WebSite'];
    const orgNode = nodes.find((n) => typesOf(n).some((t) => orgTypes.includes(t) || t.endsWith('Business')) && typeof n.name === 'string');
    const ogSite = q('meta[property="og:site_name"]').attr('content');
    const title = clean(q('title').first().text());
    if (orgNode?.name) result.identity.name = { value: clean(String(orgNode.name)), confidence: 'high', evidence: [ev('json-ld', `${typesOf(orgNode)[0]} name: ${orgNode.name}`)] };
    else if (ogSite) result.identity.name = { value: clean(ogSite), confidence: 'high', evidence: [ev('meta', `og:site_name="${ogSite}"`)] };
    else if (title) {
      const stem = new URL(finalUrl).hostname.replace(/^www\./, '').split('.')[0]!.toLowerCase();
      const parts = title.split(/\s[|–—\-:·]\s/).map(clean).filter(Boolean);
      const match = parts.find((p) => p.toLowerCase().replace(/[^a-z0-9]/g, '').includes(stem.replace(/[^a-z0-9]/g, '')));
      result.identity.name = { value: match ?? parts[parts.length - 1]!, confidence: match ? 'medium' : 'low', evidence: [ev('title', title)] };
    }
    if (!result.identity.name) gaps.push('Business name is not stated in structured data, meta tags or the page title. Please enter it.');

    const desc = q('meta[name="description"]').attr('content') ?? q('meta[property="og:description"]').attr('content') ?? (typeof orgNode?.description === 'string' ? orgNode.description : undefined);
    if (desc) result.identity.description = { value: clean(desc), confidence: 'high', evidence: [ev('meta', desc)] };
    else gaps.push('No meta description: the business summary must be confirmed manually.');

    const logo = typeof orgNode?.logo === 'string' ? orgNode.logo : (orgNode?.logo as { url?: string } | undefined)?.url;
    if (logo) result.identity.logoUrl = { value: new URL(logo, finalUrl).toString(), confidence: 'high', evidence: [ev('json-ld', `logo: ${logo}`)] };
    for (const s of ([] as unknown[]).concat(orgNode?.sameAs ?? []).slice(0, 8)) {
      if (typeof s === 'string') result.identity.sameAs.push({ value: s, confidence: 'high', evidence: [ev('json-ld', `sameAs: ${s}`)] });
    }

    // Business type
    for (const n of nodes) {
      for (const t of typesOf(n)) {
        if (!['WebPage', 'WebSite', 'BreadcrumbList', 'ImageObject', 'ListItem', 'SearchAction', 'Offer', 'AggregateOffer', 'Question', 'Answer', 'FAQPage', 'Person'].includes(t)) {
          pushUnique(result.businessTypes, t, 'high', ev('json-ld', `@type: ${t}`), 6);
        }
      }
      if (typeof n.applicationCategory === 'string') pushUnique(result.businessTypes, n.applicationCategory, 'high', ev('json-ld', `applicationCategory: ${n.applicationCategory}`), 6);
    }
    if (!result.businessTypes.length) gaps.push('The site has no Schema.org business type; the industry must be confirmed manually.');

    // Offerings
    for (const n of nodes) {
      if (typesOf(n).some((t) => ['Product', 'Service', 'SoftwareApplication', 'WebApplication', 'Course', 'Event'].includes(t)) && typeof n.name === 'string') {
        pushUnique(result.offerings, n.name, 'high', ev('json-ld', `${typesOf(n)[0]}: ${n.name}`));
      }
    }
    q('nav a, header a').each((_, a) => {
      const text = clean(q(a).text());
      const href = q(a).attr('href') ?? '';
      if (text.length < 3 || text.length > 40 || GENERIC_NAV.has(text.toLowerCase())) return;
      try {
        const target = new URL(href, finalUrl);
        if (target.hostname.replace(/^www\./, '') !== new URL(finalUrl).hostname.replace(/^www\./, '')) return; // external
      } catch {
        return;
      }
      pushUnique(result.offerings, text, 'medium', ev('nav', `Navigation link "${text}" → ${href}`));
    });
    q('h2').slice(0, 12).each((_, h) => {
      const text = clean(q(h).text());
      if (text.split(' ').length <= 6 && !text.endsWith('?')) pushUnique(result.offerings, text, 'low', ev('heading', `<h2> ${text}`));
    });
    if (!result.offerings.length) gaps.push('Products and services could not be identified from the homepage. Please list your main offerings.');

    // Pricing
    for (const n of nodes) {
      const offers = ([] as unknown[]).concat(n.offers ?? (typesOf(n).includes('Offer') ? n : []));
      for (const o of offers) {
        const offer = o as Record<string, unknown>;
        const price = offer.price ?? offer.lowPrice;
        if (price != null) {
          result.pricing.offers.push({
            value: { name: typeof n.name === 'string' ? n.name : null, price: String(price), currency: typeof offer.priceCurrency === 'string' ? offer.priceCurrency : null },
            confidence: 'high',
            evidence: [ev('json-ld', `Offer price ${price}${offer.priceCurrency ? ` ${offer.priceCurrency}` : ''}`)],
          });
        }
      }
    }
    const pricingHref = q('a').toArray().map((a) => q(a).attr('href') ?? '').find((h) => /\/(pricing|plans|prices)(\/|$|\?)/i.test(h));
    const pricingFromSitemap = sameSitePages.find((u) => /\/(pricing|plans|prices)\/?$/i.test(new URL(u).pathname));
    const pricingUrl = pricingHref ? new URL(pricingHref, finalUrl).toString() : pricingFromSitemap ?? null;
    result.pricing.pageUrl = pricingUrl;
    if (!pricingUrl && !result.pricing.offers.length) gaps.push('No public pricing was found. Pricing-related opportunities will be skipped until you add it.');

    // Audiences
    for (const n of nodes) {
      const at = (n.audience as { audienceType?: string } | undefined)?.audienceType;
      if (at) pushUnique(result.audiences, at, 'high', ev('json-ld', `audienceType: ${at}`), 8);
    }
    const audienceText = [q('h1').first().text(), ...q('h2').slice(0, 6).toArray().map((h) => q(h).text()), desc ?? ''].map(clean);
    for (const t of audienceText) {
      for (const m of t.matchAll(/\bfor\s+((?:[a-z][a-z'-]+)(?:\s+(?:and\s+|&\s+)?[a-z][a-z'-]+){0,3})/gi)) {
        const phrase = m[1]!.toLowerCase().replace(/\s+(and|&)$/, '');
        const first = phrase.split(' ')[0]!;
        if (!AUDIENCE_STOP.has(first) && phrase.length > 3) pushUnique(result.audiences, phrase, 'low', ev('heading', t), 8);
      }
    }
    if (!result.audiences.length) gaps.push('Target audiences are not described on the homepage. Please describe who you sell to.');

    // Buyer questions
    for (const n of nodes) {
      if (typesOf(n).includes('Question') && typeof n.name === 'string') pushUnique(result.buyerQuestions, n.name, 'high', ev('faq', n.name), 15);
    }
    q('h2, h3, summary, dt').each((_, el) => {
      const text = clean(q(el).text());
      if (text.endsWith('?') && text.length < 140) pushUnique(result.buyerQuestions, text, 'medium', ev('heading', text), 15);
    });

    // Language
    result.language.declared = q('html').attr('lang') ?? null;
    result.language.alternates = q('link[rel="alternate"][hreflang]').toArray().map((l) => q(l).attr('hreflang')!).filter(Boolean).slice(0, 20);
    if (opts.language && result.language.declared && !result.language.declared.toLowerCase().startsWith(opts.language.slice(0, 2).toLowerCase())) {
      gaps.push(`The site declares language "${result.language.declared}" but you selected "${opts.language}". Confirm the target market.`);
    }
  }

  // Competitor candidates from comparison pages the site itself publishes
  const linkPool = [...sameSitePages, ...($ ? $('a').toArray().map((a) => { try { return new URL($!(a).attr('href') ?? '', finalUrl).toString(); } catch { return ''; } }) : [])];
  const ownStem = new URL(finalUrl).hostname.replace(/^www\./, '').split('.')[0]!;
  for (const u of new Set(linkPool)) {
    let path = '';
    try {
      path = new URL(u).pathname.toLowerCase();
    } catch {
      continue;
    }
    const m = /(?:^|[/-])vs-([a-z0-9-]{2,30})(?:\/|$)/.exec(path) ?? /\/(?:alternatives?-to|compare)[/-]([a-z0-9-]{2,30})(?:\/|$)/.exec(path) ?? /\/([a-z0-9-]{2,30})-alternatives?(?:\/|$)/.exec(path);
    if (!m) continue;
    const slug = m[1]!.replace(new RegExp(`^${ownStem}-|-${ownStem}$`), '');
    if (!slug || slug === ownStem) continue;
    pushUnique(result.competitorCandidates, titleCase(slug), 'medium', { url: u, source: 'link', snippet: `Comparison page ${path}` }, 10);
  }
  gaps.push(
    result.competitorCandidates.length
      ? 'Competitors were inferred only from comparison pages on your site. Add others you lose deals to.'
      : 'Competitors cannot be identified from your site alone. Add them, or connect a search data provider to discover who ranks for your keywords.',
  );

  // Derived seeds (no metrics attached: volumes come only from providers or imports)
  const brand = result.identity.name?.value;
  const category = result.businessTypes.find((b) => !/Organization|Corporation|WebSite/.test(b.value))?.value;
  const seeds = new Map<string, string>();
  const addSeed = (term: string, source: string) => {
    const t = clean(term).toLowerCase();
    if (t.length >= 3 && t.length <= 80 && !seeds.has(t) && seeds.size < 25) seeds.set(t, source);
  };
  if (brand) {
    addSeed(brand, 'brand name');
    if (result.pricing.pageUrl || result.pricing.offers.length) addSeed(`${brand} pricing`, 'pricing page');
    addSeed(`${brand} alternatives`, 'brand comparison demand');
    addSeed(`${brand} reviews`, 'brand trust demand');
  }
  for (const o of result.offerings.filter((f) => f.confidence !== 'low').slice(0, 10)) addSeed(o.value, `offering (${o.evidence[0]!.source})`);
  if (category) addSeed(`best ${category.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()}`, 'business type');
  for (const c of result.competitorCandidates.slice(0, 5)) addSeed(`${c.value} alternatives`, 'competitor comparison page');
  result.seedKeywords = Array.from(seeds, ([term, source]) => ({ term, source }));

  const prompts = new Map<string, string>();
  const addPrompt = (text: string, source: string) => {
    const t = clean(text);
    if (t && !prompts.has(t.toLowerCase()) && prompts.size < 20) prompts.set(t.toLowerCase(), `${source}\u0000${t}`);
  };
  for (const q of result.buyerQuestions.slice(0, 10)) addPrompt(q.value, `site question (${q.evidence[0]!.source})`);
  const topOffering = result.offerings.find((f) => f.confidence !== 'low')?.value;
  const audience = result.audiences[0]?.value;
  if (topOffering) addPrompt(`What is the best ${topOffering.toLowerCase()}${audience ? ` for ${audience}` : ''}?`, 'offering + audience');
  if (brand) {
    addPrompt(`What are the best alternatives to ${brand}?`, 'brand');
    addPrompt(`Is ${brand} worth it?`, 'brand');
    for (const c of result.competitorCandidates.slice(0, 3)) addPrompt(`${brand} vs ${c.value}: which is better?`, 'competitor comparison page');
  }
  result.seedPrompts = Array.from(prompts.values(), (v) => {
    const [source, text] = v.split('\u0000');
    return { text: text!, source: source! };
  });
  if (!result.buyerQuestions.length) gaps.push('No FAQ or question headings were found; buyer questions are templated from your offerings and should be reviewed.');

  return result;
}
