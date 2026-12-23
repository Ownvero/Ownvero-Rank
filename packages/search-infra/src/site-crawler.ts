import { setTimeout as sleep } from 'node:timers/promises';
import * as cheerio from 'cheerio';
import {
  assertSafeOutboundUrl,
  type PageAuditResult,
  type TechnicalDefect,
} from '@ownvero-rank/contracts';
import { CRAWLER_TOKEN, RedirectLoopError, safeFetch, type SafeFetchOptions, type SafeFetchResult } from './safe-http.js';
import { auditHtmlDocument, detectSiteLevelDefects } from './technical-auditor.js';

/**
 * Comprehensive Multi-Page Site Crawler built on DNS-aware `safeFetch`.
 * - Fetches & parses robots.txt (evaluating rules for Googlebot, Bingbot, OAI-SearchBot,
 *   GPTBot, ClaudeBot, Claude-SearchBot, PerplexityBot, Google-Extended).
 * - Discovers URLs via sitemap.xml (including sitemap indexes) + BFS internal link graph.
 * - Compares content hashes after fetching pages and supports persisted worker checkpoints.
 * - Computes orphan pages (sitemap URLs with 0 internal inbound links), duplicate meta
 *   descriptions, hreflang/OpenGraph/mixed-content/render-blocking/accessibility checks,
 *   and grouped issues across affected pages.
 */

export interface RobotsPolicySummary {
  found: boolean;
  blockedByPolicy?: number;
  skippedFetches?: number;
  sitemaps: string[];
  aiCrawlerAccess: Record<string, 'allowed' | 'disallowed' | 'partial'>;
  blockedAiCrawlers: string[];
}

export interface GroupedCrawlIssue {
  code: string;
  category: TechnicalDefect['category'];
  severity: TechnicalDefect['severity'];
  message: string;
  recommendation: string;
  affectedCount: number;
  affectedUrls: string[];
  sampleEvidence: string;
}

export interface MultiPageCrawlPage extends PageAuditResult {
  internalLinks: string[];
  skippedUnchanged?: boolean;
}

export interface InternalLinkOpportunity {
  sourceUrl: string;
  targetUrl: string;
  suggestedAnchorText: string;
  sharedTopics: string[];
  targetInboundCount: number;
  evidence: string;
}

export interface MultiPageCrawlResult {
  seedUrl: string;
  pagesDiscovered: number;
  pagesCrawled: number;
  pagesUnchanged: number;
  avgReadinessScore: number;
  robots: RobotsPolicySummary;
  orphanUrls: string[];
  internalLinkOpportunities: InternalLinkOpportunity[];
  groupedIssues: GroupedCrawlIssue[];
  pages: MultiPageCrawlPage[];
}

const AI_BOTS_TO_CHECK = [
  'OAI-SearchBot',
  'GPTBot',
  'PerplexityBot',
  'Claude-SearchBot',
  'ClaudeBot',
  'Google-Extended',
  'Googlebot',
  'Bingbot',
] as const;

type Rules = { allow: string[]; disallow: string[] };

// https://www.rfc-editor.org/rfc/rfc9309.html#section-2.2.2 Preserve encoded reserved characters and compare
// unreserved octets literally. Never compile a website's rules as regular expressions.
function normalisePath(path: string) {
  return path.replace(/[^\x21-\x7e]+/gu, (s) => encodeURIComponent(s))
    .replace(/%[0-9a-f]{2}/gi, (encoded) => {
      const c = String.fromCharCode(parseInt(encoded.slice(1), 16));
      return /[a-z0-9._~-]/i.test(c) ? c : encoded.toUpperCase();
    });
}

