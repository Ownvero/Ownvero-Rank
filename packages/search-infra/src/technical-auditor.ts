import { safeFetch } from './safe-http.js';
import crypto from 'node:crypto';
import * as cheerio from 'cheerio';
import type { Thing, WithContext } from 'schema-dts';
import {
  normalizeHostname,
  type DataOrigin,
  type PageAuditResult,
  type TechnicalDefect,
} from '@ownvero-rank/contracts';

export interface AuditHtmlInput {
  url: string;
  finalUrl?: string;
  statusCode: number;
  html: string;
  responseTimeMs: number;
  redirectHops?: number;
  xRobotsTag?: string;
  dataOrigin?: DataOrigin;
}

function extractJsonLd(
  $: cheerio.CheerioAPI,
  url: string,
): { types: string[]; defects: TechnicalDefect[] } {
  const types: string[] = [];
  const defects: TechnicalDefect[] = [];
  const scripts = $('script[type="application/ld+json"]');

  if (scripts.length === 0) {
    defects.push({
      code: 'STRUCTURED_DATA_MISSING',
      category: 'structured_data',
      severity: 'medium',
      url,
      message: 'No JSON-LD structured data detected',
      evidence: '0 <script type="application/ld+json"> blocks found',
      recommendation: 'Add validated Schema.org JSON-LD (e.g. Organization, Article, Product, or Service) matching visible page content.',
    });
    return { types, defects };
  }

  scripts.each((idx, el) => {
    const raw = $(el).text().trim();
    if (!raw) {
      defects.push({
        code: 'JSONLD_EMPTY',
        category: 'structured_data',
        severity: 'medium',
        url,
        message: `Empty JSON-LD block #${idx + 1}`,
        evidence: 'script[type="application/ld+json"] contained no payload',
        recommendation: 'Remove empty JSON-LD tags or populate valid Schema.org markup.',
      });
      return;
    }
    try {
      const parsed = JSON.parse(raw) as WithContext<Thing> | Array<WithContext<Thing>> | Record<string, unknown>;
      const rawItems = Array.isArray(parsed)
        ? parsed
        : Array.isArray((parsed as Record<string, unknown>)['@graph'])
          ? ((parsed as Record<string, unknown>)['@graph'] as unknown[])
          : [parsed];
      const items = rawItems.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null);

      const rootContext = !Array.isArray(parsed) ? (parsed as Record<string, unknown>)['@context'] : undefined;
      for (const item of items) {
        const ctx = item['@context'] ?? rootContext;
        const t = item['@type'];
        if (!ctx || !String(ctx).toLowerCase().includes('schema.org')) {
          defects.push({
            code: 'JSONLD_MISSING_CONTEXT',
            category: 'structured_data',
            severity: 'medium',
            url,
            message: 'JSON-LD block missing valid https://schema.org @context',
            evidence: `Observed @context: ${String(ctx ?? 'undefined')}`,
            recommendation: 'Set "@context": "https://schema.org" on every structured data block.',
          });
        }
        if (typeof t === 'string') {
          types.push(t);
        } else if (Array.isArray(t)) {
          for (const sub of t) types.push(String(sub));
        } else {
          defects.push({
            code: 'JSONLD_MISSING_TYPE',
            category: 'structured_data',
            severity: 'medium',
            url,
            message: 'JSON-LD item missing @type property',
            evidence: raw.slice(0, 140),
            recommendation: 'Declare a valid Schema.org @type for each entity.',
          });
        }
      }
    } catch (err) {
      defects.push({
        code: 'JSONLD_INVALID_SYNTAX',
        category: 'structured_data',
        severity: 'high',
        url,
        message: `Invalid JSON-LD syntax in block #${idx + 1}`,
        evidence: err instanceof Error ? err.message : 'JSON parse failure',
        recommendation: 'Fix malformed JSON-LD syntax so search and AI parsers can extract entities.',
      });
    }
  });

  return { types: Array.from(new Set(types)), defects };
}

/**
 * Deterministic 18-rule Technical SEO & Content-Readiness Auditor.
 * Adapted from StJudeWasHere/seonaut (MIT, a67387fe63a2) & cucuwang/geoptimize (MIT, 33d7655a3329).
 */
