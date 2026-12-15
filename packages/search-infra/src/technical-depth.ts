import crypto from 'node:crypto';
import * as cheerio from 'cheerio';
import { auditHtmlDocument } from './technical-auditor.js';

export type ExtractionKind = 'css' | 'xpath' | 'regex';

export interface CustomExtractionRule {
  name: string;
  kind: ExtractionKind;
  selector: string;
  attribute?: string; // for css: 'text' | 'html' | attrName
  target?: 'html' | 'text'; // for regex
  maxMatches?: number;
}

export interface CustomExtractionResult {
  name: string;
  kind: ExtractionKind;
  selector: string;
  values: string[];
  matchCount: number;
  truncated: boolean;
  error?: string;
}

export interface HreflangLink {
  hreflang: string;
  href: string;
  source: 'html' | 'http_header';
  validCode: boolean;
}

export interface HreflangIssue {
  code:
    | 'HREFLANG_INVALID_CODE'
    | 'HREFLANG_MISSING_SELF_REF'
    | 'HREFLANG_MISSING_RECIPROCAL'
    | 'HREFLANG_DUPLICATE_LANG'
    | 'HREFLANG_NON_CANONICAL_TARGET';
  url: string;
  hreflang: string;
  targetUrl?: string;
  detail: string;
}

export interface HreflangAuditReport {
  pagesWithHreflang: number;
  totalLinks: number;
  issues: HreflangIssue[];
  unverifiedExternalTargets: number;
}

export interface NearDuplicatePair {
  urlA: string;
  urlB: string;
  simhashA: string;
  simhashB: string;
  hammingDistance: number;
  similarityPct: number;
  wordCountA: number;
  wordCountB: number;
}

export interface CrawlArchitectureSummary {
  seedUrl: string;
  depths: Record<string, number | null>;
  inboundCounts: Record<string, number>;
  outboundCounts: Record<string, number>;
  maxDepth: number;
  deepUrls: string[]; // depth > 3
  unreachableUrls: string[]; // depth === null
  hubUrls: Array<{ url: string; inbound: number; outbound: number; depth: number | null }>;
}

export interface SourceVsRenderedDiff {
  url: string;
  sourceReadiness: number;
  renderedReadiness: number;
  readinessDelta: number;
  changes: Array<{
    field: string;
    sourceValue: string | string[] | number | null;
    renderedValue: string | string[] | number | null;
  }>;
  internalLinksAdded: string[];
  internalLinksRemoved: string[];
  structuredDataAdded: string[];
  structuredDataRemoved: string[];
  hreflangAdded: string[];
  hreflangRemoved: string[];
  jsDependentSignals: string[];
}

