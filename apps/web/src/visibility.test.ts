import { describe, expect, it } from 'vitest';
import { citationLink, compareCitations, filterEvidence, matchesFor, pct, visibilityEvidence, type Answer } from './visibility.js';

const competitors = [{ name: 'City', domain: 'city.example' }, { name: 'Other', domain: 'other.example' }];
function observation(id: string, domains: string[], patch: Partial<Answer> = {}): Answer {
  return {
    id, query: 'Survey options?', engine: 'perplexity', collectionMethod: 'manual_import', providerVersion: 'unknown',
    dataOrigin: 'imported', market: 'UK', language: 'en-GB', rawResponseText: 'Sample', mentioned: false,
    recommended: false, sentiment: 'neutral', sentimentScore: 0, positionRank: null, costCents: 0,
    cited: domains.includes('brand.example'), observedAt: '2026-12-01T12:00:00Z',
    citations: domains.map((d, i) => ({ url: 'https://' + d, normalizedDomain: 'legacy-label.example',
      position: i + 1, belongsToBrand: d === 'brand.example', belongsToCompetitor: null, domainCategory: 'unknown' })),
    ...patch,
  };
}

describe('AI answer investigation', () => {
  it('distinguishes unique links, answer reach, competitor gaps and co-citations', () => {
    const evidence = visibilityEvidence([
      observation('a', ['www.city.example/a', 'www.city.example/a', 'city.example/b', 'other.example']),
      observation('b', ['city.example', 'brand.example']), observation('c', []),
      observation('d', ['mycity.example', 'brand.example']), observation('e', ['regional.city.example']),
    ], competitors);
    expect(evidence.totalLinks).toBe(8);
    expect(evidence.domains.find(d => d.name === 'city.example')?.links).toBe(3);
    expect(evidence.competitors[0]?.links).toBe(4);
    expect(evidence.competitors[0]?.answers.size).toBe(3);
    expect(evidence.competitors[0]?.shared.size).toBe(1);
    expect(evidence.gaps.map(g => g.answer.id)).toEqual(['a', 'e']);
    expect(evidence.owned.links).toBe(2);
    expect(filterEvidence(evidence.rows, { category: 'City', metric: 'gap' }).map(r => r.answer.id)).toEqual(['a', 'e']);
    expect(filterEvidence(evidence.rows, { domain: 'city.example', metric: 'cited' }).map(r => r.answer.id)).toEqual(['b']);
    expect(pct(2, evidence.totalLinks)).toBe('25%');
    expect(pct(0, 0)).toBe('—');
    expect(pct(0, 2)).toBe('0%');
  });

  it('requires exact query, locale and origin and prefers a same-engine comparison', () => {
    const a = observation('a', []);
    const candidates = [
      a, observation('wrong-origin', [], { dataOrigin: 'live_observed' }), observation('wrong-market', [], { market: 'US' }),
      observation('wrong-language', [], { language: 'fr-FR' }), observation('other-query', [], { query: 'Survey Options?' }),
      observation('other-engine', [], { engine: 'gemini' }), observation('same-engine', [], { providerVersion: 'declared:later' }),
    ];
    expect(matchesFor(a, candidates).map(o => o.id)).toEqual(['same-engine', 'other-engine']);
  });

  it('compares exact URL sets, retaining paths and excluding duplicate URLs', () => {
    const a = observation('a', ['city.example/a', 'city.example/a', 'brand.example']);
    const b = observation('b', ['city.example/b', 'brand.example']);
    expect(compareCitations(a, b)).toEqual({
      shared: ['https://brand.example'], firstOnly: ['https://city.example/a'], secondOnly: ['https://city.example/b'],
    });
  });

  it('keeps unsupported schemes, embedded credentials and invalid URLs out of clickable evidence', () => {
    expect(citationLink('javascript:hello')).toBeNull();
    expect(citationLink('https://user@city.example')).toBeNull();
    expect(citationLink('bad link')).toBeNull();
    expect(citationLink('https://city.example/')?.hostname).toBe('city.example');
  });
});
