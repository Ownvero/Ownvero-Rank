import {
  extractDomainFromUrl,
  hostMatchesAnyDomain,
  hostMatchesDomain,
  type CitationRecord,
} from '@ownvero-rank/contracts';

/**
 * High-accuracy Citation Extractor & Domain Categorizer (target: ≥98% accuracy).
 * Adapted from Canonry/canonry (domain-matching) and elmohq/elmo (citations/domain-categories).
 */

const UGC_DOMAINS = new Set([
  'reddit.com',
  'quora.com',
  'stackoverflow.com',
  'stackexchange.com',
  'news.ycombinator.com',
  'linkedin.com',
  'x.com',
  'twitter.com',
  'youtube.com',
  'mumsnet.com',
  'pistonheads.com',
]);

const DIRECTORY_REVIEW_DOMAINS = new Set([
  'checkatrade.com',
  'trustpilot.com',
  'g2.com',
  'capterra.com',
  'capterra.co.uk',
  'yell.com',
  'yelp.com',
  'yelp.co.uk',
  'clutch.co',
  'bark.com',
  'mybuilder.com',
  'ratedpeople.com',
  'which.co.uk',
  'tripadvisor.com',
]);

const EDITORIAL_DOMAINS = new Set([
  'bbc.co.uk',
  'bbc.com',
  'theguardian.com',
  'forbes.com',
  'techcrunch.com',
  'wired.com',
  'ft.com',
  'searchengineland.com',
  'searchenginejournal.com',
  'ahrefs.com',
  'moz.com',
  'wikipedia.org',
]);

const DOCS_DOMAINS = new Set([
  'developers.google.com',
  'developers.openai.com',
  'docs.anthropic.com',
  'learn.microsoft.com',
  'developer.mozilla.org',
  'github.com',
  'schema.org',
  'wrcplc.co.uk',
]);

export function classifyDomainCategory(
  normalizedDomain: string,
  belongsToBrand: boolean,
  belongsToCompetitor: string | null,
): CitationRecord['domainCategory'] {
  if (belongsToBrand) return 'brand_owned';
  if (belongsToCompetitor) return 'competitor';
  if (
    normalizedDomain.endsWith('.gov') ||
    normalizedDomain.endsWith('.gov.uk') ||
    normalizedDomain.endsWith('.edu') ||
    normalizedDomain.endsWith('.ac.uk')
  ) {
    return 'government_edu';
  }
  if (hostMatchesAnyDomain(normalizedDomain, Array.from(UGC_DOMAINS))) return 'ugc_forum';
  if (hostMatchesAnyDomain(normalizedDomain, Array.from(DIRECTORY_REVIEW_DOMAINS))) return 'directory_review';
  if (hostMatchesAnyDomain(normalizedDomain, Array.from(DOCS_DOMAINS)) || normalizedDomain.startsWith('docs.')) {
    return 'documentation';
  }
  if (hostMatchesAnyDomain(normalizedDomain, Array.from(EDITORIAL_DOMAINS))) return 'editorial_media';
  return 'other';
}

function cleanExtractedUrl(raw: string): string | null {
  // Trim trailing prose punctuation and unmatched parentheses/brackets
  let url = raw.trim().replace(/[.,;:!?'"`]+$/, '');
  while (url.endsWith(')') && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)) {
    url = url.slice(0, -1);
  }
  while (url.endsWith(']') && (url.match(/\[/g)?.length ?? 0) < (url.match(/\]/g)?.length ?? 0)) {
    url = url.slice(0, -1);
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    // Strip tracking parameters (utm_*, fbclid, gclid) for canonical citation deduplication
    const toDelete: string[] = [];
    parsed.searchParams.forEach((_, k) => {
      if (/^(utm_|fbclid|gclid|ref_src|mc_cid|mc_eid)/i.test(k)) {
        toDelete.push(k);
      }
    });
    for (const k of toDelete) parsed.searchParams.delete(k);
    // Normalize trailing slash on bare origins only
    let normalized = parsed.toString();
    if (parsed.pathname === '/' && !parsed.search && !parsed.hash) {
      normalized = normalized.replace(/\/$/, '');
    }
    return normalized;
  } catch {
    return null;
  }
}

export interface CitationExtractionConfig {
  brandDomains: readonly string[];
  competitors?: ReadonlyArray<{ name: string; domain: string }>;
  structuredCitations?: ReadonlyArray<{ url: string; title?: string }>;
}

export function extractCitations(
  rawText: string,
  config: CitationExtractionConfig,
): CitationRecord[] {
  const found: Array<{ url: string; anchorText?: string }> = [];
  const seen = new Set<string>();

  const addCandidate = (rawUrl: string, anchorText?: string) => {
    const clean = cleanExtractedUrl(rawUrl);
    if (!clean) return;
    const parsed = new URL(clean);
    const canonicalHost = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const canonicalPath = parsed.pathname.replace(/\/+$/, '') || '';
    const dedupKey = `${canonicalHost}${canonicalPath}${parsed.search}`.toLowerCase();
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);
    found.push({ url: clean, anchorText });
  };

  // 1. Structured citations returned by grounded APIs (OpenAI annotations, Perplexity citations, Gemini groundingChunks)
  for (const sc of config.structuredCitations ?? []) {
    addCandidate(sc.url, sc.title);
  }

  // 2. Markdown links [anchor](https://...)
  const mdLinkRe = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi;
  let m: RegExpExecArray | null;
  while ((m = mdLinkRe.exec(rawText)) !== null) {
    addCandidate(m[2]!, m[1]?.trim());
  }

  // 3. Reference-style footnotes [1]: https://...
  const refFootRe = /^\s*\[[^\]]+\]:\s*(https?:\/\/\S+)/gim;
  while ((m = refFootRe.exec(rawText)) !== null) {
    addCandidate(m[1]!);
  }

  // 4. Bare URLs in prose
  const bareUrlRe = /https?:\/\/[^\s<>"'`)\]]+/gi;
  while ((m = bareUrlRe.exec(rawText)) !== null) {
    addCandidate(m[0]!);
  }

  return found.map((entry, idx) => {
    const normalizedDomain = extractDomainFromUrl(entry.url);
    const belongsToBrand = hostMatchesAnyDomain(normalizedDomain, config.brandDomains);
    const matchedComp =
      (config.competitors ?? []).find((c) => hostMatchesDomain(normalizedDomain, c.domain))?.name ?? null;

    return {
      url: entry.url,
      normalizedDomain,
      anchorText: entry.anchorText,
      position: idx + 1,
      belongsToBrand,
      belongsToCompetitor: belongsToBrand ? null : matchedComp,
      domainCategory: classifyDomainCategory(normalizedDomain, belongsToBrand, belongsToBrand ? null : matchedComp),
    };
  });
}