const BCP47_RE = /^(?:x-default|[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|\d{3}))?)$/;
const NESTED_QUANTIFIER_RE = /\([^)]*[+*?][^)]*\)[+*?{]/;
const MAX_REGEX_INPUT_BYTES = 262_144;
const MAX_EXTRACTION_RULES = 20;

export function isValidHreflangCode(code: string): boolean {
  const trimmed = code.trim();
  if (!trimmed) return false;
  if (trimmed.toLowerCase() === 'x-default') return trimmed === 'x-default';
  // Reject underscore format (e.g. en_GB) and validate language[-Script][-REGION]
  if (trimmed.includes('_')) return false;
  const parts = trimmed.split('-');
  if (parts.length === 1) return /^[a-z]{2,3}$/i.test(parts[0]!);
  if (parts.length === 2) {
    return /^[a-z]{2,3}$/i.test(parts[0]!) && (/^[a-z]{4}$/i.test(parts[1]!) || /^[a-z]{2}$/i.test(parts[1]!) || /^\d{3}$/.test(parts[1]!));
  }
  if (parts.length === 3) {
    return /^[a-z]{2,3}$/i.test(parts[0]!) && /^[a-z]{4}$/i.test(parts[1]!) && (/^[a-z]{2}$/i.test(parts[2]!) || /^\d{3}$/.test(parts[2]!));
  }
  return BCP47_RE.test(trimmed);
}

/**
 * Translates a safe deterministic XPath subset into Cheerio traversal:
 * supports `//tag`, `//tag[@attr]`, `//tag[@attr='val']`, `//tag[contains(@attr,'val')]`,
 * `/html/head/title`, trailing `/text()`, and trailing `/@attr`.
 */
function evaluateSafeXPath($: cheerio.CheerioAPI, rawExpr: string): { values: string[]; error?: string } {
  const expr = rawExpr.trim();
  if (!expr || expr.length > 240) {
    return { values: [], error: 'XPath expression must be between 1 and 240 characters.' };
  }
  if (!expr.startsWith('/')) {
    return { values: [], error: 'XPath expression must start with / or //.' };
  }

  let attrTarget: string | null = null;
  let working = expr;
  const attrMatch = working.match(/\/@([a-zA-Z_][\w-]*)$/);
  if (attrMatch) {
    attrTarget = attrMatch[1]!;
    working = working.slice(0, -attrMatch[0].length);
  } else if (working.endsWith('/text()')) {
    working = working.slice(0, -'/text()'.length);
  }

  // Split path preserving // vs /
  const tokens: Array<{ descendant: boolean; step: string }> = [];
  let i = 0;
  while (i < working.length) {
    let descendant = false;
    if (working.startsWith('//', i)) {
      descendant = true;
      i += 2;
    } else if (working[i] === '/') {
      i += 1;
    }
    let next = i;
    let inQuotes: string | null = null;
    while (next < working.length) {
      const ch = working[next]!;
      if (inQuotes) {
        if (ch === inQuotes) inQuotes = null;
      } else if (ch === "'" || ch === '"') {
        inQuotes = ch;
      } else if (ch === '/') {
        break;
      }
      next += 1;
    }
    const step = working.slice(i, next).trim();
    if (step) tokens.push({ descendant, step });
    i = next;
  }

  if (tokens.length === 0) return { values: [], error: 'Empty XPath expression.' };

  const cssParts: string[] = [];
  for (let idx = 0; idx < tokens.length; idx += 1) {
    const { descendant, step } = tokens[idx]!;
    const stepMatch = step.match(/^([a-zA-Z*][\w-]*)(?:\[(.+)\])?$/);
    if (!stepMatch) {
      return { values: [], error: `Unsupported XPath step: ${step}` };
    }
    const tag = stepMatch[1]!;
    const predicate = stepMatch[2]?.trim();
    let css = tag;
    if (predicate) {
      const eqMatch = predicate.match(/^@([a-zA-Z_][\w-]*)\s*=\s*['"]([^'"]*)['"]$/);
      const containsMatch = predicate.match(/^contains\(\s*@([a-zA-Z_][\w-]*)\s*,\s*['"]([^'"]*)['"]\s*\)$/);
      const existsMatch = predicate.match(/^@([a-zA-Z_][\w-]*)$/);
      const idxMatch = predicate.match(/^(\d+)$/);
      if (eqMatch) {
        css += `[${eqMatch[1]}="${eqMatch[2]!.replace(/"/g, '\\"')}"]`;
      } else if (containsMatch) {
        css += `[${containsMatch[1]}*="${containsMatch[2]!.replace(/"/g, '\\"')}"]`;
      } else if (existsMatch) {
        css += `[${existsMatch[1]}]`;
      } else if (idxMatch) {
        css += `:nth-of-type(${idxMatch[1]})`;
      } else {
        return { values: [], error: `Unsupported XPath predicate: [${predicate}]` };
      }
    }
    if (idx === 0) {
      cssParts.push(css);
    } else {
      cssParts.push(descendant ? ` ${css}` : ` > ${css}`);
    }
  }

  try {
    const nodes = $(cssParts.join(''));
    const values: string[] = [];
    nodes.each((_, el) => {
      const val = attrTarget ? $(el).attr(attrTarget)?.trim() ?? '' : $(el).text().trim();
      if (val) values.push(val);
    });
    return { values };
  } catch (err) {
    return { values: [], error: err instanceof Error ? err.message : 'XPath evaluation error' };
  }
}

/**
 * Deterministic user-defined extraction engine supporting CSS selectors, safe XPath subset,
 * and bounded safe regex with ReDoS guardrails.
 */
export function runCustomExtractions(html: string, rules: readonly CustomExtractionRule[]): CustomExtractionResult[] {
  const safeRules = rules.slice(0, MAX_EXTRACTION_RULES);
  const $ = cheerio.load(html);
  let visibleText: string | null = null;

  const getVisibleText = () => {
    if (visibleText === null) {
      const clone = $('body').clone();
      clone.find('script, style, noscript, svg, template').remove();
      visibleText = clone.text().replace(/\s+/g, ' ').trim();
    }
    return visibleText;
  };

  return safeRules.map((rule) => {
    const cap = Math.max(1, Math.min(50, rule.maxMatches ?? 20));
    const name = rule.name.trim() || 'unnamed_rule';
    const selector = rule.selector.trim();
    if (!selector) {
      return { name, kind: rule.kind, selector, values: [], matchCount: 0, truncated: false, error: 'Selector is required.' };
    }

    if (rule.kind === 'css') {
      try {
        const nodes = $(selector);
        const all: string[] = [];
        const attr = rule.attribute?.trim() || 'text';
        nodes.each((_, el) => {
          const val =
            attr === 'text'
              ? $(el).text().trim()
              : attr === 'html'
                ? ($(el).html() ?? '').trim()
                : ($(el).attr(attr) ?? '').trim();
          if (val) all.push(val.slice(0, 1000));
        });
        return {
          name,
          kind: 'css',
          selector,
          values: all.slice(0, cap),
          matchCount: all.length,
          truncated: all.length > cap,
        };
      } catch (err) {
        return {
          name,
          kind: 'css',
          selector,
          values: [],
          matchCount: 0,
          truncated: false,
          error: err instanceof Error ? err.message : 'Invalid CSS selector',
        };
      }
    }

    if (rule.kind === 'xpath') {
      const out = evaluateSafeXPath($, selector);
      if (out.error) {
        return { name, kind: 'xpath', selector, values: [], matchCount: 0, truncated: false, error: out.error };
      }
      return {
        name,
        kind: 'xpath',
        selector,
        values: out.values.slice(0, cap).map((v) => v.slice(0, 1000)),
        matchCount: out.values.length,
        truncated: out.values.length > cap,
      };
    }

    // Bounded safe regex extraction
    if (selector.length > 200) {
      return { name, kind: 'regex', selector, values: [], matchCount: 0, truncated: false, error: 'Regex pattern exceeds 200-character safety limit.' };
    }
    if (NESTED_QUANTIFIER_RE.test(selector)) {
      return { name, kind: 'regex', selector, values: [], matchCount: 0, truncated: false, error: 'Regex rejected: nested quantifiers risk catastrophic backtracking.' };
    }
    try {
      const re = new RegExp(selector, 'gi');
      const sourceText = (rule.target === 'html' ? html : getVisibleText()).slice(0, MAX_REGEX_INPUT_BYTES);
      const values: string[] = [];
      let matchCount = 0;
      const deadline = Date.now() + 150; // 150ms hard execution budget per regex rule
      let m: RegExpExecArray | null;
      while ((m = re.exec(sourceText)) !== null) {
        if (Date.now() > deadline) {
          return {
            name,
            kind: 'regex',
            selector,
            values: values.slice(0, cap),
            matchCount,
            truncated: true,
            error: 'Regex extraction exceeded 150ms safety timeout.',
          };
        }
        const captured = (m[1] ?? m[0] ?? '').trim();
        if (captured) {
          matchCount += 1;
          if (values.length < cap) values.push(captured.slice(0, 1000));
        }
        if (m[0] === '') re.lastIndex += 1;
        if (matchCount >= cap * 5) break;
      }
      return { name, kind: 'regex', selector, values, matchCount, truncated: matchCount > cap };
    } catch (err) {
      return {
        name,
        kind: 'regex',
        selector,
        values: [],
        matchCount: 0,
        truncated: false,
        error: err instanceof Error ? err.message : 'Invalid regular expression',
      };
    }
  });
}

/**
 * Extracts `<link rel="alternate" hreflang="...">` and HTTP `Link` header alternates.
 */
export function extractHreflangLinks(html: string, pageUrl: string, linkHeader?: string): HreflangLink[] {
  const $ = cheerio.load(html);
  const links: HreflangLink[] = [];
  const seen = new Set<string>();

  const push = (rawLang: string, rawHref: string, source: 'html' | 'http_header') => {
    const hreflang = rawLang.trim();
    if (!hreflang || !rawHref.trim()) return;
    let resolved: string;
    try {
      resolved = new URL(rawHref.trim(), pageUrl).toString();
    } catch {
      return;
    }
    const key = `${hreflang.toLowerCase()}|${resolved}`;
    if (seen.has(key)) return;
    seen.add(key);
    links.push({
      hreflang,
      href: resolved,
      source,
      validCode: isValidHreflangCode(hreflang),
    });
  };

  $('link[rel~="alternate"][hreflang][href]').each((_, el) => {
    const lang = $(el).attr('hreflang') ?? '';
    const href = $(el).attr('href') ?? '';
    push(lang, href, 'html');
  });

  if (linkHeader) {
    const parts = linkHeader.split(',');
    for (const part of parts) {
      const urlMatch = part.match(/<([^>]+)>/);
      const relMatch = part.match(/;\s*rel="?([^";]+)"?/i);
      const langMatch = part.match(/;\s*hreflang="?([^";]+)"?/i);
      if (urlMatch && relMatch?.[1]?.toLowerCase() === 'alternate' && langMatch) {
        push(langMatch[1]!, urlMatch[1]!, 'http_header');
      }
    }
  }

  return links;
}