function compilePolicy(rules: Rules) {
  const patterns = [true, false].flatMap((allow) =>
    (allow ? rules.allow : rules.disallow).filter((rule) => rule.startsWith('/')).map((rule) => {
      const exact = rule.endsWith('$');
      const pattern = normalisePath(exact ? rule.slice(0, -1) : rule);
      const pieces = pattern.split('*');
      const length = pattern.replace(/%[0-9a-f]{2}/gi, '_').length;
      return { allow, pieces, exact, length };
    }),
  ).sort((a, b) => b.length - a.length || Number(b.allow) - Number(a.allow));

  return (url: URL) => {
    const path = normalisePath(url.pathname + url.search);
    if (path === '/robots.txt') return true;
    outer: for (const { allow, pieces, exact } of patterns) {
      const prefix = pieces[0]!;
      if (!path.startsWith(prefix)) continue;
      let start = prefix.length;
      if (pieces.length === 1 && exact && start !== path.length) continue;
      for (let i = 1; i < pieces.length; i++) {
        const piece = pieces[i]!;
        if (exact && i === pieces.length - 1) {
          if (start + piece.length > path.length || !path.endsWith(piece)) continue outer;
        } else {
          const pos = path.indexOf(piece, start);
          if (pos < 0) continue outer;
          start = pos + piece.length;
        }
      }
      return allow;
    }
    return true;
  };
}

function readRobots(raw: string) {
  const sitemaps = new Set<string>();
  const groups = new Map<string, Rules>();
  // Only track the agents whose policies we actually use. Unknown groups still
  // delimit rules but cannot multiply the memory consumed by a large file.
  const tracked = new Set(['*', CRAWLER_TOKEN, ...AI_BOTS_TO_CHECK].map((bot) => bot.toLowerCase()));
  const agents = new Set<string>();
  let sawRule = false;
  for (const line of raw.split(/[\r\n]/)) {
    const entry = line.split('#', 1)[0]!;
    const colon = entry.indexOf(':');
    if (colon < 0) continue;
    const key = entry.slice(0, colon).trim().toLowerCase();
    const val = entry.slice(colon + 1).trim();
    if (key === 'sitemap' && val && val.length <= 2048 && sitemaps.size < 100) {
      sitemaps.add(val);
    } else if (key === 'user-agent' && val) {
      if (sawRule) agents.clear();
      sawRule = false;
      const agent = val.toLowerCase();
      if (!tracked.has(agent)) continue;
      agents.add(agent);
      if (!groups.has(agent)) groups.set(agent, { allow: [], disallow: [] });
    } else if (key === 'allow' || key === 'disallow') {
      sawRule = true;
      for (const agent of agents) if (val) groups.get(agent)![key].push(val);
    }
  }
  const effective = (bot: string) => groups.get(bot.toLowerCase()) ?? groups.get('*') ?? { allow: [], disallow: [] };
  const aiCrawlerAccess: RobotsPolicySummary['aiCrawlerAccess'] = {};
  const blockedAiCrawlers: string[] = [];
  for (const bot of AI_BOTS_TO_CHECK) {
    const { disallow, allow } = effective(bot);
    const root = disallow.some((rule) => rule === '/' || rule === '/*');
    const remaining = disallow.some((rule) => !allow.includes(rule));
    if (root && !allow.length) {
      aiCrawlerAccess[bot] = 'disallowed';
      if (bot !== 'Googlebot' && bot !== 'Bingbot') blockedAiCrawlers.push(bot);
    } else {
      aiCrawlerAccess[bot] = remaining ? 'partial' : 'allowed';
    }
  }
  const summary: RobotsPolicySummary = { found: raw.trim().length > 0, sitemaps: [...sitemaps], aiCrawlerAccess, blockedAiCrawlers };
  return { summary, allows: compilePolicy(effective(CRAWLER_TOKEN)) };
}

export function parseRobotsTxt(raw: string): RobotsPolicySummary {
  return readRobots(raw).summary;
}

export function extractSitemapUrls(xml: string, maxUrls = 100): { urls: string[]; nestedSitemaps: string[] } {
  const urls: string[] = [];
  const nestedSitemaps: string[] = [];
  const isIndex = /<sitemapindex\b/i.test(xml);
  const locRe = /<loc>\s*([^<]+?)\s*<\/loc>/gi;
  let m: RegExpExecArray | null;
  while ((m = locRe.exec(xml)) !== null) {
    const loc = m[1]!.replace(/&amp;/g, '&').trim();
    if (!loc.startsWith('http://') && !loc.startsWith('https://')) continue;
    if (isIndex) nestedSitemaps.push(loc);
    else urls.push(loc);
    if (urls.length + nestedSitemaps.length >= maxUrls) break;
  }
  return { urls: Array.from(new Set(urls)), nestedSitemaps: Array.from(new Set(nestedSitemaps)) };
}

