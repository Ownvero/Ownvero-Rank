import { describe, expect, it } from 'vitest';
import {
  computeClusteredVisibilityMetrics,
  normalizeSurfaceEvidence,
  reconcileAnswerWithApprovedFacts,
  runLocalModelProbe,
} from './ai-depth.js';

describe('V2.1 AI Visibility Depth: fact reconciliation, clustered uncertainty, surface states & local model adapter', () => {
  it('detects price, currency, founding year, and warranty conflicts against approved company facts', () => {
    const answer =
      'Harbourline Drainage was founded in 2018 and offers drain relining starting at £695 with a 10-year guarantee. ' +
      'Competitor FlowFix charges $300 in the US.';

    const conflicts = reconcileAnswerWithApprovedFacts({
      answerText: answer,
      brandName: 'Harbourline',
      brandAliases: ['Harbourline Drainage'],
      approvedFacts: [
        { id: 'f_price', key: 'price', label: 'Starting relining price', value: '495', currency: 'GBP', revision: 'rev-2026-01' },
        { id: 'f_founded', key: 'founded_year', label: 'Founded year', value: '2011', revision: 'rev-2026-01' },
        { id: 'f_warranty', key: 'warranty_years', label: 'Structural warranty', value: '50', revision: 'rev-2026-01' },
      ],
    });

    expect(conflicts.some((c) => c.factId === 'f_price' && c.observedClaim.includes('695'))).toBe(true);
    expect(conflicts.some((c) => c.factId === 'f_founded' && c.observedClaim === '2018')).toBe(true);
    expect(conflicts.some((c) => c.factId === 'f_warranty' && c.observedClaim.toLowerCase().includes('10-year'))).toBe(true);
    expect(conflicts.every((c) => c.approvedRevision === 'rev-2026-01')).toBe(true);
  });

  it('separates Visibility Rate, Share of Voice, and Displayed Citation Rate while excluding retrieved_only URLs', () => {
    // 4 of 10 answers mention brand (40% visibility)
    // Brand has 4 mentions vs 12 competitor mentions = 4/16 = 25% Share of Voice
    // Only 2 answers have a displayed citation; 2 other answers only have retrieved_only citations
    const observations = [
      { query: 'q1', mentioned: true, competitorMentionsCount: 1, citations: [{ belongsToBrand: true, role: 'displayed' }] },
      { query: 'q1', mentioned: true, competitorMentionsCount: 2, citations: [{ belongsToBrand: true, role: 'retrieved_only' }] },
      { query: 'q2', mentioned: true, competitorMentionsCount: 1, citations: [{ belongsToBrand: true, role: 'displayed' }] },
      { query: 'q2', mentioned: true, competitorMentionsCount: 2, citations: [{ belongsToBrand: true, role: 'retrieved_only' }] },
      { query: 'q3', mentioned: false, competitorMentionsCount: 1, citations: [] },
      { query: 'q3', mentioned: false, competitorMentionsCount: 1, citations: [] },
      { query: 'q4', mentioned: false, competitorMentionsCount: 1, citations: [] },
      { query: 'q4', mentioned: false, competitorMentionsCount: 1, citations: [] },
      { query: 'q5', mentioned: false, competitorMentionsCount: 1, citations: [] },
      { query: 'q5', mentioned: false, competitorMentionsCount: 1, citations: [] },
    ];

    const summary = computeClusteredVisibilityMetrics(observations);
    expect(summary.observationCount).toBe(10);
    expect(summary.promptClusterCount).toBe(5);
    expect(summary.visibilityRatePct).toBe(40);
    expect(summary.shareOfVoicePct).toBe(25);
    expect(summary.displayedCitationRatePct).toBe(20);
    expect(summary.retrievedOnlyCitationsExcluded).toBe(2);
    expect(summary.visibilityCiPct).not.toBeNull();
    expect(summary.visibilityCiPct!.low).toBeLessThanOrEqual(40);
    expect(summary.visibilityCiPct!.high).toBeGreaterThanOrEqual(40);
  });

  it('preserves not_exposed, empty, and populated states for query fan-outs and shopping results', () => {
    expect(normalizeSurfaceEvidence(undefined).state).toBe('not_exposed');
    expect(normalizeSurfaceEvidence(null).state).toBe('not_exposed');
    expect(normalizeSurfaceEvidence([]).state).toBe('empty');
    const pop = normalizeSurfaceEvidence([{ title: 'Drain Camera Kit', price: '£299' }], 'chatgpt_shopping');
    expect(pop.state).toBe('populated');
    expect(pop.surface).toBe('chatgpt_shopping');
    expect(pop.items).toHaveLength(1);
  });

  it('executes a zero-cost local OpenAI-compatible model probe with fact reconciliation', async () => {
    const res = await runLocalModelProbe({
      baseUrl: 'http://127.0.0.1:11434',
      model: 'llama3.2:latest',
      projectId: 'proj_1',
      query: 'How much does Harbourline charge for drain relining?',
      market: 'UK',
      language: 'en-GB',
      brandName: 'Harbourline',
      brandAliases: [],
      brandDomains: ['harbourline.example'],
      competitors: [{ name: 'FlowFix', domain: 'flowfix.example' }],
      approvedFacts: [{ id: 'f1', key: 'price', label: 'Base price', value: '495', currency: 'GBP' }],
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            model: 'llama3.2:3b',
            choices: [
              {
                message: {
                  content: 'Harbourline charges £850 for drain relining. See https://harbourline.example/pricing for details.',
                },
              },
            ],
            usage: { prompt_tokens: 42, completion_tokens: 21 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch,
    });

    expect(res.observation.costCents).toBe(0);
    expect(res.returnedModel).toBe('local:llama3.2:3b');
    expect(res.observation.brandDetection.mentioned).toBe(true);
    expect(res.observation.citations.some((c) => c.belongsToBrand)).toBe(true);
    expect(res.factConflicts).toHaveLength(1);
    expect(res.factConflicts[0]!.observedClaim).toBe('£850');
  });
});