/**
 * Cross-page reciprocal hreflang validator. Only flags missing return tags when the
 * target URL was actually observed in the crawled set; unseen targets are counted separately.
 */
export function validateReciprocalHreflang(
  pages: readonly { url: string; canonicalUrl?: string | null; hreflangLinks: readonly HreflangLink[] }[],
): HreflangAuditReport {
  const byUrl = new Map<string, { canonicalUrl?: string | null; links: readonly HreflangLink[] }>();
  for (const p of pages) {
    byUrl.set(p.url, { canonicalUrl: p.canonicalUrl, links: p.hreflangLinks });
  }

  const issues: HreflangIssue[] = [];
  let pagesWithHreflang = 0;
  let totalLinks = 0;
  let unverifiedExternalTargets = 0;

  for (const p of pages) {
    if (!p.hreflangLinks.length) continue;
    pagesWithHreflang += 1;
    totalLinks += p.hreflangLinks.length;

    const langSeen = new Map<string, string>();
    let hasSelf = false;
    for (const link of p.hreflangLinks) {
      if (!link.validCode) {
        issues.push({
          code: 'HREFLANG_INVALID_CODE',
          url: p.url,
          hreflang: link.hreflang,
          targetUrl: link.href,
          detail: `Invalid BCP-47 hreflang code "${link.hreflang}".`,
        });
      }
      const normLang = link.hreflang.toLowerCase();
      if (langSeen.has(normLang) && langSeen.get(normLang) !== link.href) {
        issues.push({
          code: 'HREFLANG_DUPLICATE_LANG',
          url: p.url,
          hreflang: link.hreflang,
          targetUrl: link.href,
          detail: `Multiple URLs declared for hreflang "${link.hreflang}" (${langSeen.get(normLang)} and ${link.href}).`,
        });
      } else {
        langSeen.set(normLang, link.href);
      }

      if (link.href === p.url || (p.canonicalUrl && link.href === p.canonicalUrl)) {
        hasSelf = true;
      }

      const target = byUrl.get(link.href);
      if (!target) {
        if (link.href !== p.url) unverifiedExternalTargets += 1;
        continue;
      }
      if (target.canonicalUrl && target.canonicalUrl !== link.href) {
        issues.push({
          code: 'HREFLANG_NON_CANONICAL_TARGET',
          url: p.url,
          hreflang: link.hreflang,
          targetUrl: link.href,
          detail: `Hreflang target ${link.href} canonicalises to ${target.canonicalUrl}.`,
        });
      }
      if (link.href !== p.url) {
        const reciprocal = target.links.some((tl) => tl.href === p.url || (p.canonicalUrl && tl.href === p.canonicalUrl));
        if (!reciprocal) {
          issues.push({
            code: 'HREFLANG_MISSING_RECIPROCAL',
            url: p.url,
            hreflang: link.hreflang,
            targetUrl: link.href,
            detail: `${link.href} was crawled but does not contain a return hreflang link to ${p.url}.`,
          });
        }
      }
    }

    if (!hasSelf) {
      issues.push({
        code: 'HREFLANG_MISSING_SELF_REF',
        url: p.url,
        hreflang: 'self',
        detail: `${p.url} declares hreflang alternates without a self-referencing hreflang tag.`,
      });
    }
  }

  return { pagesWithHreflang, totalLinks, issues, unverifiedExternalTargets };
}

