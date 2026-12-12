import crypto from 'node:crypto';
import {
  estimateOperationCostCents,
  sanitizeUntrustedContent,
  type DataOrigin,
  type EngineId,
  type VisibilityObservation,
} from '@signal/contracts';
import { detectBrandInText } from './brand-detector.js';
import { extractCitations } from './citation-extractor.js';

export interface ProviderProbeRequest {
  projectId: string;
  query: string;
  engine: EngineId;
  market: string;
  language: string;
  brandName: string;
  brandAliases: readonly string[];
  brandDomains: readonly string[];
  competitors: ReadonlyArray<{ name: string; domain: string }>;
  apiKeys?: Partial<Record<'openai' | 'anthropic' | 'google' | 'perplexity' | 'xai' | 'dataforseo', string>>;
  /** Explicit opt-in for a labelled simulation. Never used as a silent fallback. */
  allowSimulation?: boolean;
  /** Optional fetch implementation for contract-fixture testing without live network calls. */
  fetchImpl?: typeof fetch;
  /** User-supplied answer text (e.g. pasted from a consumer app). Stored as `imported`, never `live_observed`. */
  replayResponse?: {
    text: string;
    structuredCitations?: Array<{ url: string; title?: string }>;
    providerVersion?: string;
    dataOrigin?: DataOrigin;
  };
}

export interface EngineCapability {
  engine: EngineId;
  displayName: string;
  pricingKey: string;
  collectionMethod: VisibilityObservation['collectionMethod'];
  requiredSecretKey: 'openai' | 'anthropic' | 'google' | 'perplexity' | 'xai' | 'dataforseo';
  supportsGroundedCitations: boolean;
}

export const ENGINE_CAPABILITIES: Readonly<Record<EngineId, EngineCapability>> = {
  chatgpt: {
    engine: 'chatgpt',
    displayName: 'ChatGPT (OpenAI Search)',
    pricingKey: 'openai:gpt-4.1-mini',
    collectionMethod: 'api_grounded',
    requiredSecretKey: 'openai',
    supportsGroundedCitations: true,
  },
  gemini: {
    engine: 'gemini',
    displayName: 'Gemini (Google Search Grounding)',
    pricingKey: 'google:gemini-2.5-flash',
    collectionMethod: 'api_grounded',
    requiredSecretKey: 'google',
    supportsGroundedCitations: true,
  },
  claude: {
    engine: 'claude',
    displayName: 'Claude (Web Search Tool)',
    pricingKey: 'anthropic:claude-3-5-haiku',
    collectionMethod: 'api_grounded',
    requiredSecretKey: 'anthropic',
    supportsGroundedCitations: true,
  },
  perplexity: {
    engine: 'perplexity',
    displayName: 'Perplexity Sonar',
    pricingKey: 'perplexity:sonar',
    collectionMethod: 'api_grounded',
    requiredSecretKey: 'perplexity',
    supportsGroundedCitations: true,
  },
  grok: {
    engine: 'grok',
    displayName: 'Grok Search',
    pricingKey: 'xai:grok-3-mini',
    collectionMethod: 'api_grounded',
    requiredSecretKey: 'xai',
    supportsGroundedCitations: true,
  },
  copilot: {
    engine: 'copilot',
    displayName: 'Microsoft Copilot (Bing Grounded)',
    pricingKey: 'dataforseo:serp_live',
    collectionMethod: 'consumer_provider',
    requiredSecretKey: 'dataforseo',
    supportsGroundedCitations: true,
  },
  google_ai_overviews: {
    engine: 'google_ai_overviews',
    displayName: 'Google AI Overviews',
    pricingKey: 'dataforseo:serp_live',
    collectionMethod: 'serp_snapshot',
    requiredSecretKey: 'dataforseo',
    supportsGroundedCitations: true,
  },
  google_ai_mode: {
    engine: 'google_ai_mode',
    displayName: 'Google AI Mode',
    pricingKey: 'dataforseo:serp_live',
    collectionMethod: 'serp_snapshot',
    requiredSecretKey: 'dataforseo',
    supportsGroundedCitations: true,
  },
  google_organic: {
    engine: 'google_organic',
    displayName: 'Google Organic SERP',
    pricingKey: 'dataforseo:serp_live',
    collectionMethod: 'serp_snapshot',
    requiredSecretKey: 'dataforseo',
    supportsGroundedCitations: true,
  },
  bing_organic: {
    engine: 'bing_organic',
    displayName: 'Bing Organic SERP',
    pricingKey: 'dataforseo:serp_live',
    collectionMethod: 'serp_snapshot',
    requiredSecretKey: 'dataforseo',
    supportsGroundedCitations: true,
  },
};

