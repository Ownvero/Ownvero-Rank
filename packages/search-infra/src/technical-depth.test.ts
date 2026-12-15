import { describe, expect, it } from 'vitest';
import {
  computeContentSimhash,
  computeCrawlLinkDepth,
  diffSourceVsRenderedHtml,
  extractHreflangLinks,
  findNearDuplicatePairs,
  hammingDistance64,
  runCustomExtractions,
  validateReciprocalHreflang,
} from './technical-depth.js';

describe('Technical SEO depth: custom extraction, hreflang, SimHash, link depth & rendered diff', () => {
  it('runs CSS, safe XPath, and bounded regex extractions while rejecting ReDoS patterns', () => {
    const html = `<!doctype html><html><head>
      <title>Drain Relining Pricing</title>
      <meta name="sku" content="DRN-900">
    </head><body>
      <div class="price-box" data-currency="GBP">£495</div>
      <div class="price-box" data-currency="GBP">£895</div>
      <p>Call 020-7946-0123 or email quotes@harbourline.example for inspection.</p>
    </body></html>`;

    const results = runCustomExtractions(html, [
      { name: 'prices', kind: 'css', selector: '.price-box', attribute: 'text' },
      { name: 'currencies', kind: 'css', selector: '.price-box', attribute: 'data-currency' },
      { name: 'sku_xpath', kind: 'xpath', selector: "//meta[@name='sku']/@content" },
      { name: 'price_xpath', kind: 'xpath', selector: "//div[contains(@class,'price-box')]/text()" },
      { name: 'phone_regex', kind: 'regex', selector: '(\\d{3}-\\d{4}-\\d{4})', target: 'text' },
      { name: 'evil_redos', kind: 'regex', selector: '(a+)+$', target: 'text' },
    ]);

    expect(results[0]!.values).toEqual(['£495', '£895']);
    expect(results[1]!.values).toEqual(['GBP', 'GBP']);
    expect(results[2]!.values).toEqual(['DRN-900']);
    expect(results[3]!.values).toEqual(['£495', '£895']);
    expect(results[4]!.values).toEqual(['020-7946-0123']);
    expect(results[5]!.error).toContain('nested quantifiers');
    expect(results[5]!.values).toEqual([]);
  });

  it('extracts HTML and HTTP Link hreflang tags and validates reciprocity without false positives on uncrawled URLs', () => {
    const enUrl = 'https://site.example/en/guide';
    const frUrl = 'https://site.example/fr/guide';
    const deUrl = 'https://site.example/de/guide';

    const enHtml = `<html lang="en"><head>
      <link rel="alternate" hreflang="en-GB" href="${enUrl}">
      <link rel="alternate" hreflang="fr-FR" href="${frUrl}">
      <link rel="alternate" hreflang="de_DE" href="${deUrl}">
    </head><body></body></html>`;
    const frHtml = `<html lang="fr"><head>
      <link rel="alternate" hreflang="fr-FR" href="${frUrl}">
    </head><body></body></html>`;

    const enLinks = extractHreflangLinks(enHtml, enUrl, '<https://site.example/es/guide>; rel="alternate"; hreflang="es-ES"');
    const frLinks = extractHreflangLinks(frHtml, frUrl);

    expect(enLinks.map((l) => l.hreflang)).toContain('es-ES');

    // Only EN and FR were crawled; DE and ES are uncrawled external targets
    const report = validateReciprocalHreflang([
      { url: enUrl, canonicalUrl: enUrl, hreflangLinks: enLinks },
      { url: frUrl, canonicalUrl: frUrl, hreflangLinks: frLinks },
    ]);

    expect(report.pagesWithHreflang).toBe(2);
    expect(report.unverifiedExternalTargets).toBe(2);
    expect(report.issues.some((i) => i.code === 'HREFLANG_INVALID_CODE' && i.hreflang === 'de_DE')).toBe(true);
    expect(report.issues.some((i) => i.code === 'HREFLANG_MISSING_RECIPROCAL' && i.targetUrl === frUrl)).toBe(true);
    // Uncrawled DE and ES must NOT produce false HREFLANG_MISSING_RECIPROCAL errors
    expect(report.issues.some((i) => i.code === 'HREFLANG_MISSING_RECIPROCAL' && i.targetUrl === deUrl)).toBe(false);
  });

  it('detects near-duplicate pages via 64-bit SimHash while separating distinct pages and exact duplicates', () => {
    const baseText =
      'No-dig drain relining restores cracked underground pipes without excavating driveways, patios, or landscaped gardens. ' +
      'Our certified engineers inspect the full pipe run with high-definition CCTV cameras, clear root ingress with hydro-jetting, ' +
      'and cure an epoxy resin liner inside the damaged host pipe for a fifty-year structural guarantee across London and Kent.';
    const variantA = `<html><body><main><p>${baseText} Book a same-day survey in Bristol.</p></main></body></html>`;
    const variantB = `<html><body><main><p>${baseText} Book a same-day survey in Bath.</p></main></body></html>`;
    const distinct = `<html><body><main><p>Commercial solar photovoltaic arrays convert rooftop irradiance into three-phase alternating current using string inverters, DC isolators, smart export meters, and battery storage banks sized for warehouse refrigeration loads and electric fleet charging depots.</p></main></body></html>`;

    const simA = computeContentSimhash(variantA);
    const simB = computeContentSimhash(variantB);
    const simC = computeContentSimhash(distinct);

    expect(hammingDistance64(simA.simhash, simB.simhash)).toBeLessThanOrEqual(8);
    expect(hammingDistance64(simA.simhash, simC.simhash)).toBeGreaterThan(10);

    const pairs = findNearDuplicatePairs([
      { url: 'https://site.example/bristol', contentHash: 'hash_a', simhash: simA.simhash, wordCount: simA.wordCount },
      { url: 'https://site.example/bath', contentHash: 'hash_b', simhash: simB.simhash, wordCount: simB.wordCount },
      { url: 'https://site.example/bath-exact', contentHash: 'hash_b', simhash: simB.simhash, wordCount: simB.wordCount },
      { url: 'https://site.example/solar', contentHash: 'hash_c', simhash: simC.simhash, wordCount: simC.wordCount },
    ], 10, 30);

    expect(pairs.some((p) => p.urlA.includes('bristol') && p.urlB.includes('bath'))).toBe(true);
    expect(pairs.some((p) => p.urlA.includes('solar') || p.urlB.includes('solar'))).toBe(false);
    // Exact contentHash duplicates must be excluded from near-duplicate pairs
    expect(pairs.some((p) => p.urlA.includes('bath-exact') && p.urlB.endsWith('/bath'))).toBe(false);
  });

  it('computes BFS crawl click depth, deep URLs, and unreachable orphans', () => {
    const summary = computeCrawlLinkDepth('https://site.example/', [
      { url: 'https://site.example/', internalLinks: ['https://site.example/a'] },
      { url: 'https://site.example/a', internalLinks: ['https://site.example/b'] },
      { url: 'https://site.example/b', internalLinks: ['https://site.example/c'] },
      { url: 'https://site.example/c', internalLinks: ['https://site.example/d'] },
      { url: 'https://site.example/d', internalLinks: [] },
      { url: 'https://site.example/orphan', internalLinks: [] },
    ]);

    expect(summary.depths['https://site.example/']).toBe(0);
    expect(summary.depths['https://site.example/d']).toBe(4);
    expect(summary.depths['https://site.example/orphan']).toBeNull();
    expect(summary.maxDepth).toBe(4);
    expect(summary.deepUrls).toEqual(['https://site.example/d']);
    expect(summary.unreachableUrls).toEqual(['https://site.example/orphan']);
  });

  it('diffs static source HTML against rendered DOM HTML to catch JS-injected canonicals, titles, schema, and links', () => {
    const url = 'https://spa.example/products/pump';
    const sourceHtml = `<html><head><title>Loading...</title></head><body><div id="app"></div></body></html>`;
    const renderedHtml = `<html lang="en"><head>
      <title>Industrial Submersible Pump — Model X</title>
      <meta name="description" content="Heavy-duty submersible pump for commercial drainage.">
      <link rel="canonical" href="${url}">
      <script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Model X"}</script>
    </head><body><main>
      <h1>Industrial Submersible Pump</h1>
      <p>${'Detailed engineering specifications and flow curves for commercial drainage installations. '.repeat(12)}</p>
      <a href="https://spa.example/products/controller">Controller</a>
    </main></body></html>`;

    const diff = diffSourceVsRenderedHtml(url, sourceHtml, renderedHtml);
    expect(diff.jsDependentSignals).toContain('JS_MODIFIED_TITLE');
    expect(diff.jsDependentSignals).toContain('JS_INJECTED_CANONICAL');
    expect(diff.jsDependentSignals).toContain('JS_INJECTED_H1');
    expect(diff.jsDependentSignals).toContain('JS_INJECTED_JSONLD');
    expect(diff.jsDependentSignals).toContain('JS_INJECTED_INTERNAL_LINKS');
    expect(diff.jsDependentSignals).toContain('JS_RENDERED_CONTENT_EXPANSION');
    expect(diff.internalLinksAdded).toEqual(['https://spa.example/products/controller']);
    expect(diff.structuredDataAdded).toEqual(['Product']);
    expect(diff.readinessDelta).toBeGreaterThan(0);
  });
});
