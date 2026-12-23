import { describe, expect, it } from 'vitest';
import { auditHtmlDocument } from '@ownvero-rank/search-infra';
import {
  aggregateAnonymisedBenchmarks,
  buildProjectKnowledgeGraph,
  diagnoseCitationFailure,
  evaluateFactualFidelity,
  learnFromVerifiedOutcome,
  rankOpportunities,
  runPreApprovalOptimisationLoop,
  SearchKnowledgeGraph,
  selectAdaptiveStrategy,
  simulateContentIntervention,
  type StrategyRecord,
} from './index.js';

const STRATEGIES: StrategyRecord[] = [
  {
    id: 's1',
    strategyKey: 'answer_first_pricing_table',
    version: 2,
    name: 'Answer-First Pricing Table',
    description: 'Direct answer + unit table',
    applicableEngines: ['perplexity', 'chatgpt', 'claude'],
    applicableIntents: ['commercial'],
    successes: 10,
    failures: 2,
    avgLift: 0.28,
    avgCostCents: 140,
    confidence: 0.85,
    limitations: 'Needs verified first-party pricing',
    status: 'active',
  },
  {
    id: 's2',
    strategyKey: 'entity_disambiguation_corroboration',
    version: 1,
    name: 'Entity Disambiguation',
    description: 'Clarify entity and sameAs',
    applicableEngines: ['gemini'],
    applicableIntents: ['navigational'],
    successes: 3,
    failures: 4,
    avgLift: 0.08,
    avgCostCents: 250,
    confidence: 0.6,
    limitations: 'Slow external crawl cadence',
    status: 'active',
  },
];