export function auditHtmlDocument(input: AuditHtmlInput): PageAuditResult {
  const {
    url,
    finalUrl = url,
    statusCode,
    html,
    responseTimeMs,
    redirectHops = 0,
    dataOrigin = 'live_observed',
  } = input;

  const defects: TechnicalDefect[] = [];
  const $ = cheerio.load(html);
  const contentHash = crypto.createHash('sha256').update(html).digest('hex').slice(0, 16);

  // 1. HTTP status code
  if (statusCode >= 500) {
    defects.push({
      code: 'HTTP_5XX_ERROR',
      category: 'indexability',
      severity: 'critical',
      url,
      message: `Server returned HTTP ${statusCode}`,
      evidence: `Status code ${statusCode} on ${finalUrl}`,
      recommendation: 'Resolve server error immediately to prevent de-indexing.',
    });
  } else if (statusCode >= 400) {
    defects.push({
      code: 'HTTP_4XX_ERROR',
      category: 'indexability',
      severity: 'critical',
      url,
      message: `Client error HTTP ${statusCode}`,
      evidence: `Status code ${statusCode} on ${finalUrl}`,
      recommendation: 'Restore page or implement a 301 redirect to the nearest canonical equivalent.',
    });
  }

  // 2. Redirect chains
  if (redirectHops >= 2) {
    defects.push({
      code: 'REDIRECT_CHAIN',
      category: 'links',
      severity: 'high',
      url,
      message: `Redirect chain of ${redirectHops} hops detected`,
      evidence: `${url} -> ${finalUrl} (${redirectHops} hops)`,
      recommendation: 'Collapse redirect chains to a single direct 301 hop.',
    });
  }

  // 3. Slow TTFB / response latency
  if (responseTimeMs > 1200) {
    defects.push({
      code: 'SLOW_RESPONSE_TTFB',
      category: 'performance',
      severity: 'medium',
      url,
      message: `Slow server response time (${responseTimeMs}ms)`,
      evidence: `Measured TTFB ${responseTimeMs}ms > 1200ms threshold`,
      recommendation: 'Enable edge caching, database query caching, or static pre-rendering to keep TTFB under 600ms.',
    });
  }

  // 4. Title checks
  const titleText = $('title').first().text().trim() || null;
  if (!titleText) {
    defects.push({
      code: 'TITLE_MISSING',
      category: 'metadata',
      severity: 'critical',
      url,
      message: 'Missing <title> tag',
      evidence: 'No non-empty <title> element found in <head>',
      recommendation: 'Add a unique, descriptive 35-60 character <title> reflecting primary user intent.',
    });
  } else if (titleText.length < 20) {
    defects.push({
      code: 'TITLE_TOO_SHORT',
      category: 'metadata',
      severity: 'medium',
      url,
      message: `Title tag too short (${titleText.length} chars)`,
      evidence: titleText,
      recommendation: 'Expand title to 35-60 characters with clear topic and brand/location specificity.',
    });
  } else if (titleText.length > 68) {
    defects.push({
      code: 'TITLE_TOO_LONG',
      category: 'metadata',
      severity: 'low',
      url,
      message: `Title tag exceeds recommended length (${titleText.length} chars)`,
      evidence: titleText,
      recommendation: 'Trim title under 65 characters to avoid SERP truncation.',
    });
  }

  // 5. Meta description
  const metaDescription =
    $('meta[name="description"], meta[name="Description"]').first().attr('content')?.trim() || null;
  if (!metaDescription) {
    defects.push({
      code: 'META_DESCRIPTION_MISSING',
      category: 'metadata',
      severity: 'high',
      url,
      message: 'Missing meta description',
      evidence: 'No <meta name="description"> tag present',
      recommendation: 'Add a factual 120-158 character meta description summarizing the page value proposition.',
    });
  }

  // 6. Meta robots noindex
  const htmlRules = $('meta[name="robots" i], meta[name="googlebot" i]')
    .map((_, node) => $(node).attr('content')?.trim() || '').get().filter(Boolean);
  const rules = [...new Set(htmlRules)];
  if (input.xRobotsTag?.trim()) rules.push('X-Robots-Tag: ' + input.xRobotsTag.trim());
  const metaRobots = rules.join(', ') || null;
  const deniesIndexing = Boolean(metaRobots && /\b(?:noindex|none)\b/i.test(metaRobots));
  if (deniesIndexing) {
    defects.push({
      code: 'META_ROBOTS_NOINDEX',
      category: 'indexability',
      severity: 'critical',
      url,
      message: 'A robots directive restricts indexing',
      evidence: String(metaRobots),
      recommendation: 'Check which crawler the directive applies to and whether the restriction is intentional.',
    });
  }

  // 7. Canonical validation
  const canonicalLinks = $('link[rel~="canonical" i]').map((_, node) => $(node).attr('href')?.trim() || '').get().filter(Boolean);
  const canonicalUrl = canonicalLinks[0] ?? null;
  const destinations = new Set(canonicalLinks.map(link => URL.canParse(link, finalUrl) ? new URL(link, finalUrl).href : link));
  if (destinations.size > 1) {
    defects.push({
      code: 'CANONICAL_MULTIPLE', category: 'canonical', severity: 'high', url,
      message: 'Conflicting canonical destinations',
      evidence: [...destinations].slice(0, 3).map(link => link.slice(0, 2048)).join(' · '),
      recommendation: 'Confirm the preferred URL and keep a single canonical destination.',
    });
  }
  if (!canonicalUrl) {
    defects.push({
      code: 'CANONICAL_MISSING',
      category: 'canonical',
      severity: 'medium',
      url,
      message: 'Missing rel="canonical" link element',
      evidence: 'No <link rel="canonical"> found',
      recommendation: 'Add an explicit self-referencing HTTPS canonical URL.',
    });
  } else {
    try {
      const resolvedCanon = new URL(canonicalUrl, finalUrl).toString();
      if (normalizeHostname(resolvedCanon) !== normalizeHostname(finalUrl)) {
        defects.push({
          code: 'CANONICAL_CROSS_DOMAIN',
          category: 'canonical',
          severity: 'high',
          url,
          message: 'Canonical points to a different domain',
          evidence: `Page ${finalUrl} canonicalizes to ${resolvedCanon}`,
          recommendation: 'Verify cross-domain syndication intent or point canonical to the primary host.',
        });
      }
      if (deniesIndexing && resolvedCanon !== finalUrl) {
        defects.push({
          code: 'CANONICAL_NOINDEX_CONFLICT',
          category: 'canonical',
          severity: 'high',
          url,
          message: 'Conflicting noindex + non-self canonical directive',
          evidence: `robots=${metaRobots}, canonical=${resolvedCanon}`,
          recommendation: 'Do not mix noindex with external canonicals; choose one clear consolidation signal.',
        });
      }
    } catch {
      defects.push({
        code: 'CANONICAL_INVALID_URL',
        category: 'canonical',
        severity: 'high',
        url,
        message: 'Malformed canonical URL',
        evidence: canonicalUrl,
        recommendation: 'Use a valid absolute HTTPS URL in rel="canonical".',
      });
    }
  }

  // 8. H1 and heading hierarchy
  const h1s = $('h1')
    .map((_, el) => $(el).text().trim())
    .get()
    .filter(Boolean);
  if (h1s.length === 0) {
    defects.push({
      code: 'H1_MISSING',
      category: 'headings',
      severity: 'high',
      url,
      message: 'Missing H1 heading',
      evidence: '0 non-empty <h1> elements found',
      recommendation: 'Add a single primary <h1> heading stating the core topic of the page.',
    });
  } else if (h1s.length > 1) {
    defects.push({
      code: 'H1_MULTIPLE',
      category: 'headings',
      severity: 'medium',
      url,
      message: `Multiple H1 headings detected (${h1s.length})`,
      evidence: h1s.join(' | '),
      recommendation: 'Use one primary <h1> and demote secondary section titles to <h2>.',
    });
  }

  // Heading level skip check (e.g., H1 -> H3 without H2)
  const headingLevels: number[] = [];
  $('h1, h2, h3, h4, h5, h6').each((_, el) => {
    const tag = el.tagName?.toLowerCase() ?? '';
    const num = Number(tag.replace('h', ''));
    if (num >= 1 && num <= 6) headingLevels.push(num);
  });
  for (let i = 1; i < headingLevels.length; i++) {
    if ((headingLevels[i] ?? 0) - (headingLevels[i - 1] ?? 0) > 1) {
      defects.push({
        code: 'HEADING_HIERARCHY_SKIP',
        category: 'headings',
        severity: 'low',
        url,
        message: `Skipped heading level (H${headingLevels[i - 1]} -> H${headingLevels[i]})`,
        evidence: `Heading sequence: ${headingLevels.map((l) => `H${l}`).join(' > ')}`,
        recommendation: 'Maintain sequential heading nesting for semantic outline extraction and accessibility.',
      });
      break;
    }
  }

  // 9. Accessibility: html lang, viewport, images without alt
  const htmlLang = $('html').attr('lang')?.trim();
  if (!htmlLang) {
    defects.push({
      code: 'HTML_LANG_MISSING',
      category: 'accessibility',
      severity: 'medium',
      url,
      message: 'Missing lang attribute on <html> element',
      evidence: '<html> has no lang attribute',
      recommendation: 'Set <html lang="en-GB"> (or appropriate BCP-47 locale) for search and screen readers.',
    });
  }

  if ($('meta[name="viewport"]').length === 0) {
    defects.push({
      code: 'VIEWPORT_MISSING',
      category: 'accessibility',
      severity: 'high',
      url,
      message: 'Missing responsive viewport meta tag',
      evidence: 'No <meta name="viewport"> found',
      recommendation: 'Add <meta name="viewport" content="width=device-width, initial-scale=1"> for mobile indexing.',
    });
  }

  let imagesWithoutAlt = 0;
  $('img').each((_, el) => {
    const alt = $(el).attr('alt');
    const role = $(el).attr('role');
    if (alt === undefined && role !== 'presentation') {
      imagesWithoutAlt += 1;
    }
  });
  if (imagesWithoutAlt > 0) {
    defects.push({
      code: 'IMAGES_MISSING_ALT',
      category: 'accessibility',
      severity: 'medium',
      url,
      message: `${imagesWithoutAlt} image(s) missing alt attribute`,
      evidence: `${imagesWithoutAlt} <img> elements lack alt text`,
      recommendation: 'Provide concise descriptive alt text for informational images or alt="" for decorative ones.',
    });
  }

  // 10. Links analysis (internal, external, broken/empty hrefs)
  const pageHost = normalizeHostname(finalUrl);
  let internalLinksCount = 0;
  let externalLinksCount = 0;
  let emptyLinksCount = 0;

  $('a').each((_, el) => {
    const href = $(el).attr('href')?.trim();
    if (!href || href === '#' || href.toLowerCase().startsWith('javascript:')) {
      emptyLinksCount += 1;
      return;
    }
    if (href.startsWith('mailto:') || href.startsWith('tel:')) return;
    try {
      const target = new URL(href, finalUrl);
      if (normalizeHostname(target.toString()) === pageHost) {
        internalLinksCount += 1;
      } else {
        externalLinksCount += 1;
      }
    } catch {
      emptyLinksCount += 1;
    }
  });

  if (emptyLinksCount > 0) {
    defects.push({
      code: 'BROKEN_OR_EMPTY_LINKS',
      category: 'links',
      severity: 'medium',
      url,
      message: `${emptyLinksCount} empty or javascript: anchor link(s) detected`,
      evidence: `${emptyLinksCount} <a> elements lack crawlable URLs`,
      recommendation: 'Replace placeholder or JS-only anchors with semantic <button> elements or valid href URLs.',
    });
  }

  // 11. Body text is descriptive evidence. Concise answers and short utility
  // pages must not lose points because of word count. Avoid merging adjacent
  // headings, paragraphs and cells when counting source text.
  const body = $('body').clone();
  body.find('script, style, noscript, svg, [hidden], template').remove();
  body.find('address, article, aside, blockquote, br, dd, div, dt, figcaption, h1, h2, h3, h4, h5, h6, li, p, section, td, th').after(' ');
  const bodyText = body.text().trim();
  const wordCount = bodyText ? bodyText.split(/\s+/).length : 0;
  const paragraphs = body.find('p').filter((_, el) => Boolean($(el).text().trim())).length;
  // Keep the legacy code for existing clients and reports. This structural
  // observation is informational and contributes zero score penalty.
  if (paragraphs <= 1 && !body.find('main, [role="main"], article, table, ul li, ol li, dl, form, video, audio').length) {
    defects.push({
      code: 'THIN_CONTENT',
      category: 'content_readiness',
      severity: 'info',
      url,
      message: 'Limited semantic content structure in the source HTML',
      evidence: `${paragraphs} text paragraphs and no main landmark, article, list, table, form or media block`,
      recommendation: 'Check whether the source exposes the intended answer or relies on rendering. A short answer can be complete.',
    });
  }

  // 12. Structured data validation (schema-dts informed)
  const jsonLd = extractJsonLd($, url);
  defects.push(...jsonLd.defects);

  // Deterministic readiness score (100 minus severity-weighted penalties)
  const severityPenalty: Record<TechnicalDefect['severity'], number> = {
    critical: 22,
    high: 12,
    medium: 6,
    low: 3,
    info: 0,
  };
  const totalPenalty = defects.reduce((acc, d) => acc + severityPenalty[d.severity], 0);
  const readinessScore = Math.max(0, Math.min(100, Math.round(100 - totalPenalty)));

  return {
    url,
    finalUrl,
    statusCode,
    contentHash,
    fetchedAt: new Date().toISOString(),
    responseTimeMs,
    dataOrigin,
    title: titleText,
    metaDescription,
    canonicalUrl,
    metaRobots,
    h1s,
    wordCount,
    internalLinksCount,
    externalLinksCount,
    imagesWithoutAlt,
    structuredDataTypes: jsonLd.types,
    defects,
    readinessScore,
  };
}

