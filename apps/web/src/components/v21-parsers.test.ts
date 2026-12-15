import { describe, expect, it } from 'vitest';
import { parseCompetitorLines, parseCoverageLines, parseDailyCsv, parseExtractionRules } from './v21-parsers.js';

describe('V2.1 panel input parsers', () => {
  it('parses link-intersect competitor lines and drops lines without referring domains', () => {
    expect(parseCompetitorLines('rival.com: a.com, b.com\nhttps://other.com: c.com d.com\nlonely.com:\n\n')).toEqual([
      { competitorDomain: 'rival.com', referringDomains: [{ domain: 'a.com' }, { domain: 'b.com' }] },
      { competitorDomain: 'other.com', referringDomains: [{ domain: 'c.com' }, { domain: 'd.com' }] },
    ]);
  });

  it('parses extraction rules, keeps pipes inside selectors and defaults unknown kinds to css', () => {
    expect(parseExtractionRules('price | css | .price\nsku | regex | SKU: (A|B)\nbad | jq | .x\nnoselector | css |')).toEqual([
      { name: 'price', kind: 'css', selector: '.price' },
      { name: 'sku', kind: 'regex', selector: 'SKU: (A|B)' },
      { name: 'bad', kind: 'css', selector: '.x' },
    ]);
  });

  it('parses competitor coverage lines with topics and questions', () => {
    expect(parseCoverageLines('https://r.com/a | pricing, setup | How much?; Is it safe?\nhttps://r.com/b |')).toEqual([
      { url: 'https://r.com/a', selected: true, topics: ['pricing', 'setup'], questions: ['How much?', 'Is it safe?'] },
    ]);
  });

  it('parses daily CSV without coercing invalid or missing metrics', () => {
    const csv = 'day,dimension,sessions,conversions\n2026-12-01,organic,120,4\n2026-12-02,organic,98,\n12/03/2026,organic,1,1\n2026-12-04,,5,5\n2026-12-05,organic,abc,1';
    expect(parseDailyCsv(csv)).toEqual({
      rows: [
        { day: '2026-12-01', dimensionLabel: 'organic', metrics: { sessions: 120, conversions: 4 } },
        { day: '2026-12-02', dimensionLabel: 'organic', metrics: { sessions: 98, conversions: null } },
      ],
      rejected: 3,
    });
    expect(parseDailyCsv('')).toEqual({ rows: [], rejected: 0 });
  });
});
