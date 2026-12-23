import { describe, expect, it } from 'vitest';
import {
  analyzeServerLogs,
  auditHtmlDocument,
  classifyKeywordIntent,
  clusterKeywordsDeterministically,
  detectSiteLevelDefects,
} from './index.js';

describe('@ownvero-rank/search-infra', () => {
  it('detects seeded technical SEO and content-readiness defects deterministically', () => {
    const brokenHtml = `<!doctype html>
      <html>
        <head>
          <meta name="robots" content="noindex, follow" />
          <link rel="canonical" href="https://other-domain.example/page" />
          <script type="application/ld+json">{ bad json</script>
        </head>
        <body>
          <h1>First H1</h1>
          <h1>Second H1</h1>
          <h3>Skipped heading</h3>
          <img src="/a.jpg" />
          <a href="javascript:void(0)">Broken link</a>
          <p>Short thin copy.</p>
        </body>
      </html>`;

    const res = auditHtmlDocument({
      url: 'https://swdr.co.uk/test',
      statusCode: 200,
      html: brokenHtml,
      responseTimeMs: 1650,
      redirectHops: 2,
    });

    const codes = new Set(res.defects.map((d) => d.code));
    expect(codes.has('TITLE_MISSING')).toBe(true);
    expect(codes.has('META_DESCRIPTION_MISSING')).toBe(true);
    expect(codes.has('META_ROBOTS_NOINDEX')).toBe(true);
    expect(codes.has('CANONICAL_CROSS_DOMAIN')).toBe(true);
    expect(codes.has('H1_MULTIPLE')).toBe(true);
    expect(codes.has('HEADING_HIERARCHY_SKIP')).toBe(true);
    expect(codes.has('HTML_LANG_MISSING')).toBe(true);
    expect(codes.has('VIEWPORT_MISSING')).toBe(true);
    expect(codes.has('IMAGES_MISSING_ALT')).toBe(true);
    expect(codes.has('BROKEN_OR_EMPTY_LINKS')).toBe(true);
    expect(codes.has('THIN_CONTENT')).toBe(true);
    expect(codes.has('JSONLD_INVALID_SYNTAX')).toBe(true);
    expect(codes.has('REDIRECT_CHAIN')).toBe(true);
    expect(codes.has('SLOW_RESPONSE_TTFB')).toBe(true);
    expect(res.readinessScore).toBeLessThan(30);
  });

  it('reports word counts without using page length as a proxy for quality', () => {
    const audit = (text: string) => auditHtmlDocument({ url: 'https://pages.example/', statusCode: 200,
      responseTimeMs: 4, html: `<main><h1>Opening times</h1><p>${text}</p></main>` });
    const short = audit('Open daily.');
    const repeated = audit('Open daily. '.repeat(200));
    expect(short.wordCount).toBe(4);
    expect(short.defects.map(d => d.code)).not.toContain('THIN_CONTENT');
    expect(short.readinessScore).toBe(repeated.readinessScore);
    expect(repeated.defects.map(d => d.code)).not.toContain('EXTRACTABILITY_LOW_STRUCTURE');
  });

  it('detects duplicate titles and duplicate content hashes across site pages', () => {
    const html = `<html lang="en-GB"><head><meta name="viewport" content="width=device-width"><title>Duplicate Title Example For SWDR</title><meta name="description" content="Valid description text for testing site duplication rules cleanly."><link rel="canonical" href="https://swdr.co.uk/a"><script type="application/ld+json">{"@context":"https://schema.org","@type":"Service","name":"Drain Repair"}</script></head><body><h1>Drain Repair</h1><ul><li>Item one</li><li>Item two</li></ul><p>${'Drainage service details '.repeat(80)}</p></body></html>`;
    const p1 = auditHtmlDocument({ url: 'https://swdr.co.uk/a', statusCode: 200, html, responseTimeMs: 120 });
    const p2 = auditHtmlDocument({ url: 'https://swdr.co.uk/b', statusCode: 200, html, responseTimeMs: 140 });
    const siteDefects = detectSiteLevelDefects([p1, p2]);
    expect(siteDefects.map((d) => d.code)).toContain('DUPLICATE_TITLE');
    expect(siteDefects.map((d) => d.code)).toContain('DUPLICATE_CONTENT');
  });

  it('separates AI search crawlers, training bots, and AI human referrals from server logs', () => {
    const logs = [
      '1.2.3.4 - - [26/Nov/2026:10:00:01 +0000] "GET /services/no-dig HTTP/1.1" 200 4120 "-" "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0"',
      '1.2.3.5 - - [26/Nov/2026:10:01:01 +0000] "GET /guides/cctv-cost HTTP/1.1" 403 210 "-" "PerplexityBot/1.0"',
      '1.2.3.6 - - [26/Nov/2026:10:02:01 +0000] "GET /pricing HTTP/1.1" 200 5000 "-" "GPTBot/1.2"',
      '1.2.3.7 - - [26/Nov/2026:10:03:01 +0000] "GET /services/no-dig HTTP/1.1" 200 4120 "https://chatgpt.com/" "Mozilla/5.0 Safari/605.1"',
    ].join('\n');

    const summary = analyzeServerLogs(logs);
    expect(summary.parsedLines).toBe(4);
    expect(summary.byBot['OAI-SearchBot']?.botClass).toBe('ai_search_indexing');
    expect(summary.byBot['GPTBot']?.botClass).toBe('ai_training');
    expect(summary.byBot['PerplexityBot']?.errors).toBe(1);
    expect(summary.aiReferrals['ChatGPT']).toBe(1);
    expect(analyzeServerLogs(logs.replace('chatgpt.com/', 'example.org/?from=chatgpt.com')).aiReferrals).toEqual({});
    expect(analyzeServerLogs(logs.replace('chatgpt.com/', 'chatgpt.com.example.org/')).aiReferrals).toEqual({});
    expect(summary.blockedOrErrorPaths[0]?.path).toBe('/guides/cctv-cost');
  });

  it('classifies keyword intents and clusters deterministically', () => {
    expect(classifyKeywordIntent('SWDR bristol phone', ['SWDR'])).toBe('navigational');
    expect(classifyKeywordIntent('best no dig drain repair company')).toBe('commercial');
    expect(classifyKeywordIntent('how does drain relining work')).toBe('informational');
    const clusters = clusterKeywordsDeterministically([
      { term: 'no dig drain repair', cluster: 'No-Dig', monthlyVolume: 720, difficulty: 34, currentRank: 4, aiOverviewPresent: true },
      { term: 'drain relining cost', cluster: 'No-Dig', monthlyVolume: 500, difficulty: 30, currentRank: 2, aiOverviewPresent: false },
    ]);
    expect(clusters[0]?.totalMonthlyVolume).toBe(1220);
    expect(clusters[0]?.aiOverviewRate).toBe(50);
  });
});