/** All AI & SERP surfaces backed by implemented live provider adapters. */
export const LIVE_ENGINES: ReadonlySet<EngineId> = new Set<EngineId>([
  'perplexity',
  'chatgpt',
  'gemini',
  'claude',
  'grok',
  'google_ai_overviews',
  'google_ai_mode',
  'copilot',
  'google_organic',
  'bing_organic',
]);

export class ProviderUnavailableError extends Error {
  readonly code = 'PROVIDER_UNAVAILABLE';
  constructor(
    message: string,
    public readonly remediation: string,
  ) {
    super(message);
  }
}

/** Reports whether a live probe can run, and if not, exactly why and how to fix it. */
export function probeAvailability(
  engine: EngineId,
  apiKeys: ProviderProbeRequest['apiKeys'],
): { available: true } | { available: false; reason: string; remediation: string } {
  const cap = ENGINE_CAPABILITIES[engine];
  if (!cap) return { available: false, reason: `Unknown engine ${engine}`, remediation: 'Choose a supported engine.' };
  if (!LIVE_ENGINES.has(engine)) {
    return {
      available: false,
      reason: `${cap.displayName} has no live adapter yet`,
      remediation: 'Import answers you collected manually, or monitor a supported engine.',
    };
  }
  if (!apiKeys?.[cap.requiredSecretKey]) {
    return {
      available: false,
      reason: `No ${cap.requiredSecretKey} API key is stored for this workspace`,
      remediation: `Add a ${cap.requiredSecretKey} API key in Settings → Integrations.`,
    };
  }
  return { available: true };
}

function dataForSeoAuth(raw: string): string {
  const t = raw.trim();
  if (t.includes(':')) return `Basic ${Buffer.from(t, 'utf8').toString('base64')}`;
  return t.startsWith('Basic ') ? t : `Basic ${t}`;
}

const DFS_LOCATIONS: Record<string, number> = {
  UK: 2826,
  GB: 2826,
  US: 2840,
  CA: 2124,
  AU: 2036,
  DE: 2276,
  FR: 2250,
};

// A tariff key or requested alias does not identify the model that answered.
// Keep the exact provider value for comparison cohorts, including snapshot dates.
function reportedModel(value: unknown): string {
  if (typeof value !== 'string') return 'unknown';
  const id = value.trim();
  return !id || id.length > 256 || /[\u0000-\u001f\u007f]/.test(id) || /^(unknown|unspecified|n\/a)$/i.test(id)
    ? 'unknown' : id;
}

/**
 * Executes a compliant provider probe (live BYOK API when key is supplied, or
 * explicit replay/simulation when requested). Never silently simulates.
 */
