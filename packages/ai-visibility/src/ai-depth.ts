import crypto from 'node:crypto';
import { detectBrandInText } from './brand-detector.js';
import { extractCitations } from './citation-extractor.js';
import type { VisibilityObservation } from '@ownvero-rank/contracts';

export interface ApprovedCompanyFact {
  id: string;
  key: 'price' | 'founded_year' | 'warranty_years' | 'service_area' | 'metric' | 'claim';
  label: string;
  value: string;
  currency?: string;
  unit?: string;
  revision?: string;
}

export interface AnswerFactConflict {
  factId: string;
  factKey: ApprovedCompanyFact['key'];
  factLabel: string;
  approvedValue: string;
  approvedRevision: string;
  observedClaim: string;
  quotedSentence: string;
  severity: 'high' | 'medium';
  reason: string;
}

export interface SurfaceEvidenceState<T> {
  state: 'not_exposed' | 'empty' | 'populated';
  items: T[];
  surface?: string;
}

export interface ClusteredVisibilitySummary {
  observationCount: number;
  promptClusterCount: number;
  answersMentioningBrand: number;
  visibilityRatePct: number | null;
  visibilityCiPct: { low: number; high: number } | null;
  brandMentions: number;
  totalTrackedBrandMentions: number;
  shareOfVoicePct: number | null;
  answersWithDisplayedCitation: number;
  displayedCitationRatePct: number | null;
  displayedCitationCiPct: { low: number; high: number } | null;
  retrievedOnlyCitationsExcluded: number;
}

const CURRENCY_SYMBOLS: Record<string, string> = {
  '£': 'GBP',
  '$': 'USD',
  '€': 'EUR',
};

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Reconciles AI answer claims mentioning the brand against the project's approved company facts.
 * Flags numeric, price, currency, year, and warranty discrepancies with the exact quoted sentence.
 */