/**
 * Computes a deterministic 64-bit SimHash (16 lowercase hex chars) over 3-word shingles
 * of cleaned visible main text for near-duplicate content detection.
 */
export function computeContentSimhash(html: string): { simhash: string; wordCount: number } {
  const $ = cheerio.load(html);
  const root = $('main, [role="main"], article').first();
  const scope = root.length ? root.clone() : $('body').clone();
  scope.find('script, style, noscript, svg, nav, footer, header, template, [hidden]').remove();
  const words = scope
    .text()
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (words.length === 0) {
    return { simhash: '0000000000000000', wordCount: 0 };
  }

  const weights = new Int32Array(64);
  const shingleSize = words.length >= 3 ? 3 : 1;
  const limit = Math.min(words.length - shingleSize + 1, 4000);
  for (let i = 0; i < limit; i += 1) {
    const shingle = words.slice(i, i + shingleSize).join(' ');
    const digest = crypto.createHash('sha256').update(shingle).digest();
    const high = digest.readUInt32BE(0);
    const low = digest.readUInt32BE(4);
    for (let bit = 0; bit < 32; bit += 1) {
      weights[bit] = (weights[bit] ?? 0) + ((high >>> (31 - bit)) & 1 ? 1 : -1);
      weights[32 + bit] = (weights[32 + bit] ?? 0) + ((low >>> (31 - bit)) & 1 ? 1 : -1);
    }
  }

  let hi = 0n;
  let lo = 0n;
  for (let bit = 0; bit < 32; bit += 1) {
    if ((weights[bit] ?? 0) > 0) hi |= 1n << BigInt(31 - bit);
    if ((weights[32 + bit] ?? 0) > 0) lo |= 1n << BigInt(31 - bit);
  }
  const value = (hi << 32n) | lo;
  return { simhash: value.toString(16).padStart(16, '0'), wordCount: words.length };
}