export async function executeVisibilityProbe(
  req: ProviderProbeRequest,
): Promise<VisibilityObservation> {
  const cap = ENGINE_CAPABILITIES[req.engine];
  const fetchFn = req.fetchImpl ?? fetch;
  let rawText = '';
  let structuredCitations: Array<{ url: string; title?: string }> = [];
  let tokensIn = 0;
  let tokensOut = 0;
  let searchCalls = 0;
  let providerVersion = 'unknown';
  let hasAnswer = true;
  let dataOrigin: DataOrigin = 'simulated';
  let collectionMethod: VisibilityObservation['collectionMethod'] = 'simulation';

  if (req.replayResponse) {
    rawText = req.replayResponse.text;
    structuredCitations = req.replayResponse.structuredCitations ?? [];
    const declared = reportedModel(req.replayResponse.providerVersion);
    if (declared !== 'unknown') providerVersion = `declared:${declared}`;
    const origin = req.replayResponse.dataOrigin;
    dataOrigin = origin === 'simulated' || origin === 'demo_seed' ? origin : 'imported';
    collectionMethod = dataOrigin === 'simulated' ? 'simulation' : 'manual_import';
    tokensIn = Math.ceil(req.query.length / 4) + 120;
    tokensOut = Math.ceil(rawText.length / 4);
  } else {
    const availability = probeAvailability(req.engine, req.apiKeys);
    if (!availability.available && !req.allowSimulation) {
      throw new ProviderUnavailableError(availability.reason, availability.remediation);
    }
    const apiKey = req.apiKeys?.[cap.requiredSecretKey];
    if (apiKey && req.engine === 'perplexity') {
      const resp = await fetchFn('https://api.perplexity.ai/chat/completions', {
        method: 'POST',
        signal: AbortSignal.timeout(45_000),
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'sonar',
          messages: [
            { role: 'system', content: `Answer accurately for market ${req.market} (${req.language}) with source URLs.` },
            { role: 'user', content: req.query },
          ],
        }),
      });
      if (!resp.ok) throw new Error(`Perplexity API error: HTTP ${resp.status}`);
      const data = (await resp.json()) as {
        model?: string;
        choices?: Array<{ message?: { content?: string } }>;
        citations?: string[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      providerVersion = reportedModel(data.model);
      rawText = data.choices?.[0]?.message?.content ?? '';
      structuredCitations = (data.citations ?? []).map((u) => ({ url: u }));
      tokensIn = data.usage?.prompt_tokens ?? 0;
      tokensOut = data.usage?.completion_tokens ?? 0;
      searchCalls = 1;
      dataOrigin = 'live_observed';
      collectionMethod = 'api_grounded';
    } else if (apiKey && req.engine === 'chatgpt') {
      const resp = await fetchFn('https://api.openai.com/v1/responses', {
        method: 'POST',
        signal: AbortSignal.timeout(45_000),
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'gpt-4.1-mini',
          tools: [{ type: 'web_search_preview' }],
          input: req.query,
        }),
      });
      if (!resp.ok) throw new Error(`OpenAI API error: HTTP ${resp.status}`);
      const data = (await resp.json()) as {
        model?: string;
        output_text?: string;
        output?: Array<{
          type?: string;
          content?: Array<{
            type?: string;
            text?: string;
            annotations?: Array<{ type?: string; url?: string; title?: string }>;
          }>;
        }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      providerVersion = reportedModel(data.model);
      // The HTTP wire format nests answer text under message output items.
      // web_search_call.action.sources can include pages never cited in the answer.
      const textParts: string[] = [];
      for (const item of data.output ?? []) {
        if (item.type && item.type !== 'message') continue;
        for (const c of item.content ?? []) {
          if (c.type && c.type !== 'output_text') continue;
          if (c.text) textParts.push(c.text);
          for (const ann of c.annotations ?? []) {
            if (ann.type === 'url_citation' && ann.url) structuredCitations.push({ url: ann.url, title: ann.title });
          }
        }
      }
      rawText = textParts.join('\n').trim() || data.output_text || '';
      tokensIn = data.usage?.input_tokens ?? 0;
      tokensOut = data.usage?.output_tokens ?? 0;
      searchCalls = 1;
      dataOrigin = 'live_observed';
      collectionMethod = 'api_grounded';
    } else if (apiKey && req.engine === 'gemini') {
      const resp = await fetchFn(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          signal: AbortSignal.timeout(45_000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: `${req.query} (Market: ${req.market}, language: ${req.language})` }] }],
            tools: [{ google_search: {} }],
          }),
        },
      );
      if (!resp.ok) throw new Error(`Gemini API error: HTTP ${resp.status}`);
      const data = (await resp.json()) as {
        modelVersion?: string;
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string; thought?: boolean }> };
          groundingMetadata?: {
            groundingSupports?: Array<{ groundingChunkIndices?: number[]; segment?: { partIndex?: number } }>;
            groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
          };
        }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      providerVersion = reportedModel(data.modelVersion);
      const cand = data.candidates?.[0];
      const parts = cand?.content?.parts ?? [];
      rawText = parts.filter((p) => !p.thought).map((p) => p.text ?? '').join('\n').trim();
      const metadata = cand?.groundingMetadata;
      // Chunk indices associate a retrieved page with a claim in the answer.
      for (const support of metadata?.groundingSupports ?? []) {
        const part = parts[support.segment?.partIndex ?? 0];
        if (!part?.text || part.thought) continue;
        for (const index of support.groundingChunkIndices ?? []) {
          if (!Number.isInteger(index) || index < 0) continue;
          const web = metadata?.groundingChunks?.[index]?.web;
          if (web?.uri) structuredCitations.push({ url: web.uri, title: web.title });
        }
      }
      tokensIn = data.usageMetadata?.promptTokenCount ?? 0;
      tokensOut = data.usageMetadata?.candidatesTokenCount ?? 0;
      searchCalls = 1;
      dataOrigin = 'live_observed';
      collectionMethod = 'api_grounded';
    } else if (apiKey && req.engine === 'claude') {
      const resp = await fetchFn('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        signal: AbortSignal.timeout(45_000),
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'claude-3-5-haiku-latest',
          max_tokens: 1024,
          tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }],
          messages: [{ role: 'user', content: `${req.query} (Market: ${req.market})` }],
        }),
      });
      if (!resp.ok) throw new Error(`Anthropic API error: HTTP ${resp.status}`);
      const data = (await resp.json()) as {
        model?: string;
        content?: Array<{
          type?: string;
          text?: string;
          citations?: Array<{ url?: string; title?: string }>;
        }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      providerVersion = reportedModel(data.model);
      const textParts: string[] = [];
      for (const block of data.content ?? []) {
        // Ignore web_search_tool_result, thinking and tool-use blocks.
        if (block.type !== 'text') continue;
        if (block.text) textParts.push(block.text);
        for (const c of block.citations ?? []) {
          if (c.url) structuredCitations.push({ url: c.url, title: c.title });
        }
      }
      rawText = textParts.join('\n').trim();
      tokensIn = data.usage?.input_tokens ?? 0;
      tokensOut = data.usage?.output_tokens ?? 0;
      searchCalls = 1;
      dataOrigin = 'live_observed';
      collectionMethod = 'api_grounded';
    } else if (apiKey && req.engine === 'grok') {
      const resp = await fetchFn('https://api.x.ai/v1/chat/completions', {
        method: 'POST',
        signal: AbortSignal.timeout(45_000),
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'grok-3-mini',
          search_parameters: { mode: 'on', return_citations: true },
          messages: [
            { role: 'system', content: `Answer accurately for market ${req.market} (${req.language}).` },
            { role: 'user', content: req.query },
          ],
        }),
      });
      if (!resp.ok) throw new Error(`xAI Grok API error: HTTP ${resp.status}`);
      const data = (await resp.json()) as {
        model?: string;
        choices?: Array<{ message?: { content?: string } }>;
        citations?: string[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      providerVersion = reportedModel(data.model);
      rawText = data.choices?.[0]?.message?.content ?? '';
      structuredCitations = (data.citations ?? []).map((u) => ({ url: u }));
      tokensIn = data.usage?.prompt_tokens ?? 0;
      tokensOut = data.usage?.completion_tokens ?? 0;
      searchCalls = 1;
      dataOrigin = 'live_observed';
      collectionMethod = 'api_grounded';
    } else if (
      apiKey &&
      (req.engine === 'google_ai_overviews' ||
        req.engine === 'google_ai_mode' ||
        req.engine === 'copilot' ||
        req.engine === 'google_organic' ||
        req.engine === 'bing_organic')
    ) {
      const loc = DFS_LOCATIONS[req.market.toUpperCase()] ?? 2826;
      const lang = (req.language.split('-')[0] || 'en').toLowerCase();
      const endpoint =
        req.engine === 'google_ai_mode'
          ? 'https://api.dataforseo.com/v3/serp/google/ai_mode/live/advanced'
          : req.engine === 'copilot' || req.engine === 'bing_organic'
            ? 'https://api.dataforseo.com/v3/serp/bing/organic/live/advanced'
            : 'https://api.dataforseo.com/v3/serp/google/organic/live/advanced';
      const resp = await fetchFn(endpoint, {
        method: 'POST',
        signal: AbortSignal.timeout(45_000),
        headers: {
          Authorization: dataForSeoAuth(apiKey),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([{ keyword: req.query, location_code: loc, language_code: lang, depth: 15 }]),
      });
      if (!resp.ok) throw new Error(`DataForSEO ${req.engine} HTTP ${resp.status}`);
      const data = (await resp.json()) as {
        status_code?: number;
        tasks?: Array<{
          status_code?: number;
          result?: Array<{
            items?: Array<{
              type?: string;
              markdown?: string;
              text?: string;
              title?: string;
              description?: string;
              url?: string;
              references?: Array<{ url?: string; title?: string }>;
              items?: Array<{ text?: string; references?: Array<{ url?: string; title?: string }> }>;
            }>;
          }>;
        }>;
      };
      const task = data.tasks?.[0];
      const items = task?.result?.[0]?.items;
      if (!Array.isArray(items) || [data.status_code, task?.status_code].some((code) => code != null && code !== 20000)) {
        throw new ProviderUnavailableError('DataForSEO returned no usable result.', 'Check task status and account access.');
      }
      const isOrganicEngine = req.engine === 'google_organic' || req.engine === 'bing_organic';
      const aiItem = !isOrganicEngine
        ? items.find((i) => req.engine === 'copilot'
          ? i.type === 'copilot'
          : i.type === 'ai_overview' || (req.engine === 'google_ai_mode' && i.type === 'ai_mode'))
        : undefined;
      if (aiItem) {
        rawText = aiItem.markdown?.trim() || aiItem.text?.trim()
          || (aiItem.items ?? []).map((part) => part.text).filter(Boolean).join('\n');
        const refs = [...(aiItem.references ?? []), ...(aiItem.items ?? []).flatMap((part) => part.references ?? [])];
        for (const ref of refs) {
          if (ref.url) structuredCitations.push({ url: ref.url, title: ref.title });
        }
      } else if (isOrganicEngine) {
        const organic = items.filter((i) => i.type === 'organic').slice(0, 10);
        hasAnswer = organic.length > 0;
        rawText =
          organic.length > 0
            ? organic.map((o, i) => `${i + 1}. ${o.title ?? ''} — ${o.description ?? ''}`).join('\n')
            : `[No organic results returned on ${req.engine}]`;
        for (const o of organic) {
          if (o.url) structuredCitations.push({ url: o.url, title: o.title });
        }
      } else {
        // Do NOT populate structuredCitations from organic SERP items when no AI answer block exists.
        const organicCount = items.filter((i) => i.type === 'organic').length;
        hasAnswer = false;
        rawText = `[No AI answer block returned on ${req.engine} (${organicCount} organic SERP results present; 0 AI citations recorded)]`;
      }
      searchCalls = 1;
      dataOrigin = 'live_observed';
      collectionMethod = cap.collectionMethod;
    } else {
      // Explicitly requested simulation only (allowSimulation). Labelled simulated, zero cost.
      const comp = req.competitors[0];
      rawText =
        `[Simulated ${cap.displayName} probe — configure ${cap.requiredSecretKey.toUpperCase()}_API_KEY for live responses] ` +
        `For "${req.query}" in ${req.market}, users typically evaluate ${req.brandName} (https://${req.brandDomains[0]})` +
        (comp ? ` alongside ${comp.name} (https://${comp.domain}).` : '.');
      tokensIn = 0;
      tokensOut = 0;
      searchCalls = 0;
      providerVersion = 'local:simulation';
      dataOrigin = 'simulated';
      collectionMethod = 'simulation';
    }
  }

  if (dataOrigin === 'live_observed' && !rawText.trim()) {
    throw new ProviderUnavailableError('The provider returned no answer text.', 'Review provider access and response status.');
  }
  const sanitized = sanitizeUntrustedContent(rawText).sanitizedText;
  // Prose links are useful in imports and simulations. A generated URL alone
  // is not proof of a provider citation, even if it matches a tracked domain.
  const citations = extractCitations(dataOrigin === 'live_observed' ? '' : sanitized, {
    brandDomains: req.brandDomains,
    competitors: req.competitors,
    structuredCitations,
  });
  const brandDetection = detectBrandInText(hasAnswer ? sanitized : '', {
    brandName: req.brandName,
    aliases: req.brandAliases,
    primaryDomain: req.brandDomains[0],
    competitorNames: req.competitors.map((c) => c.name),
  });

  const costCents =
    dataOrigin === 'live_observed'
      ? estimateOperationCostCents({
          pricingKey: cap.pricingKey,
          tokensIn,
          tokensOut,
          searchCalls,
        })
      : 0;

  return {
    id: `obs_${crypto.randomUUID().slice(0, 12)}`,
    projectId: req.projectId,
    query: req.query,
    engine: req.engine,
    collectionMethod,
    providerVersion,
    market: req.market,
    language: req.language,
    dataOrigin,
    observedAt: new Date().toISOString(),
    rawResponseText: sanitized,
    brandDetection,
    citations,
    costCents,
    tokensIn,
    tokensOut,
  };
}