/**
 * Extended Seonaut/GEOptimize-adapted page rules layered cleanly on top of auditHtmlDocument:
 * hreflang validity, OpenGraph completeness, mixed content, render-blocking scripts,
 * semantic landmarks, and form input labels.
 */
export function auditExtendedHtmlRules(url: string, html: string): TechnicalDefect[] {
  const $ = cheerio.load(html);
  const extra: TechnicalDefect[] = [];

  // 1. OpenGraph social/AI card metadata
  const ogTitle = $('meta[property="og:title"]').attr('content')?.trim();
  const ogDesc = $('meta[property="og:description"]').attr('content')?.trim();
  if (!ogTitle || !ogDesc) {
    extra.push({
      code: 'OPENGRAPH_INCOMPLETE',
      category: 'metadata',
      severity: 'low',
      url,
      message: 'Incomplete OpenGraph metadata (og:title / og:description)',
      evidence: `og:title=${ogTitle ? 'present' : 'missing'}, og:description=${ogDesc ? 'present' : 'missing'}`,
      recommendation: 'Add og:title and og:description matching your canonical title and summary for clean social/AI card previews.',
    });
  }

  // 2. Hreflang reciprocal/format check
  const hreflangLinks = $('link[rel="alternate"][hreflang]');
  if (hreflangLinks.length > 0) {
    let invalidLang = false;
    hreflangLinks.each((_, el) => {
      const code = ($(el).attr('hreflang') ?? '').trim();
      if (code !== 'x-default' && !/^[a-z]{2}(-[A-Z]{2})?$/i.test(code)) {
        invalidLang = true;
      }
    });
    if (invalidLang) {
      extra.push({
        code: 'HREFLANG_INVALID_CODE',
        category: 'canonical',
        severity: 'high',
        url,
        message: 'Invalid BCP-47 hreflang language/region code detected',
        evidence: 'One or more <link rel="alternate" hreflang="..."> tags failed BCP-47 syntax validation',
        recommendation: 'Use valid ISO 639-1 language and ISO 3166-1 Alpha-2 region codes (e.g. en-GB, en-US, x-default).',
      });
    }
  }

  // 3. Mixed content on HTTPS pages
  if (url.startsWith('https://')) {
    const insecureAssets = $('img[src^="http://"], script[src^="http://"], link[href^="http://"]').length;
    if (insecureAssets > 0) {
      extra.push({
        code: 'MIXED_CONTENT_ASSETS',
        category: 'performance',
        severity: 'high',
        url,
        message: `${insecureAssets} insecure http:// asset(s) loaded on HTTPS page`,
        evidence: `${insecureAssets} img/script/link tags reference plain HTTP URLs`,
        recommendation: 'Upgrade all embedded scripts, stylesheets, and image URLs to HTTPS.',
      });
    }
  }

  // 4. Render-blocking head scripts (sync <script src> without defer/async)
  let blockingScripts = 0;
  $('head script[src]').each((_, el) => {
    const hasAsync = $(el).attr('async') !== undefined;
    const hasDefer = $(el).attr('defer') !== undefined;
    const isModule = $(el).attr('type') === 'module';
    if (!hasAsync && !hasDefer && !isModule) blockingScripts += 1;
  });
  if (blockingScripts >= 3) {
    extra.push({
      code: 'RENDER_BLOCKING_SCRIPTS',
      category: 'performance',
      severity: 'medium',
      url,
      message: `${blockingScripts} synchronous render-blocking scripts in <head>`,
      evidence: `${blockingScripts} <script src> elements lack defer, async, or type="module"`,
      recommendation: 'Add defer or async to non-critical scripts to improve LCP and First Contentful Paint.',
    });
  }

  // 5. Accessibility: main landmark + unlabelled form inputs
  if ($('main, [role="main"]').length === 0) {
    extra.push({
      code: 'A11Y_MISSING_MAIN_LANDMARK',
      category: 'accessibility',
      severity: 'low',
      url,
      message: 'Missing <main> landmark element',
      evidence: '0 <main> or [role="main"] elements found',
      recommendation: 'Wrap primary page content in a single <main> landmark for assistive technology and clean main-content extraction.',
    });
  }

  const labelIds = new Set($('label[for]').toArray().map((el) => $(el).attr('for')));
  let unlabelledInputs = 0;
  $('input:not([type="hidden"]):not([type="submit"]):not([type="button"])').each((_, el) => {
    const id = $(el).attr('id');
    const aria = $(el).attr('aria-label') || $(el).attr('aria-labelledby');
    const hasLabel = id && labelIds.has(id);
    const wrapped = $(el).parents('label').length > 0;
    if (!aria && !hasLabel && !wrapped) unlabelledInputs += 1;
  });
  if (unlabelledInputs > 0) {
    extra.push({
      code: 'A11Y_UNLABELLED_FORM_INPUTS',
      category: 'accessibility',
      severity: 'medium',
      url,
      message: `${unlabelledInputs} form input(s) lack accessible labels`,
      evidence: `${unlabelledInputs} inputs missing <label>, aria-label, or aria-labelledby`,
      recommendation: 'Associate every form input with a visible <label for="..."> or explicit aria-label.',
    });
  }

  return extra;
}