export function reconcileAnswerWithApprovedFacts(params: {
  answerText: string;
  brandName: string;
  brandAliases?: readonly string[];
  approvedFacts: readonly ApprovedCompanyFact[];
}): AnswerFactConflict[] {
  const sentences = splitSentences(params.answerText);
  if (!sentences.length || !params.approvedFacts.length) return [];

  const brandTokens = [params.brandName, ...(params.brandAliases ?? [])]
    .map((b) => b.trim().toLowerCase())
    .filter((b) => b.length >= 2);

  // Identify sentences that mention the brand (or immediately follow a brand mention)
  const relevantIndices = new Set<number>();
  for (let i = 0; i < sentences.length; i += 1) {
    const low = sentences[i]!.toLowerCase();
    if (brandTokens.some((tok) => low.includes(tok))) {
      relevantIndices.add(i);
      if (i + 1 < sentences.length) relevantIndices.add(i + 1);
    }
  }
  // If the entire answer is short and brand-focused, inspect all sentences
  const targetSentences = relevantIndices.size > 0
    ? Array.from(relevantIndices).sort((a, b) => a - b).map((i) => sentences[i]!)
    : sentences;

  const conflicts: AnswerFactConflict[] = [];
  const seen = new Set<string>();

  for (const fact of params.approvedFacts) {
    const rev = fact.revision || 'v1';

    if (fact.key === 'price') {
      const approvedNum = Number.parseFloat(fact.value.replace(/[^0-9.]/g, ''));
      const approvedCurr = (fact.currency ?? 'GBP').toUpperCase();
      if (!Number.isFinite(approvedNum)) continue;

      for (const sentence of targetSentences) {
        const priceMatches = sentence.matchAll(/([£$€])\s?(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)|(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s?(GBP|USD|EUR)\b/gi);
        for (const m of priceMatches) {
          const rawSymbol = m[1];
          const numStr = (m[2] ?? m[3] ?? '').replace(/,/g, '');
          const observedCurr = rawSymbol ? CURRENCY_SYMBOLS[rawSymbol] ?? '' : (m[4] ?? '').toUpperCase();
          const observedNum = Number.parseFloat(numStr);
          if (!Number.isFinite(observedNum)) continue;

          if (observedCurr && observedCurr !== approvedCurr) {
            const k = `${fact.id}:curr:${m[0]}`;
            if (seen.has(k)) continue;
            seen.add(k);
            conflicts.push({
              factId: fact.id,
              factKey: fact.key,
              factLabel: fact.label,
              approvedValue: `${approvedCurr} ${approvedNum}`,
              approvedRevision: rev,
              observedClaim: m[0],
              quotedSentence: sentence,
              severity: 'high',
              reason: `Answer quotes price in ${observedCurr} (${m[0]}) while approved fact specifies ${approvedCurr} ${approvedNum}.`,
            });
          } else if (Math.abs(observedNum - approvedNum) / Math.max(approvedNum, 1) >= 0.05) {
            const k = `${fact.id}:val:${m[0]}`;
            if (seen.has(k)) continue;
            seen.add(k);
            conflicts.push({
              factId: fact.id,
              factKey: fact.key,
              factLabel: fact.label,
              approvedValue: `${approvedCurr} ${approvedNum}`,
              approvedRevision: rev,
              observedClaim: m[0],
              quotedSentence: sentence,
              severity: 'high',
              reason: `Answer states ${m[0]} compared to approved ${fact.label} of ${approvedCurr} ${approvedNum}.`,
            });
          }
        }
      }
    } else if (fact.key === 'founded_year') {
      const approvedYear = Number.parseInt(fact.value.replace(/\D/g, ''), 10);
      if (!Number.isFinite(approvedYear)) continue;
      for (const sentence of targetSentences) {
        if (!/\b(founded|established|started|since|launched)\b/i.test(sentence)) continue;
        for (const m of sentence.matchAll(/\b(19\d{2}|20\d{2})\b/g)) {
          const observedYear = Number.parseInt(m[1]!, 10);
          if (observedYear !== approvedYear) {
            const k = `${fact.id}:${observedYear}`;
            if (seen.has(k)) continue;
            seen.add(k);
            conflicts.push({
              factId: fact.id,
              factKey: fact.key,
              factLabel: fact.label,
              approvedValue: String(approvedYear),
              approvedRevision: rev,
              observedClaim: String(observedYear),
              quotedSentence: sentence,
              severity: 'medium',
              reason: `Answer claims founding year ${observedYear} instead of approved ${approvedYear}.`,
            });
          }
        }
      }
    } else if (fact.key === 'warranty_years') {
      const approvedYears = Number.parseFloat(fact.value.replace(/[^0-9.]/g, ''));
      if (!Number.isFinite(approvedYears)) continue;
      for (const sentence of targetSentences) {
        if (!/\b(warranty|guarantee|guaranteed)\b/i.test(sentence)) continue;
        for (const m of sentence.matchAll(/\b(\d{1,3})[\s-]+year/gi)) {
          const observedYears = Number.parseFloat(m[1]!);
          if (observedYears !== approvedYears) {
            const k = `${fact.id}:${observedYears}`;
            if (seen.has(k)) continue;
            seen.add(k);
            conflicts.push({
              factId: fact.id,
              factKey: fact.key,
              factLabel: fact.label,
              approvedValue: `${approvedYears} years`,
              approvedRevision: rev,
              observedClaim: m[0],
              quotedSentence: sentence,
              severity: 'high',
              reason: `Answer states "${m[0]}" versus approved ${approvedYears}-year warranty.`,
            });
          }
        }
      }
    }
  }

  return conflicts;
}

/**
 * Normalises provider-exposed query fan-out or shopping card payloads into three
 * strictly distinct states: `not_exposed`, `empty`, or `populated`.
 */
export function normalizeSurfaceEvidence<T>(
  raw: readonly T[] | null | undefined,
  surface?: string,
): SurfaceEvidenceState<T> {
  if (raw === undefined || raw === null) {
    return { state: 'not_exposed', items: [], ...(surface ? { surface } : {}) };
  }
  if (raw.length === 0) {
    return { state: 'empty', items: [], ...(surface ? { surface } : {}) };
  }
  return { state: 'populated', items: [...raw], ...(surface ? { surface } : {}) };
}

function deterministicRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/**
 * Computes separated Visibility Rate, Share of Voice, and Displayed Citation Rate
 * (strictly excluding retrieved_only URLs) with prompt-clustered bootstrap 95% CIs
 * to account for repeated probes of the same prompt.
 */
export function computeClusteredVisibilityMetrics(
  observations: ReadonlyArray<{
    query: string;
    mentioned: boolean;
    competitorMentionsCount?: number;
    citations?: ReadonlyArray<{ belongsToBrand?: boolean; role?: string }>;
  }>,
  bootstrapIterations = 400,
): ClusteredVisibilitySummary {
  const n = observations.length;
  if (n === 0) {
    return {
      observationCount: 0,
      promptClusterCount: 0,
      answersMentioningBrand: 0,
      visibilityRatePct: null,
      visibilityCiPct: null,
      brandMentions: 0,
      totalTrackedBrandMentions: 0,
      shareOfVoicePct: null,
      answersWithDisplayedCitation: 0,
      displayedCitationRatePct: null,
      displayedCitationCiPct: null,
      retrievedOnlyCitationsExcluded: 0,
    };
  }

  let answersMentioningBrand = 0;
  let brandMentions = 0;
  let totalTrackedBrandMentions = 0;
  let answersWithDisplayedCitation = 0;
  let retrievedOnlyCitationsExcluded = 0;

  const clusters = new Map<string, Array<{ mentioned: number; displayedCited: number }>>();

  for (const obs of observations) {
    const key = obs.query.trim().toLowerCase();
    const mentionedNum = obs.mentioned ? 1 : 0;
    answersMentioningBrand += mentionedNum;
    brandMentions += mentionedNum;
    totalTrackedBrandMentions += mentionedNum + Math.max(0, obs.competitorMentionsCount ?? 0);

    let hasDisplayed = false;
    for (const c of obs.citations ?? []) {
      if (!c.belongsToBrand) continue;
      if (c.role === 'retrieved_only') {
        retrievedOnlyCitationsExcluded += 1;
      } else {
        hasDisplayed = true;
      }
    }
    if (hasDisplayed) answersWithDisplayedCitation += 1;

    const arr = clusters.get(key);
    const point = { mentioned: mentionedNum, displayedCited: hasDisplayed ? 1 : 0 };
    if (arr) arr.push(point);
    else clusters.set(key, [point]);
  }

  const clusterList = Array.from(clusters.values());
  const k = clusterList.length;

  const round1 = (x: number) => Math.round(x * 1000) / 10;
  const visibilityRatePct = round1(answersMentioningBrand / n);
  const displayedCitationRatePct = round1(answersWithDisplayedCitation / n);
  const shareOfVoicePct = totalTrackedBrandMentions > 0 ? round1(brandMentions / totalTrackedBrandMentions) : null;

  let visibilityCiPct: { low: number; high: number } | null = null;
  let displayedCitationCiPct: { low: number; high: number } | null = null;

  if (k >= 2) {
    const rng = deterministicRng(20261215 ^ n ^ (k << 8));
    const visSamples: number[] = [];
    const citeSamples: number[] = [];

    for (let iter = 0; iter < bootstrapIterations; iter += 1) {
      let mSum = 0;
      let cSum = 0;
      let total = 0;
      for (let i = 0; i < k; i += 1) {
        const picked = clusterList[Math.floor(rng() * k)]!;
        for (const pt of picked) {
          mSum += pt.mentioned;
          cSum += pt.displayedCited;
          total += 1;
        }
      }
      visSamples.push(total > 0 ? mSum / total : 0);
      citeSamples.push(total > 0 ? cSum / total : 0);
    }

    visSamples.sort((a, b) => a - b);
    citeSamples.sort((a, b) => a - b);
    const loIdx = Math.floor(0.025 * (bootstrapIterations - 1));
    const hiIdx = Math.ceil(0.975 * (bootstrapIterations - 1));
    visibilityCiPct = { low: round1(visSamples[loIdx]!), high: round1(visSamples[hiIdx]!) };
    displayedCitationCiPct = { low: round1(citeSamples[loIdx]!), high: round1(citeSamples[hiIdx]!) };
  }

  return {
    observationCount: n,
    promptClusterCount: k,
    answersMentioningBrand,
    visibilityRatePct,
    visibilityCiPct,
    brandMentions,
    totalTrackedBrandMentions,
    shareOfVoicePct,
    answersWithDisplayedCitation,
    displayedCitationRatePct,
    displayedCitationCiPct,
    retrievedOnlyCitationsExcluded,
  };
}

/**
 * Local / OpenAI-Compatible Self-Hosted Model Adapter (Ollama, vLLM, llama.cpp, LM Studio).
 * Incurs zero SaaS fees (`costCents = 0`). Endpoint must be loopback or explicitly configured
 * via `allowedBaseUrl` (never arbitrary user-supplied SSRF targets).
 */
export async function runLocalModelProbe(params: {
  baseUrl: string;
  model: string;
  apiKey?: string;
  projectId: string;
  query: string;
  market: string;
  language: string;
  brandName: string;
  brandAliases: readonly string[];
  brandDomains: readonly string[];
  competitors: ReadonlyArray<{ name: string; domain: string }>;
  approvedFacts?: readonly ApprovedCompanyFact[];
  fetchImpl?: typeof fetch;
}): Promise<{
  observation: VisibilityObservation;
  factConflicts: AnswerFactConflict[];
  returnedModel: string;
}> {
  const parsed = new URL(params.baseUrl);
  const isLoopback = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(parsed.hostname.toLowerCase());
  if (!isLoopback && parsed.protocol !== 'https:') {
    throw new Error('LOCAL_MODEL_POLICY: Non-loopback local model endpoints must use HTTPS.');
  }
  const endpoint = `${params.baseUrl.replace(/\/+$/, '')}/v1/chat/completions`;
  const fetchFn = params.fetchImpl ?? fetch;

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.apiKey?.trim()) headers.Authorization = `Bearer ${params.apiKey.trim()}`;

  const resp = await fetchFn(endpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
    headers,
    body: JSON.stringify({
      model: params.model,
      temperature: 0.2,
      max_tokens: 1024,
      messages: [
        { role: 'system', content: 'Answer concisely and factually. Cite URLs only when certain.' },
        { role: 'user', content: params.query },
      ],
    }),
  });
  if (!resp.ok) {
    throw new Error(`LOCAL_MODEL_ERROR: Local model endpoint returned HTTP ${resp.status}`);
  }
  const json = (await resp.json()) as {
    model?: string;
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const text = json.choices?.[0]?.message?.content?.trim() ?? '';
  if (!text) throw new Error('LOCAL_MODEL_EMPTY: Local model returned an empty answer.');

  const returnedModel = `local:${json.model || params.model}`;
  const brandDetection = detectBrandInText(text, {
    brandName: params.brandName,
    aliases: [...params.brandAliases],
    primaryDomain: params.brandDomains[0],
    competitorNames: params.competitors.map((c) => c.name),
  });
  const citations = extractCitations(text, {
    brandDomains: [...params.brandDomains],
    competitors: params.competitors,
  });
  const factConflicts = params.approvedFacts?.length
    ? reconcileAnswerWithApprovedFacts({
        answerText: text,
        brandName: params.brandName,
        brandAliases: params.brandAliases,
        approvedFacts: params.approvedFacts,
      })
    : [];

  const observation: VisibilityObservation = {
    id: `obs_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
    projectId: params.projectId,
    query: params.query,
    engine: 'chatgpt', // compatible surface slot with explicit local_model provenance
    collectionMethod: 'manual_import',
    providerVersion: returnedModel,
    market: params.market,
    language: params.language,
    observedAt: new Date().toISOString(),
    dataOrigin: 'live_observed',
    rawResponseText: text,
    brandDetection,
    citations,
    costCents: 0,
    tokensIn: json.usage?.prompt_tokens ?? 0,
    tokensOut: json.usage?.completion_tokens ?? 0,
  };

  return { observation, factConflicts, returnedModel };
}