export function hammingDistance64(hexA: string, hexB: string): number {
  const a = BigInt('0x' + hexA);
  const b = BigInt('0x' + hexB);
  let xor = a ^ b;
  let dist = 0;
  while (xor > 0n) {
    xor &= xor - 1n;
    dist += 1;
  }
  return dist;
}

/**
 * Finds near-duplicate page pairs (Hamming distance <= maxDistance on 64-bit SimHash)
 * while excluding exact contentHash matches and short boilerplate pages (< minWords).
 */
export function findNearDuplicatePairs(
  pages: readonly { url: string; contentHash: string; simhash: string; wordCount: number }[],
  maxDistance = 4,
  minWords = 40,
  maxPairs = 200,
): NearDuplicatePair[] {
  const eligible = pages.filter((p) => p.wordCount >= minWords && /^[0-9a-f]{16}$/i.test(p.simhash));
  // Bucket by 16-bit prefix bands (pigeonhole: for d <= 3 at least 1 of 4 16-bit bands matches;
  // for up to 2,000 eligible pages or band collisions, verify exact Hamming distance).
  const pairs: NearDuplicatePair[] = [];
  const seenPairs = new Set<string>();

  const checkPair = (a: typeof eligible[number], b: typeof eligible[number]) => {
    if (a.url === b.url || a.contentHash === b.contentHash) return;
    const key = a.url < b.url ? `${a.url}|${b.url}` : `${b.url}|${a.url}`;
    if (seenPairs.has(key)) return;
    const dist = hammingDistance64(a.simhash, b.simhash);
    if (dist <= maxDistance) {
      seenPairs.add(key);
      pairs.push({
        urlA: a.url,
        urlB: b.url,
        simhashA: a.simhash,
        simhashB: b.simhash,
        hammingDistance: dist,
        similarityPct: Math.round(((64 - dist) / 64) * 1000) / 10,
        wordCountA: a.wordCount,
        wordCountB: b.wordCount,
      });
    }
  };

  if (eligible.length <= 500) {
    for (let i = 0; i < eligible.length && pairs.length < maxPairs; i += 1) {
      for (let j = i + 1; j < eligible.length && pairs.length < maxPairs; j += 1) {
        checkPair(eligible[i]!, eligible[j]!);
      }
    }
  } else {
    const bands = [0, 4, 8, 12];
    const buckets = new Map<string, number[]>();
    for (let i = 0; i < eligible.length; i += 1) {
      for (const offset of bands) {
        const bk = `${offset}:${eligible[i]!.simhash.slice(offset, offset + 4)}`;
        const arr = buckets.get(bk);
        if (arr) arr.push(i);
        else buckets.set(bk, [i]);
      }
    }
    for (const indices of buckets.values()) {
      if (indices.length < 2 || indices.length > 200) continue;
      for (let i = 0; i < indices.length && pairs.length < maxPairs; i += 1) {
        for (let j = i + 1; j < indices.length && pairs.length < maxPairs; j += 1) {
          checkPair(eligible[indices[i]!]!, eligible[indices[j]!]!);
        }
      }
    }
  }

  return pairs.sort((a, b) => a.hammingDistance - b.hammingDistance || a.urlA.localeCompare(b.urlA));
}