export function extractSameHostLinks(pageUrl: string, html: string): string[] {
  const $ = cheerio.load(html);
  const origin = new URL(pageUrl).origin;
  const links = new Set<string>();
  $('a[href]').each((_, el) => {
    if (links.size >= 500) return false;
    const href = $(el).attr('href')?.trim();
    if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) {
      return;
    }
    try {
      const resolved = new URL(href, pageUrl);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return;
      if (resolved.origin !== origin || resolved.username || resolved.password || resolved.href.length > 2048) return;
      resolved.hash = '';
      // Skip binary asset extensions
      if (/\.(pdf|png|jpg|jpeg|gif|webp|svg|zip|mp4|css|js|ico)$/i.test(resolved.pathname)) return;
      links.add(resolved.toString());
    } catch {
      // ignore invalid URLs
    }
  });
  return Array.from(links);
}

export function groupDefectsAcrossPages(defects: readonly TechnicalDefect[]): GroupedCrawlIssue[] {
  const map = new Map<string, GroupedCrawlIssue>();
  for (const d of defects) {
    const existing = map.get(d.code);
    if (existing) {
      if (!existing.affectedUrls.includes(d.url)) {
        existing.affectedUrls.push(d.url);
        existing.affectedCount = existing.affectedUrls.length;
      }
    } else {
      map.set(d.code, {
        code: d.code,
        category: d.category,
        severity: d.severity,
        message: d.message,
        recommendation: d.recommendation,
        affectedCount: 1,
        affectedUrls: [d.url],
        sampleEvidence: d.evidence,
      });
    }
  }
  const rank: Record<TechnicalDefect['severity'], number> = {
    critical: 0,
    high: 1,
    medium: 2,
    low: 3,
    info: 4,
  };
  return Array.from(map.values()).sort(
    (a, b) => rank[a.severity] - rank[b.severity] || b.affectedCount - a.affectedCount,
  );
}

/** Worker-owned state, never supplied by an HTTP payload. No response bodies or headers. */
export interface CrawlCheckpoint {
  version: 1;
  seedUrl: string;
  maxPages: number;
  sitemapUrls: string[];
  queue: string[];
  cursor: number;
  pages: MultiPageCrawlPage[];
  blockedByPolicy: number;
  skippedFetches: number;
  redirectLoops: string[];
}

export class CrawlPolicyError extends Error {
  readonly statusCode = 422;
}

export class CrawlRateLimitError extends CrawlPolicyError {}

