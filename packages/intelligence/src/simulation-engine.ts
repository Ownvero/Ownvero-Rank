/**
 * Proprietary Ownvero Rank Search Simulation Engine.
 * Tests candidate content interventions against a controlled local Okapi BM25 +
 * passage extractability + verifiable-evidence retrieval sandbox BEFORE spending
 * money on live engine probes or publishing.
 *
 * Explicitly labels all outputs `dataOrigin: 'simulated'` so simulated gains are
 * never conflated with live search outcomes.
 */

export interface SimulationDocument {
  id: string;
  domain: string;
  isBrand: boolean;
  title: string;
  bodyText: string;
}

export interface SimulationCandidateEvaluation {
  docId: string;
  domain: string;
  isBrand: boolean;
  bm25Score: number;
  extractabilityScore: number;
  evidenceDensityScore: number;
  compositeScore: number;
  predictedRank: number;
  predictedCitationShare: number;
}

export interface RetrievalSimulationResult {
  query: string;
  dataOrigin: 'simulated';
  baselineBrandScore: number;
  candidateBrandScore: number;
  predictedRelativeLift: number;
  baselinePredictedRank: number;
  candidatePredictedRank: number;
  passedSimulationGate: boolean;
  rankings: SimulationCandidateEvaluation[];
  caveat: string;
}

const STOPWORDS = new Set([
  'the', 'a', 'an', 'in', 'on', 'of', 'for', 'to', 'and', 'or', 'is', 'are', 'does', 'how', 'much', 'what', 'with',
  'by', 'at', 'from', 'as', 'be', 'this', 'that', 'it', 'your', 'our', 'can', 'will',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9£$%\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

function scoreExtractability(body: string): number {
  let score = 0.25;
  // Answer-first lead in opening 200 words (concise factual framing)
  const opening = body.slice(0, 600);
  if (/£\d+|\$\d+|\d+%|\d+\s*(days|hours|years|mm|months)/i.test(opening)) score += 0.22;
  // Markdown/HTML table or structured bullet lists
  if (/\|.*\|.*\||\n\s*[-*1-9]\.\s+/m.test(body)) score += 0.25;
  // Clear section headings
  if (/^#{1,3}\s+/m.test(body)) score += 0.15;
  // Reasonable depth (neither thin nor bloated fluff)
  const wc = body.split(/\s+/).length;
  if (wc >= 100 && wc <= 2500) score += 0.13;
  return Math.min(1, Math.round(score * 1000) / 1000);
}

function scoreEvidenceDensity(body: string): number {
  let score = 0.2;
  // Specific numeric data / pricing / standard codes (e.g. WRc, BS EN, ISO, UK)
  const numericMatches = body.match(/(£\d[\d,.]*|\$\d[\d,.]*|\b\d+(?:\.\d+)?%|\b(ISO|BS EN|WRc|GDPR|WCAG)\s*[A-Z0-9-]*)/gi) ?? [];
  score += Math.min(0.45, numericMatches.length * 0.09);
  // Source attribution cues
  if (/\b(according to|standard|report|deliverables|compliant|verified|benchmark|source)\b/i.test(body)) {
    score += 0.2;
  }
  // Penalize ungrounded hype/fluff
  if (/\b(100% guaranteed|#1 best ever|miracle|secret trick)\b/i.test(body)) {
    score -= 0.25;
  }
  return Math.max(0, Math.min(1, Math.round(score * 1000) / 1000));
}

function rankCorpus(query: string, corpus: readonly SimulationDocument[]): SimulationCandidateEvaluation[] {
  const queryTerms = tokenize(query);
  const tokenizedDocs = corpus.map((d) => ({
    doc: d,
    tokens: tokenize(`${d.title} ${d.title} ${d.bodyText}`),
  }));
  const avgLen =
    tokenizedDocs.reduce((s, d) => s + d.tokens.length, 0) / Math.max(1, tokenizedDocs.length);
  const N = tokenizedDocs.length;

  const df = new Map<string, number>();
  for (const term of new Set(queryTerms)) {
    let count = 0;
    for (const d of tokenizedDocs) {
      if (d.tokens.includes(term)) count += 1;
    }
    df.set(term, count);
  }

  const k1 = 1.5;
  const b = 0.75;

  const scored = tokenizedDocs.map(({ doc, tokens }) => {
    const tfMap = new Map<string, number>();
    for (const t of tokens) tfMap.set(t, (tfMap.get(t) ?? 0) + 1);

    let bm25Raw = 0;
    for (const term of queryTerms) {
      const f = tfMap.get(term) ?? 0;
      if (f === 0) continue;
      const n = df.get(term) ?? 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      bm25Raw += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * tokens.length) / Math.max(1, avgLen))));
    }

    const bm25Score = Math.min(1, Math.round((bm25Raw / Math.max(1, queryTerms.length * 1.4)) * 1000) / 1000);
    const extractabilityScore = scoreExtractability(doc.bodyText);
    const evidenceDensityScore = scoreEvidenceDensity(doc.bodyText);
    const compositeScore =
      Math.round((bm25Score * 0.5 + extractabilityScore * 0.28 + evidenceDensityScore * 0.22) * 1000) / 1000;

    return {
      docId: doc.id,
      domain: doc.domain,
      isBrand: doc.isBrand,
      bm25Score,
      extractabilityScore,
      evidenceDensityScore,
      compositeScore,
      predictedRank: 1,
      predictedCitationShare: 0,
    };
  });

  scored.sort((a, b) => b.compositeScore - a.compositeScore);
  const sumTop = scored.slice(0, 3).reduce((s, x) => s + Math.max(0.01, x.compositeScore), 0);

  return scored.map((item, idx) => ({
    ...item,
    predictedRank: idx + 1,
    predictedCitationShare:
      idx < 3 ? Math.round((Math.max(0.01, item.compositeScore) / sumTop) * 1000) / 1000 : 0,
  }));
}

export function simulateContentIntervention(params: {
  query: string;
  baselineBrandDoc: SimulationDocument;
  candidateBrandDoc: SimulationDocument;
  competitorDocs: readonly SimulationDocument[];
}): RetrievalSimulationResult {
  const baselineRankings = rankCorpus(params.query, [params.baselineBrandDoc, ...params.competitorDocs]);
  const candidateRankings = rankCorpus(params.query, [params.candidateBrandDoc, ...params.competitorDocs]);

  const baseBrand = baselineRankings.find((r) => r.isBrand)!;
  const candBrand = candidateRankings.find((r) => r.isBrand)!;

  const lift =
    baseBrand.compositeScore > 0
      ? Math.round(((candBrand.compositeScore - baseBrand.compositeScore) / baseBrand.compositeScore) * 1000) / 1000
      : Math.round(candBrand.compositeScore * 1000) / 1000;

  return {
    query: params.query,
    dataOrigin: 'simulated',
    baselineBrandScore: baseBrand.compositeScore,
    candidateBrandScore: candBrand.compositeScore,
    predictedRelativeLift: lift,
    baselinePredictedRank: baseBrand.predictedRank,
    candidatePredictedRank: candBrand.predictedRank,
    passedSimulationGate: candBrand.compositeScore > baseBrand.compositeScore && lift >= 0.05,
    rankings: candidateRankings,
    caveat:
      'Controlled local BM25 + extractability simulation (dataOrigin=simulated). Verify with live holdout observations after approved deployment.',
  };
}