/**
 * Cross-page site-level duplicate detection (duplicate titles and identical content hashes).
 */
export function detectSiteLevelDefects(pages: readonly PageAuditResult[]): TechnicalDefect[] {
  const siteDefects: TechnicalDefect[] = [];
  const byTitle = new Map<string, string[]>();
  const byHash = new Map<string, string[]>();

  for (const p of pages) {
    if (p.title) {
      const key = p.title.toLowerCase();
      byTitle.set(key, [...(byTitle.get(key) ?? []), p.url]);
    }
    byHash.set(p.contentHash, [...(byHash.get(p.contentHash) ?? []), p.url]);
  }

  for (const [title, urls] of byTitle) {
    if (urls.length > 1) {
      siteDefects.push({
        code: 'DUPLICATE_TITLE',
        category: 'metadata',
        severity: 'high',
        url: urls[0]!,
        message: `Duplicate title shared across ${urls.length} URLs`,
        evidence: `"${title}" on ${urls.join(', ')}`,
        recommendation: 'Differentiate each URL title to prevent keyword cannibalization.',
      });
    }
  }

  for (const [hash, urls] of byHash) {
    if (urls.length > 1) {
      siteDefects.push({
        code: 'DUPLICATE_CONTENT',
        category: 'canonical',
        severity: 'high',
        url: urls[0]!,
        message: `Exact duplicate HTML content across ${urls.length} URLs`,
        evidence: `SHA-256 prefix ${hash} on ${urls.join(', ')}`,
        recommendation: 'Consolidate duplicates using 301 redirects or canonical tags.',
      });
    }
  }

  return siteDefects;
}

/**
 * SSRF-protected live HTTP crawler: connect-time DNS validation, re-validated redirects,
 * bounded body size and strict timeout (see safe-http.ts).
 */
export async function crawlLiveUrl(rawUrl: string, timeoutMs = 10_000): Promise<PageAuditResult> {
  const res = await safeFetch(rawUrl, { timeoutMs });
  return auditHtmlDocument({
    url: new URL(rawUrl.trim()).toString(),
    finalUrl: res.finalUrl,
    statusCode: res.status,
    html: res.body,
    responseTimeMs: res.elapsedMs,
    redirectHops: res.redirectHops,
    xRobotsTag: res.headers['x-robots-tag'],
    dataOrigin: 'live_observed',
  });
}