export interface CrawlOptions {
  seedUrl: string;
  maxPages?: number;
  previousHashes?: ReadonlyMap<string, string>;
  fetchOptions?: SafeFetchOptions;
  requestDelayMs?: number;
  /** Shared host clock, invoked for every request including redirects. */
  pace?: (hostname: string, delayMs: number, signal: AbortSignal) => Promise<void>;
  resume?: CrawlCheckpoint;
  onCheckpoint?: (checkpoint: CrawlCheckpoint) => Promise<void>;
  /** Test seam to supply fixture responses without real network I/O. */
  fetchPage?: (url: string) => Promise<SafeFetchResult>;
}

/** Shared policy boundary for the in-process inspection and durable worker. */
export async function openCrawlSession(params: CrawlOptions) {
  const seed = new URL(assertSafeOutboundUrl(params.seedUrl));
  seed.hash = '';
  const { origin } = seed;
  const delay = Number.isFinite(params.requestDelayMs) ? Math.min(2000, Math.max(0, params.requestDelayMs!)) : 150;
  const options = params.fetchOptions;
  const signal = options?.signal ?? AbortSignal.timeout(45_000);
  let nextRequestAt = 0;
  let allows: ((url: URL) => boolean) | undefined;
  function assertInScope(url: URL) {
    if (url.origin !== origin || url.username || url.password || url.href.length > 2048) {
      throw new CrawlPolicyError('Crawl limited to the seed origin and URLs up to 2048 characters.');
    }
    if (allows && !allows(url)) throw new CrawlPolicyError('Crawl denied by robots.txt.');
  }

  async function beforeRequest(url: URL) {
    assertInScope(url);
    const wait = nextRequestAt - Date.now();
    if (wait > 0) await sleep(wait, undefined, { signal });
    signal.throwIfAborted();
    if (delay) await params.pace?.(url.hostname, delay, signal);
    await options?.beforeRequest?.(url);
    nextRequestAt = Date.now() + delay;
  }

  async function fetchResource(url: string): Promise<SafeFetchResult> {
    let res: SafeFetchResult;
    if (params.fetchPage) {
      await beforeRequest(new URL(url));
      res = await params.fetchPage(url);
    } else {
      res = await safeFetch(url, {
        ...options,
        beforeRequest,
        maxBytes: Math.min(options?.maxBytes ?? 2_097_152, 2_097_152),
        maxRedirects: Math.min(options?.maxRedirects ?? 5, 5),
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      });
    }
    signal.throwIfAborted();
    assertInScope(new URL(res.finalUrl));
    if (res.truncated || res.status === 206) throw new Error('Response was incomplete or exceeded the resource limit.');
    if (res.status === 429) throw new CrawlRateLimitError('The site requested slower crawling (HTTP 429). Try again later.');
    return res;
  }

  // Always refresh policy on resume. Treat outages, access challenges and
  // throttling as a stop, never implicit permission to fetch the site.
  const policy = await fetchResource(`${origin}/robots.txt`);
  if (policy.status !== 404 && policy.status !== 410 && (policy.status < 200 || policy.status >= 300)) {
    throw new Error(`Unable to verify robots.txt (HTTP ${policy.status}). Crawl stopped.`);
  }
  const rules = readRobots(policy.status >= 400 ? '' : policy.body);
  allows = rules.allows;
  const robots = rules.summary;
  assertInScope(seed);

  function auditResponse(nextUrl: string, res: SafeFetchResult): MultiPageCrawlPage {
    const html = res.status >= 200 && res.status < 300;
    const baseAudit = auditHtmlDocument({
      url: nextUrl,
      finalUrl: res.finalUrl,
      statusCode: res.status,
      html: res.body,
      responseTimeMs: res.elapsedMs,
      redirectHops: res.redirectHops,
      xRobotsTag: res.headers['x-robots-tag'],
      dataOrigin: 'live_observed',
    });
    const extraDefects = html ? auditExtendedHtmlRules(nextUrl, res.body) : [];
    const internalLinks = html ? extractSameHostLinks(res.finalUrl, res.body) : [];
    const skippedUnchanged = params.previousHashes?.get(nextUrl) === baseAudit.contentHash;
    const defects = [...baseAudit.defects, ...extraDefects];
    const penalty = { critical: 22, high: 12, medium: 6, low: 3, info: 0 };
    const readinessScore = Math.max(0, 100 - defects.reduce((s, d) => s + penalty[d.severity], 0));
    return { ...baseAudit, defects, readinessScore, internalLinks, skippedUnchanged };
  }

  return { seed, origin, robots, signal, fetchResource, auditResponse };
}