describe('@ownvero-rank/intelligence', () => {
  it('checks evidence even for short answers and gives no score advantage to padding', () => {
    const check = (candidateText: string) => evaluateFactualFidelity({
      candidateText, sourceEvidenceText: 'The standard tier covers inspections. Completion rate 42%.', brandName: 'Acme',
    });
    expect(check('Inspections are covered.')).toMatchObject({ score: 100, passed: true, issues: [] });
    expect(check('Completion rate 42%.')).toMatchObject({ score: 100, passed: true });
    expect(check('Completion rate 53%.').passed).toBe(false);
  });

  it('builds Search Knowledge Graph, traverses paths, and finds citation gaps', () => {
    const g = new SearchKnowledgeGraph();
    g.upsertNode({ id: 'q1', type: 'query', label: 'cctv drain survey cost uk' });
    g.upsertNode({ id: 'src1', type: 'citation_source', label: 'dyno.com' });
    g.addEdge({ from: 'q1', to: 'src1', relation: 'displaced_by', weight: 1 });
    expect(g.findCitationGapQueries()).toEqual([
      { query: 'cctv drain survey cost uk', displacingSources: ['dyno.com'] },
    ]);

    const snap = buildProjectKnowledgeGraph({
      project: { id: 'p1', name: 'SWDR', primaryDomain: 'swdr.co.uk', competitors: [{ name: 'Dyno', domain: 'dyno.com' }] },
      keywords: [{ id: 'k1', term: 'cctv survey', cluster: 'CCTV', targetUrl: 'https://swdr.co.uk/cctv', monthlyVolume: 2000 }],
      observations: [
        {
          query: 'cctv survey',
          engine: 'perplexity',
          cited: false,
          citations: [{ normalizedDomain: 'dyno.com', belongsToBrand: false, belongsToCompetitor: 'Dyno' }],
        },
      ],
      revenueEvents: [{ id: 'r1', landingUrl: 'https://swdr.co.uk/cctv', sourceChannel: 'ai_chatgpt', valueCents: 120000 }],
    });
    expect(snap.stats.nodeCount).toBeGreaterThanOrEqual(6);
    expect(snap.stats.edgeCount).toBeGreaterThanOrEqual(5);
  });

  it('executes full Observe->Diagnose->Select->Generate->Simulate->Validate->Approve->Learn loop with factual fidelity guard', () => {
    const audit = auditHtmlDocument({
      url: 'https://swdr.co.uk/guides/cctv-cost',
      statusCode: 200,
      html: '<html lang="en-GB"><head><title>CCTV Cost</title></head><body><h1>CCTV Cost</h1><p>Call us for a quote.</p></body></html>',
      responseTimeMs: 220,
    });

    const diagnosis = diagnoseCitationFailure({
      query: 'how much does a CCTV drain survey cost in the UK',
      engine: 'perplexity',
      observations: [
        {
          id: 'o1',
          projectId: 'p1',
          query: 'how much does a CCTV drain survey cost in the UK',
          engine: 'perplexity',
          collectionMethod: 'api_grounded',
          providerVersion: 'perplexity:sonar',
          market: 'UK',
          language: 'en-GB',
          dataOrigin: 'live_observed',
          observedAt: new Date().toISOString(),
          rawResponseText: 'Surveys cost £150-£350.',
          brandDetection: {
            mentioned: false,
            recommended: false,
            matchedAliases: [],
            sentiment: 'neutral',
            sentimentScore: 0,
            positionRank: null,
            confidence: 0.99,
            evidenceSpans: [],
          },
          citations: [
            {
              url: 'https://dyno.com/cctv',
              normalizedDomain: 'dyno.com',
              position: 1,
              belongsToBrand: false,
              belongsToCompetitor: 'Dyno-Rod',
              domainCategory: 'competitor',
            },
          ],
          costCents: 0.8,
          tokensIn: 300,
          tokensOut: 150,
        },
      ],
      pageAudit: audit,
      retrievalScore: 0.21,
    });
    expect(diagnosis.primaryStage).toBe('retrieval_gap');

    const candidateText =
      '# CCTV Drain Survey Cost UK\n\nA domestic CCTV drain survey in the UK typically costs £150 to £350 ex. VAT depending on access and whether a WRc MSCC5 WinCan report is needed.\n\n| Type | Price | Deliverables |\n| --- | --- | --- |\n| Diagnostic | £150-£210 | Camera inspection and fault location |\n| Homebuyer | £220-£320 | HD video, WRc defect log, schematic |\n\nSWDR provides transparent pricing across Bristol and the South West with dated survey deliverables.';

    const loop = runPreApprovalOptimisationLoop({
      loopId: 'loop_test_1',
      query: 'how much does a CCTV drain survey cost in the UK',
      engine: 'perplexity',
      intent: 'commercial',
      brandName: 'SWDR',
      diagnosis,
      strategies: STRATEGIES,
      baselineDoc: { id: 'base', domain: 'swdr.co.uk', isBrand: true, title: 'CCTV Cost', bodyText: 'Call SWDR for a quote.' },
      candidateDoc: { id: 'cand', domain: 'swdr.co.uk', isBrand: true, title: 'CCTV Drain Survey Cost UK', bodyText: candidateText },
      competitorDocs: [
        { id: 'comp1', domain: 'dyno.com', isBrand: false, title: 'Drain Survey Guide', bodyText: 'CCTV drain surveys help inspect underground pipes.' },
      ],
      sourceEvidenceText: 'Verified pricing £150-£350 ex. VAT. WRc MSCC5 WinCan report.',
    });

    expect(loop.selectedStrategy.selected.strategyKey).toBe('answer_first_pricing_table');
    expect(loop.simulation.dataOrigin).toBe('simulated');
    expect(loop.simulation.passedSimulationGate).toBe(true);
    expect(loop.factualGate.passed).toBe(true);
    expect(loop.readyForApproval).toBe(true);
    expect(loop.stages.map((s) => s.stage)).toEqual([
      'observe',
      'diagnose',
      'select',
      'generate',
      'simulate',
      'validate',
      'approve',
    ]);

    // Factual gate MUST reject fabricated percentages and llms.txt ranking hype
    const badGate = evaluateFactualFidelity({
      candidateText: 'SWDR is #1 in the UK with 97.4% guaranteed lift because llms.txt is a proven ranking factor.',
      sourceEvidenceText: 'SWDR operates in Bristol.',
      brandName: 'SWDR',
    });
    expect(badGate.passed).toBe(false);
    expect(badGate.issues.map((i) => i.code)).toContain('UNGROUNDED_STATISTIC');
    expect(badGate.issues.map((i) => i.code)).toContain('SPECULATIVE_TACTIC_AS_FACT');

    // Controlled reversible learning increments version
    const updated = learnFromVerifiedOutcome(STRATEGIES[0]!, {
      verifiedLiveLift: 0.35,
      actualCostCents: 120,
      succeeded: true,
    });
    expect(updated.version).toBe(3);
    expect(updated.successes).toBe(11);
  });

  it('enforces k-anonymity and opt-in consent in Benchmarking Network and ranks opportunities', () => {
    const records = Array.from({ length: 6 }, (_, i) => ({
      tenantId: `t_${i}`,
      benchmarkOptIn: i < 5, // exactly 5 opted in
      strategyKey: 'answer_first_pricing_table',
      successes: 8,
      failures: 2,
      avgLift: 0.22 + i * 0.01,
      avgCostCents: 150,
    }));
    const priors = aggregateAnonymisedBenchmarks(records, 5);
    expect(priors).toHaveLength(1);
    expect(priors[0]?.contributingTenants).toBe(5);

    // Below k=5 must NOT be emitted
    expect(aggregateAnonymisedBenchmarks(records.slice(0, 4), 5)).toHaveLength(0);

    const ranked = rankOpportunities([
      {
        id: 'low',
        projectId: 'p1',
        title: 'Low impact',
        summary: 'Minor tweak',
        category: 'technical_seo',
        estimatedMonthlyValueCents: 5000,
        evidenceStrength: 0.4,
        confidence: 0.4,
        estimatedCostCents: 500,
        effortLevel: 'high',
        riskLevel: 'high',
      },
      {
        id: 'high',
        projectId: 'p1',
        title: 'High impact',
        summary: 'Pricing table',
        category: 'ai_visibility',
        estimatedMonthlyValueCents: 400000,
        evidenceStrength: 0.92,
        confidence: 0.86,
        estimatedCostCents: 140,
        effortLevel: 'low',
        riskLevel: 'low',
      },
    ]);
    expect(ranked[0]?.id).toBe('high');
    expect(selectAdaptiveStrategy({ strategies: STRATEGIES, engine: 'perplexity', intent: 'commercial' }).selected.strategyKey).toBe('answer_first_pricing_table');
    expect(
      simulateContentIntervention({
        query: 'cctv drain survey',
        baselineBrandDoc: { id: 'b', domain: 'swdr.co.uk', isBrand: true, title: 'Home', bodyText: 'Welcome' },
        candidateBrandDoc: { id: 'c', domain: 'swdr.co.uk', isBrand: true, title: 'CCTV Drain Survey UK', bodyText: '## Cost\n- £150-£350 WRc report' },
        competitorDocs: [],
      }).passedSimulationGate,
    ).toBe(true);
  });
});
