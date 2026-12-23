import crypto from 'node:crypto';
import {
  assertStandardSerpQuery, dataForSeoLocation, reportedUsdCents,
  estimateOperationCostCents,
  sanitizeUntrustedContent,
  type DataOrigin,
  type EngineId,
  type VisibilityObservation,
} from '@ownvero-rank/contracts';
import { recordedAnswer } from './recorded-answer.js';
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
    format?: 'text' | 'json';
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
  importOnlyReason?: string;
}

export const ENGINE_CAPABILITIES: Readonly<Record<EngineId, EngineCapability>> = {
  chatgpt: {
    engine: 'chatgpt',
    displayName: 'OpenAI Responses API (web search)',
    pricingKey: 'openai:gpt-6-luna',
    collectionMethod: 'api_grounded',
    requiredSecretKey: 'openai',
    supportsGroundedCitations: true,
  },
  gemini: {
    engine: 'gemini',
    importOnlyReason: 'Google does not expose all billable searches or a per-request search cap.',
    displayName: 'Gemini (Google Search Grounding)',
    pricingKey: 'google:gemini-3.5-flash-lite',
    collectionMethod: 'api_grounded',
    requiredSecretKey: 'google',
    supportsGroundedCitations: true,
  },
  claude: {
    engine: 'claude',
    displayName: 'Claude (Web Search Tool)',
    pricingKey: 'anthropic:claude-haiku-4-5-20251001',
    collectionMethod: 'api_grounded',
    requiredSecretKey: 'anthropic',
    supportsGroundedCitations: true,
  },
  perplexity: {
    engine: 'perplexity',
    importOnlyReason: 'The Agent API limits research rounds but can bill multiple searches in each round.',
    displayName: 'Perplexity',
    pricingKey: 'perplexity:agent-sonar',
    collectionMethod: 'api_grounded',
    requiredSecretKey: 'perplexity',
    supportsGroundedCitations: true,
  },
  grok: {
    engine: 'grok',
    importOnlyReason: 'The legacy Grok search tariff and call limits are unverified.',
    displayName: 'Grok Search',
    pricingKey: 'xai:grok-3-mini',
    collectionMethod: 'api_grounded',
    requiredSecretKey: 'xai',
    supportsGroundedCitations: true,
  },
  copilot: {
    engine: 'copilot',
    importOnlyReason: 'A Bing organic result cannot establish what Copilot showed.',
    displayName: 'Microsoft Copilot',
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
    pricingKey: 'dataforseo:ai_mode_live',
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

export const LIVE_ENGINES: ReadonlySet<EngineId> = new Set(
  Object.values(ENGINE_CAPABILITIES).filter(e => !e.importOnlyReason).map(e => e.engine),
);

export class ProviderUnavailableError extends Error {
  readonly code = 'PROVIDER_UNAVAILABLE';
  constructor(
    message: string,
    public readonly remediation: string,
  ) {
    super(message);
  }
}

const MAX_OUTPUT = 1024;
const MAX_SEARCHES = 1;

export interface ProbeBilling {
  currency: 'USD';
  pricingKey: string;
  basis: 'usage_estimate' | 'provider_reported';
  searchCalls: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export function probeReservationCents(engine: EngineId): number {
  const { pricingKey } = ENGINE_CAPABILITIES[engine];
  if (engine === 'chatgpt') {
    const tokensIn = 1_050_000 * (1 + MAX_SEARCHES);
    return estimateOperationCostCents({ pricingKey, tokensIn, cacheWriteTokens: tokensIn, tokensOut: MAX_OUTPUT, searchCalls: MAX_SEARCHES });
  }
  if (engine === 'claude') {
    // One complete context for the initial turn and one after a tool result.
    return estimateOperationCostCents({ pricingKey, tokensIn: 200_000 * (1 + MAX_SEARCHES), tokensOut: MAX_OUTPUT, searchCalls: MAX_SEARCHES });
  }
  if (LIVE_ENGINES.has(engine) && ENGINE_CAPABILITIES[engine].requiredSecretKey === 'dataforseo') {
    return estimateOperationCostCents({ pricingKey, tokensIn: 0, tokensOut: 0, searchCalls: 1 });
  }
  throw new ProviderUnavailableError('No bounded tariff for this surface.', 'Import an authorised answer.');
}

function usageUnits(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('Missing or invalid provider usage.');
  }
  return value;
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
      reason: cap.importOnlyReason ?? `${cap.displayName} has no live adapter yet`,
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

export function validateProbeTarget(engine: EngineId, query: string, market: string) {
  if (!query.trim() || query.length > 1000) throw new RangeError('Enter a question up to 1,000 characters.');
  if (ENGINE_CAPABILITIES[engine].requiredSecretKey === 'dataforseo') {
    dataForSeoLocation(market);
    assertStandardSerpQuery(query);
  }
}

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
): Promise<VisibilityObservation & { billing?: ProbeBilling }> {
  const cap = ENGINE_CAPABILITIES[req.engine];
  const fetchFn = req.fetchImpl ?? fetch;
  let rawText = '';
  let structuredCitations: Array<{ url: string; title?: string }> = [];
  let tokensIn = 0;
  let tokensOut = 0;
  let searchCalls = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let providerVersion = 'unknown';
  let hasAnswer = true;
  let supplierCents: number | undefined;
  let dataOrigin: DataOrigin = 'simulated';
  let collectionMethod: VisibilityObservation['collectionMethod'] = 'simulation';

  if (req.replayResponse) {
    const saved = req.replayResponse.format === 'json' ? recordedAnswer(req.engine, req.replayResponse.text) : null;
    rawText = saved?.text ?? req.replayResponse.text;
    structuredCitations = saved?.citations ?? req.replayResponse.structuredCitations ?? [];
    const declared = reportedModel(saved?.model ?? req.replayResponse.providerVersion);
    if (declared !== 'unknown') providerVersion = `declared:${declared}`;
    const origin = req.replayResponse.dataOrigin;
    dataOrigin = origin === 'simulated' || origin === 'demo_seed' ? origin : 'imported';
    collectionMethod = dataOrigin === 'simulated' ? 'simulation' : 'manual_import';
  } else {
    const availability = probeAvailability(req.engine, req.apiKeys);
    if (!availability.available && !req.allowSimulation) {
      throw new ProviderUnavailableError(availability.reason, availability.remediation);
    }
    const apiKey = availability.available && !req.allowSimulation ? req.apiKeys?.[cap.requiredSecretKey] : undefined;
    if (apiKey) validateProbeTarget(req.engine, req.query, req.market);
    if (apiKey && req.engine === 'chatgpt') {
      const resp = await fetchFn('https://api.openai.com/v1/responses', {
        method: 'POST', redirect: 'error',
        signal: AbortSignal.timeout(45_000),
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'gpt-6-luna',
          tools: [{ type: 'web_search' }],
          max_tool_calls: MAX_SEARCHES,
          max_output_tokens: MAX_OUTPUT,
          service_tier: 'default',
          store: false,
          input: `${req.query} (Market: ${req.market}, language: ${req.language})`,
        }),
      });
      if (!resp.ok) throw new Error(`OpenAI API error: HTTP ${resp.status}`);
      const data = (await resp.json()) as {
        model?: string;
        status?: string;
        service_tier?: string;
        output_text?: string;
        output?: Array<{
          type?: string;
          content?: Array<{
            type?: string;
            text?: string;
            annotations?: Array<{ type?: string; url?: string; title?: string }>;
          }>;
        }>;
        usage?: { input_tokens?: number; output_tokens?: number;
          input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
        };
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
      if (!rawText.trim()) throw new ProviderUnavailableError('OpenAI returned no answer.', 'Review the response status.');
      tokensIn = usageUnits(data.usage?.input_tokens);
      tokensOut = usageUnits(data.usage?.output_tokens);
      cacheReadTokens = usageUnits(data.usage?.input_tokens_details?.cached_tokens ?? 0);
      cacheWriteTokens = usageUnits(data.usage?.input_tokens_details?.cache_write_tokens ?? 0);
      searchCalls = (data.output ?? []).filter(item => item.type === 'web_search_call').length;
      if (providerVersion !== 'gpt-6-luna' || data.status !== 'completed' || !Array.isArray(data.output)
        || (data.service_tier && data.service_tier !== 'default') || tokensOut > MAX_OUTPUT || searchCalls > MAX_SEARCHES) {
        throw new Error('Unexpected OpenAI model, response status or billing details.');
      }
      dataOrigin = 'live_observed';
      collectionMethod = 'api_grounded';
    } else if (apiKey && req.engine === 'claude') {
      const resp = await fetchFn('https://api.anthropic.com/v1/messages', {
        method: 'POST', redirect: 'error',
        signal: AbortSignal.timeout(45_000),
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'claude-haiku-4-5-20251001',
          max_tokens: MAX_OUTPUT,
          tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: MAX_SEARCHES }],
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
        usage?: {
          input_tokens?: number;
          output_tokens?: number;
          cache_creation_input_tokens?: number;
          cache_read_input_tokens?: number;
          server_tool_use?: { web_search_requests?: number };
        };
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
      tokensIn = usageUnits(data.usage?.input_tokens);
      tokensOut = usageUnits(data.usage?.output_tokens);
      searchCalls = usageUnits(data.usage?.server_tool_use?.web_search_requests);
      if (providerVersion !== 'claude-haiku-4-5-20251001' || data.usage?.cache_creation_input_tokens
        || data.usage?.cache_read_input_tokens || tokensOut > MAX_OUTPUT || searchCalls > MAX_SEARCHES) {
        throw new Error('Unexpected Claude model or billing details.');
      }
      dataOrigin = 'live_observed';
      collectionMethod = 'api_grounded';
    } else if (
      apiKey &&
      (req.engine === 'google_ai_overviews' ||
        req.engine === 'google_ai_mode' ||
        req.engine === 'google_organic' ||
        req.engine === 'bing_organic')
    ) {
      const loc = dataForSeoLocation(req.market);
      const lang = (req.language.split('-')[0] || 'en').toLowerCase();
      const endpoint =
        req.engine === 'google_ai_mode'
          ? 'https://api.dataforseo.com/v3/serp/google/ai_mode/live/advanced'
          : req.engine === 'bing_organic'
            ? 'https://api.dataforseo.com/v3/serp/bing/organic/live/advanced'
            : 'https://api.dataforseo.com/v3/serp/google/organic/live/advanced';
      const resp = await fetchFn(endpoint, {
        method: 'POST', redirect: 'error',
        signal: AbortSignal.timeout(45_000),
        headers: {
          Authorization: dataForSeoAuth(apiKey),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([{ keyword: req.query, location_code: loc, language_code: lang, ...(req.engine === 'google_ai_mode' ? {} : { depth: 10 }) }]),
      });
      if (!resp.ok) throw new Error(`DataForSEO ${req.engine} HTTP ${resp.status}`);
      const data = (await resp.json()) as {
        status_code?: number;
        cost?: number;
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
      supplierCents = reportedUsdCents(data.cost);
      const isOrganicEngine = req.engine === 'google_organic' || req.engine === 'bing_organic';
      const aiItem = !isOrganicEngine
        ? items.find((i) => i.type === 'ai_overview' || (req.engine === 'google_ai_mode' && i.type === 'ai_mode'))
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
      if (!req.allowSimulation) throw new ProviderUnavailableError('No supported live route.', 'Import an answer.');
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
  const citations = extractCitations(dataOrigin === 'live_observed' || req.replayResponse?.format === 'json' ? '' : sanitized, {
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
      ? supplierCents ?? estimateOperationCostCents({
          pricingKey: cap.pricingKey,
          tokensIn,
          tokensOut,
          searchCalls, cacheReadTokens, cacheWriteTokens,
        })
      : 0;

  if (dataOrigin === 'live_observed' && costCents > probeReservationCents(req.engine)) {
    throw new Error('Provider usage exceeds the reviewed tariff.');
  }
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
    billing: dataOrigin === 'live_observed' ? {
      currency: 'USD', pricingKey: cap.pricingKey, searchCalls, cacheReadTokens, cacheWriteTokens,
      basis: supplierCents == null ? 'usage_estimate' : 'provider_reported',
    } : undefined,
    tokensIn,
    tokensOut,
  };
}