export async function runMultiPageSiteCrawl(params: CrawlOptions): Promise<MultiPageCrawlResult> {
  const maxPages = Number.isInteger(params.maxPages) ? Math.max(1, Math.min(50, params.maxPages!)) : 15;
  const { seed, origin, robots, signal, fetchResource, auditResponse } = await openCrawlSession(params);
  const state: CrawlCheckpoint = params.resume ?? {
    version: 1, seedUrl: seed.href, maxPages, sitemapUrls: [], queue: [seed.href], cursor: 0,
    pages: [], blockedByPolicy: 0, skippedFetches: 0, redirectLoops: [],
  };
  if (state.version !== 1 || state.seedUrl !== seed.href || state.maxPages !== maxPages ||
      state.queue.length > maxPages * 3 || state.cursor > state.queue.length || state.pages.length > maxPages) {
    throw new CrawlPolicyError('Checkpoint does not match this crawl.');
  }
  const { pages, queue } = state;
  const queued = new Set(queue);
  function enqueue(target: string) {
    if (!queued.has(target) && queued.size < maxPages * 3) {
      queued.add(target);
      queue.push(target);
    }
  }
  // Non-essential discovery failures must never swallow cancellation or lease loss.
  function recordSkipped(err: unknown) {
    signal.throwIfAborted();
    if (err instanceof CrawlRateLimitError) throw err;
    if (err instanceof CrawlPolicyError) state.blockedByPolicy += 1;
    else state.skippedFetches += 1;
  }

  if (!params.resume) {
    const candidates = robots.sitemaps.length ? robots.sitemaps.slice(0, 2) : [`${origin}/sitemap.xml`];
    const seen = new Set<string>();
    const urls = new Set<string>();
    for (let i = 0; i < candidates.length && i < 6; i++) {
      try {
        const smUrl = new URL(candidates[i]!, origin);
        smUrl.hash = '';
        if (seen.has(smUrl.href)) continue;
        seen.add(smUrl.href);
        const response = await fetchResource(smUrl.href);
        if (response.status < 200 || response.status >= 300) continue;
        const parsed = extractSitemapUrls(response.body, maxPages * 2);
        candidates.push(...parsed.nestedSitemaps.slice(0, 2));
        for (const raw of parsed.urls) {
          if (urls.size >= maxPages * 2) break;
          if (raw.length > 2048 || !URL.canParse(raw)) continue;
          const url = new URL(raw);
          url.hash = '';
          if (url.origin !== origin || url.username || url.password) continue;
          urls.add(url.href);
          enqueue(url.href);
        }
      } catch (err) {
        recordSkipped(err);
      }
    }
    state.sitemapUrls = [...urls];
  }
  const sitemapUrls = new Set(state.sitemapUrls);

  // Each successful audit is a durable boundary. A crash can replay the
  // in-flight request, but cannot create partially committed page histories.
  while (state.cursor < queue.length && pages.length < maxPages) {
    const nextUrl = queue[state.cursor]!;
    let res: SafeFetchResult;
    try {
      res = await fetchResource(nextUrl);
    } catch (err) {
      if (!state.cursor) throw err;
      if (err instanceof RedirectLoopError) state.redirectLoops.push(nextUrl);
      recordSkipped(err);
      state.cursor++;
      continue;
    }
    const html = res.status >= 200 && res.status < 300;
    if (html && res.headers['content-type'] && !/^(?:text\/html|application\/xhtml\+xml)\b/i.test(res.headers['content-type'])) {
      if (!state.cursor) throw new CrawlPolicyError('The seed URL did not return HTML.');
      state.skippedFetches++;
      state.cursor++;
      continue;
    }
    const page = auditResponse(nextUrl, res);
    for (const target of page.internalLinks) enqueue(target);
    pages.push(page);
    state.cursor++;
    await params.onCheckpoint?.(state);
  }
  signal.throwIfAborted();
  robots.blockedByPolicy = state.blockedByPolicy;
  robots.skippedFetches = state.skippedFetches;
  const pagesUnchanged = pages.filter((p) => p.skippedUnchanged).length;
  const inboundCounts = new Map<string, number>();
  const eligible = new Set<string>();
  for (const page of pages) {
    if (page.statusCode >= 200 && page.statusCode < 300) eligible.add(page.url);
    for (const link of page.internalLinks) {
      if (link !== page.url) inboundCounts.set(link, (inboundCounts.get(link) ?? 0) + 1);
    }
  }

  // 4. Site-level checks: duplicates (titles, meta descriptions, content hashes) + orphan pages + robots AI blocks
  const siteDefects: TechnicalDefect[] = [...detectSiteLevelDefects(pages)];

  for (const url of state.redirectLoops) {
    siteDefects.push({
      code: 'REDIRECT_LOOP', category: 'indexability', severity: 'high', url,
      message: 'Redirect loop prevented crawling',
      evidence: `The redirect chain from ${url} returned to a URL already requested.`,
      recommendation: 'Send this URL directly to its canonical destination. Check that the destination returns a successful response.',
    });
  }

  // Duplicate meta descriptions
  const byMeta = new Map<string, string[]>();
  for (const p of pages) {
    if (p.metaDescription) {
      const k = p.metaDescription.toLowerCase();
      byMeta.set(k, [...(byMeta.get(k) ?? []), p.url]);
    }
  }
  for (const [desc, urls] of byMeta) {
    if (urls.length > 1) {
      siteDefects.push({
        code: 'DUPLICATE_META_DESCRIPTION',
        category: 'metadata',
        severity: 'medium',
        url: urls[0]!,
        message: `Duplicate meta description shared across ${urls.length} URLs`,
        evidence: `"${desc.slice(0, 90)}" on ${urls.join(', ')}`,
        recommendation: 'Write unique meta descriptions summarizing each distinct URL.',
      });
    }
  }

  // Orphan pages: present in sitemap (and not homepage/seedUrl) with 0 internal inbound links from crawled pages
  const orphanUrls: string[] = [];
  for (const smUrl of sitemapUrls) {
    if (!eligible.has(smUrl) || smUrl === seed.href || smUrl === `${origin}/` || smUrl === origin) continue;
    if ((inboundCounts.get(smUrl) ?? 0) === 0 && pages.length > 1) {
      orphanUrls.push(smUrl);
      siteDefects.push({
        code: 'ORPHAN_PAGE',
        category: 'links',
        severity: 'medium',
        url: smUrl,
        message: 'Sitemap URL has 0 internal inbound links from crawled pages',
        evidence: `${smUrl} listed in sitemap.xml but unlinked by any crawled page`,
        recommendation: 'Add contextual internal links from relevant hub/category pages so search and AI crawlers discover it naturally.',
      });
    }
  }

  // Robots.txt blocking AI search crawlers (OAI-SearchBot / PerplexityBot / Claude-SearchBot)
  const blockedSearchBots = robots.blockedAiCrawlers.filter((b) =>
    ['OAI-SearchBot', 'PerplexityBot', 'Claude-SearchBot'].includes(b),
  );
  if (blockedSearchBots.length > 0) {
    siteDefects.push({
      code: 'ROBOTS_BLOCKS_AI_SEARCH_BOTS',
      category: 'indexability',
      severity: 'high',
      url: `${origin}/robots.txt`,
      message: `robots.txt disallows AI search indexing crawler(s): ${blockedSearchBots.join(', ')}`,
      evidence: `Blocked crawlers in ${origin}/robots.txt: ${blockedSearchBots.join(', ')}`,
      recommendation: 'Allow OAI-SearchBot, PerplexityBot, and Claude-SearchBot if you want citations in AI search answers (you can still disallow training bots like GPTBot separately).',
    });
  }

  // Internal linking opportunities: recommend contextual links from topically overlapping hub pages
  // to orphan URLs and under-linked pages (< 2 inbound links)
  const STOP_WORDS = new Set(['https', 'http', 'www', 'com', 'co', 'uk', 'org', 'net', 'html', 'index', 'page', 'the', 'and', 'for', 'with', 'from']);
  const tokenizeUrlAndTitle = (u: string, title?: string | null): Set<string> => {
    const raw = `${u} ${title ?? ''}`.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
    return new Set(raw.split(/\s+/).filter((t) => t.length >= 3 && !STOP_WORDS.has(t)));
  };
  const deriveAnchor = (u: string, title?: string | null): string => {
    if (title && title.trim().length >= 4) return title.trim().split(/\s*[|–—-]\s*/)[0]!.slice(0, 65);
    try {
      const segs = new URL(u).pathname.split('/').filter(Boolean);
      const last = segs[segs.length - 1] ?? 'homepage';
      return last.replace(/[-_]+/g, ' ').replace(/\.\w+$/, '').trim() || 'learn more';
    } catch {
      return 'learn more';
    }
  };

  const pageByUrl = new Map(pages.map((p) => [p.url, p]));
  const underLinkedTargets = Array.from(
    new Set([
      ...orphanUrls,
      ...pages
        .filter((p) => eligible.has(p.url) && p.url !== seed.href && p.url !== `${origin}/` && (inboundCounts.get(p.url) ?? 0) < 2)
        .map((p) => p.url),
    ]),
  );

  const internalLinkOpportunities: InternalLinkOpportunity[] = [];
  for (const targetUrl of underLinkedTargets) {
    const targetPage = pageByUrl.get(targetUrl);
    const targetTokens = tokenizeUrlAndTitle(targetUrl, targetPage?.title);
    const inbound = inboundCounts.get(targetUrl) ?? 0;

    let bestSource: MultiPageCrawlPage | null = null;
    let bestOverlap: string[] = [];
    let bestScore = -1;

    for (const candidate of pages) {
      if (!eligible.has(candidate.url) || candidate.url === targetUrl) continue;
      if (candidate.internalLinks.includes(targetUrl)) continue;
      const candTokens = tokenizeUrlAndTitle(candidate.url, candidate.title);
      const shared = Array.from(targetTokens).filter((t) => candTokens.has(t));
      const score = shared.length * 10 + Math.min(5, candidate.internalLinks.length);
      if (score > bestScore) {
        bestScore = score;
        bestSource = candidate;
        bestOverlap = shared.slice(0, 4);
      }
    }

    if (bestSource) {
      internalLinkOpportunities.push({
        sourceUrl: bestSource.url,
        targetUrl,
        suggestedAnchorText: deriveAnchor(targetUrl, targetPage?.title),
        sharedTopics: bestOverlap,
        targetInboundCount: inbound,
        evidence:
          inbound === 0
            ? `Orphan URL (0 inbound links); ${bestSource.url} does not link here${bestOverlap.length ? ` despite shared topics: ${bestOverlap.join(', ')}` : ''}`
            : `Low internal authority (${inbound} inbound link); add contextual link from ${bestSource.url}${bestOverlap.length ? ` (shared topics: ${bestOverlap.join(', ')})` : ''}`,
      });
    }
  }

  const allDefects = [...pages.flatMap((p) => p.defects), ...siteDefects];
  const groupedIssues = groupDefectsAcrossPages(allDefects);
  const avgReadinessScore =
    pages.length > 0 ? Math.round(pages.reduce((s, p) => s + p.readinessScore, 0) / pages.length) : 0;

  return {
    seedUrl: params.seedUrl,
    pagesDiscovered: queued.size,
    pagesCrawled: pages.length,
    pagesUnchanged,
    avgReadinessScore,
    robots,
    orphanUrls,
    internalLinkOpportunities: internalLinkOpportunities.slice(0, 20),
    groupedIssues,
    pages,
  };
}