/**
 * Computes exact BFS click depth from `seedUrl`, inbound/outbound internal link counts,
 * deep URLs (> 3 clicks), and unreachable/orphan URLs across crawled pages.
 */
export function computeCrawlLinkDepth(
  seedUrl: string,
  pages: readonly { url: string; internalLinks: readonly string[] }[],
): CrawlArchitectureSummary {
  const known = new Set(pages.map((p) => p.url));
  const adjacency = new Map<string, string[]>();
  const inboundCounts: Record<string, number> = {};
  const outboundCounts: Record<string, number> = {};

  for (const p of pages) {
    inboundCounts[p.url] = inboundCounts[p.url] ?? 0;
    const uniqueOut = Array.from(new Set(p.internalLinks.filter((t) => t !== p.url)));
    outboundCounts[p.url] = uniqueOut.length;
    adjacency.set(p.url, uniqueOut);
  }
  for (const p of pages) {
    for (const target of adjacency.get(p.url) ?? []) {
      if (known.has(target)) {
        inboundCounts[target] = (inboundCounts[target] ?? 0) + 1;
      }
    }
  }

  const depths: Record<string, number | null> = {};
  for (const url of known) depths[url] = null;

  const start = known.has(seedUrl) ? seedUrl : pages[0]?.url;
  let maxDepth = 0;
  if (start) {
    depths[start] = 0;
    const queue: string[] = [start];
    let head = 0;
    while (head < queue.length) {
      const current = queue[head++]!;
      const d = depths[current]!;
      for (const next of adjacency.get(current) ?? []) {
        if (known.has(next) && depths[next] === null) {
          depths[next] = d + 1;
          if (d + 1 > maxDepth) maxDepth = d + 1;
          queue.push(next);
        }
      }
    }
  }

  const deepUrls: string[] = [];
  const unreachableUrls: string[] = [];
  for (const [url, d] of Object.entries(depths)) {
    if (d === null) unreachableUrls.push(url);
    else if (d > 3) deepUrls.push(url);
  }

  const hubUrls = Array.from(known)
    .map((url) => ({
      url,
      inbound: inboundCounts[url] ?? 0,
      outbound: outboundCounts[url] ?? 0,
      depth: depths[url] ?? null,
    }))
    .sort((a, b) => b.inbound - a.inbound || b.outbound - a.outbound)
    .slice(0, 20);

  return {
    seedUrl,
    depths,
    inboundCounts,
    outboundCounts,
    maxDepth,
    deepUrls,
    unreachableUrls,
    hubUrls,
  };
}

