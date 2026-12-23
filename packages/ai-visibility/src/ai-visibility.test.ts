import { describe, expect, it } from 'vitest';
import {
  compareProportions,
  detectBrandInText,
  executeVisibilityProbe,
  extractCitations,
  summarizeVisibilityObservations,
  wilsonConfidenceInterval,
} from './index.js';

describe('@ownvero-rank/ai-visibility', () => {
  it('detects brand mentions, recommendations, sentiment, and avoids acronym/exclusion false positives', () => {
    const pos = detectBrandInText(
      'Metro Rod is widely known, and SWDR (South West Drain Repair) is a top choice for no-dig CIPP relining in Bristol.',
      {
        brandName: 'SWDR',
        aliases: ['South West Drain Repair'],
        competitorNames: ['Metro Rod', 'Dyno-Rod'],
      },
    );
    expect(pos.mentioned).toBe(true);
    expect(pos.recommended).toBe(true);
    expect(pos.sentiment).toBe('positive');
    expect(pos.positionRank).toBe(2);

    const neg = detectBrandInText('I would not recommend SWDR because of unresolved complaints.', {
      brandName: 'SWDR',
    });
    expect(neg.mentioned).toBe(true);
    expect(neg.recommended).toBe(false);
    expect(neg.sentiment).toBe('negative');

    const excluded = detectBrandInText('The signal-to-noise ratio on swdrx pipes was measured.', {
      brandName: 'SWDR',
      aliases: ['Ownvero Rank'],
      disambiguationExclusions: ['signal-to-noise'],
    });
    expect(excluded.mentioned).toBe(false);
  });

  it('extracts and normalizes markdown, footnote, bare, and structured citations cleanly', () => {
    const text = `See [SWDR Guide](https://www.swdr.co.uk/guides/cctv?utm_source=chatgpt) and https://www.dyno.com/surveys.
[1]: https://www.checkatrade.com/blog/cost-guides/cctv/`;

    const cites = extractCitations(text, {
      brandDomains: ['swdr.co.uk'],
      competitors: [{ name: 'Dyno-Rod', domain: 'dyno.com' }],
      structuredCitations: [{ url: 'https://swdr.co.uk/guides/cctv' }],
    });

    expect(cites).toHaveLength(3);
    expect(cites[0]?.belongsToBrand).toBe(true);
    expect(cites[0]?.url).toBe('https://swdr.co.uk/guides/cctv');
    expect(cites.find((c) => c.normalizedDomain === 'dyno.com')?.belongsToCompetitor).toBe('Dyno-Rod');
    expect(cites.find((c) => c.normalizedDomain === 'checkatrade.com')?.domainCategory).toBe('directory_review');
  });

  it('computes honest Wilson CIs and refuses statistical significance on tiny samples', () => {
    const ci = wilsonConfidenceInterval(3, 5);
    expect(ci.sufficientSample).toBe(false);
    expect(ci.low).toBeLessThan(ci.rate);
    expect(ci.high).toBeGreaterThan(ci.rate);

    const smallTest = compareProportions({
      baselineSuccesses: 2,
      baselineTrials: 5,
      treatmentSuccesses: 4,
      treatmentTrials: 5,
    });
    expect(smallTest.status).toBe('insufficient_sample');
    expect(smallTest.statisticallySignificant).toBe(false);

    const bigTest = compareProportions({
      baselineSuccesses: 10,
      baselineTrials: 50,
      treatmentSuccesses: 28,
      treatmentTrials: 50,
    });
    expect(bigTest.statisticallySignificant).toBe(true);
    expect(bigTest.status).toBe('significant_gain');
  });

  it('refuses silent simulation, labels imports honestly, and simulates only on explicit request', async () => {
    const base = {
      projectId: 'proj_demo_drainage',
      query: 'best drain repair bristol',
      market: 'UK',
      language: 'en-GB',
      brandName: 'Harbourline',
      brandAliases: [],
      brandDomains: ['harbourline.example'],
      competitors: [],
    };
    await expect(executeVisibilityProbe({ ...base, engine: 'chatgpt' })).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    await expect(executeVisibilityProbe({ ...base, engine: 'grok', apiKeys: {} })).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    const imported = await executeVisibilityProbe({ ...base, engine: 'perplexity', replayResponse: { text: 'Harbourline (https://harbourline.example) is recommended.' } });
    expect([imported.dataOrigin, imported.collectionMethod, imported.costCents]).toEqual(['imported', 'manual_import', 0]);
  });

  it('runs an explicitly requested, labelled simulation with summary', async () => {
    const obs = await executeVisibilityProbe({
      allowSimulation: true,
      projectId: 'proj_demo_drainage',
      query: 'best drain repair bristol',
      engine: 'chatgpt',
      market: 'UK',
      language: 'en-GB',
      brandName: 'SWDR',
      brandAliases: ['South West Drain Repair'],
      brandDomains: ['swdr.co.uk'],
      competitors: [{ name: 'Metro Rod', domain: 'metrorod.co.uk' }],
    });
    expect(obs.dataOrigin).toBe('simulated');
    expect(obs.costCents).toBe(0);
    expect(obs.citations.some((c) => c.belongsToBrand)).toBe(true);

    const summary = summarizeVisibilityObservations([
      {
        engine: obs.engine,
        mentioned: obs.brandDetection.mentioned,
        cited: obs.citations.some((c) => c.belongsToBrand),
        recommended: obs.brandDetection.recommended,
        sentimentScore: obs.brandDetection.sentimentScore,
        costCents: obs.costCents,
        citations: obs.citations,
      },
    ]);
    expect(summary.totalObservations).toBe(1);
    expect(summary.byEngine[0]?.engine).toBe('chatgpt');
  });
});