function extractSameOriginLinks(html: string, pageUrl: string): string[] {
  const $ = cheerio.load(html);
  const links = new Set<string>();
  let origin: string;
  try {
    origin = new URL(pageUrl).origin;
  } catch {
    return [];
  }
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim();
    if (!href || href.startsWith('#') || href.startsWith('javascript:') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
    try {
      const u = new URL(href, pageUrl);
      u.hash = '';
      if (u.origin === origin) links.add(u.toString());
    } catch {
      // ignore malformed href
    }
  });
  return Array.from(links).sort();
}

/**
 * Compares raw static HTML against a rendered DOM HTML snapshot for the same URL
 * to detect JavaScript-injected canonicals, titles, robots directives, headings,
 * structured data, hreflang tags, and internal links.
 */
export function diffSourceVsRenderedHtml(
  url: string,
  sourceHtml: string,
  renderedHtml: string,
): SourceVsRenderedDiff {
  const srcAudit = auditHtmlDocument({ url, statusCode: 200, html: sourceHtml, responseTimeMs: 0, dataOrigin: 'imported' });
  const renAudit = auditHtmlDocument({ url, statusCode: 200, html: renderedHtml, responseTimeMs: 0, dataOrigin: 'imported' });

  const changes: SourceVsRenderedDiff['changes'] = [];
  const jsDependentSignals: string[] = [];

  if (srcAudit.title !== renAudit.title) {
    changes.push({ field: 'title', sourceValue: srcAudit.title, renderedValue: renAudit.title });
    jsDependentSignals.push('JS_MODIFIED_TITLE');
  }
  if (srcAudit.metaDescription !== renAudit.metaDescription) {
    changes.push({ field: 'metaDescription', sourceValue: srcAudit.metaDescription, renderedValue: renAudit.metaDescription });
    jsDependentSignals.push('JS_MODIFIED_META_DESCRIPTION');
  }
  if (srcAudit.canonicalUrl !== renAudit.canonicalUrl) {
    changes.push({ field: 'canonicalUrl', sourceValue: srcAudit.canonicalUrl, renderedValue: renAudit.canonicalUrl });
    jsDependentSignals.push(srcAudit.canonicalUrl ? 'JS_MODIFIED_CANONICAL' : 'JS_INJECTED_CANONICAL');
  }
  if (srcAudit.metaRobots !== renAudit.metaRobots) {
    changes.push({ field: 'metaRobots', sourceValue: srcAudit.metaRobots, renderedValue: renAudit.metaRobots });
    jsDependentSignals.push('JS_MODIFIED_ROBOTS');
  }
  if (JSON.stringify(srcAudit.h1s) !== JSON.stringify(renAudit.h1s)) {
    changes.push({ field: 'h1s', sourceValue: srcAudit.h1s, renderedValue: renAudit.h1s });
    jsDependentSignals.push(srcAudit.h1s.length === 0 && renAudit.h1s.length > 0 ? 'JS_INJECTED_H1' : 'JS_MODIFIED_H1');
  }
  if (srcAudit.wordCount !== renAudit.wordCount) {
    changes.push({ field: 'wordCount', sourceValue: srcAudit.wordCount, renderedValue: renAudit.wordCount });
    if (renAudit.wordCount >= srcAudit.wordCount + 50 && renAudit.wordCount > srcAudit.wordCount * 1.5) {
      jsDependentSignals.push('JS_RENDERED_CONTENT_EXPANSION');
    }
  }

  const srcLinks = new Set(extractSameOriginLinks(sourceHtml, url));
  const renLinks = new Set(extractSameOriginLinks(renderedHtml, url));
  const internalLinksAdded = Array.from(renLinks).filter((l) => !srcLinks.has(l));
  const internalLinksRemoved = Array.from(srcLinks).filter((l) => !renLinks.has(l));
  if (internalLinksAdded.length > 0) jsDependentSignals.push('JS_INJECTED_INTERNAL_LINKS');

  const srcSchema = new Set(srcAudit.structuredDataTypes);
  const renSchema = new Set(renAudit.structuredDataTypes);
  const structuredDataAdded = Array.from(renSchema).filter((t) => !srcSchema.has(t));
  const structuredDataRemoved = Array.from(srcSchema).filter((t) => !renSchema.has(t));
  if (structuredDataAdded.length > 0) jsDependentSignals.push('JS_INJECTED_JSONLD');

  const srcHreflang = new Set(extractHreflangLinks(sourceHtml, url).map((h) => `${h.hreflang}:${h.href}`));
  const renHreflang = new Set(extractHreflangLinks(renderedHtml, url).map((h) => `${h.hreflang}:${h.href}`));
  const hreflangAdded = Array.from(renHreflang).filter((h) => !srcHreflang.has(h));
  const hreflangRemoved = Array.from(srcHreflang).filter((h) => !renHreflang.has(h));
  if (hreflangAdded.length > 0 || hreflangRemoved.length > 0) jsDependentSignals.push('JS_MODIFIED_HREFLANG');

  return {
    url,
    sourceReadiness: srcAudit.readinessScore,
    renderedReadiness: renAudit.readinessScore,
    readinessDelta: renAudit.readinessScore - srcAudit.readinessScore,
    changes,
    internalLinksAdded,
    internalLinksRemoved,
    structuredDataAdded,
    structuredDataRemoved,
    hreflangAdded,
    hreflangRemoved,
    jsDependentSignals,
  };
}

export interface ExtractedProductOffer {
  sku: string | null;
  name: string | null;
  price: number | null;
  currency: string | null;
  availability: string | null;
}

/**
 * Extracts Schema.org Product / Offer JSON-LD records from page HTML for catalogue reconciliation.
 */
export function extractProductOffersFromHtml(html: string): ExtractedProductOffer[] {
  const $ = cheerio.load(html);
  const offers: ExtractedProductOffer[] = [];

  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).text().trim();
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown> | Array<Record<string, unknown>>;
      const items = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed['@graph'])
          ? (parsed['@graph'] as Array<Record<string, unknown>>)
          : [parsed];
      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const typeVal = String(item['@type'] ?? '').toLowerCase();
        if (!typeVal.includes('product')) continue;
        const sku = item.sku ? String(item.sku) : null;
        const name = item.name ? String(item.name) : null;
        const rawOffers = Array.isArray(item.offers) ? item.offers : item.offers ? [item.offers] : [];
        if (rawOffers.length === 0) {
          offers.push({ sku, name, price: null, currency: null, availability: null });
        } else {
          for (const off of rawOffers as Array<Record<string, unknown>>) {
            const p = off?.price !== undefined ? Number.parseFloat(String(off.price)) : NaN;
            const availRaw = String(off?.availability ?? '').toLowerCase();
            const availability = availRaw.includes('instock')
              ? 'in_stock'
              : availRaw.includes('outofstock')
                ? 'out_of_stock'
                : availRaw.includes('preorder')
                  ? 'preorder'
                  : availRaw.includes('backorder')
                    ? 'backorder'
                    : null;
            offers.push({
              sku: off?.sku ? String(off.sku) : sku,
              name,
              price: Number.isFinite(p) ? p : null,
              currency: off?.priceCurrency ? String(off.priceCurrency).toUpperCase() : null,
              availability,
            });
          }
        }
      }
    } catch {
      // ignore malformed JSON-LD
    }
  });

  return offers;
}
