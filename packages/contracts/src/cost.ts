/**
 * Transparent provider cost metering & budget enforcement.
 * Adapted from elmohq/elmo (MIT, pinned d8dda67d28bd) usage cost tracking principles.
 * All monetary amounts are represented in integer minor units (pence/cents) or micro-cents
 * to eliminate floating-point drift.
 */

export interface ModelPricing {
  provider: string;
  model: string;
  inputPer1MTokensCents: number;
  outputPer1MTokensCents: number;
  webSearchCallCents: number;
}

// Historical observations sometimes stored a tariff instead of a model ID.
// Keep these labels excluded from learning after removing retired prices.
export const RETIRED_TARIFFS = [
  'anthropic:claude-3-5-haiku', 'google:gemini-2.5-flash', 'perplexity:sonar', 'xai:grok-3-mini',
] as const;

export const MODEL_PRICING_REGISTRY: Readonly<Record<string, ModelPricing>> = {
  'openai:gpt-6-luna': {
    provider: 'openai',
    model: 'gpt-6-luna',
    inputPer1MTokensCents: 10,
    outputPer1MTokensCents: 50,
    webSearchCallCents: 1,
  },
  'openai:gpt-4.1-mini': {
    provider: 'openai',
    model: 'gpt-4.1-mini',
    inputPer1MTokensCents: 40,
    outputPer1MTokensCents: 160,
    webSearchCallCents: 2.5,
  },
  'openai:gpt-4.1-nano': {
    provider: 'openai',
    model: 'gpt-4.1-nano',
    inputPer1MTokensCents: 10,
    outputPer1MTokensCents: 40,
    webSearchCallCents: 2.5,
  },
  // For known billed units only. A price list does not qualify live routing.
  'google:gemini-3.5-flash-lite': {
    provider: 'google',
    model: 'gemini-3.5-flash-lite',
    inputPer1MTokensCents: 30,
    outputPer1MTokensCents: 250,
    webSearchCallCents: 1.4,
  },
  'anthropic:claude-haiku-4-5-20251001': {
    provider: 'anthropic',
    model: 'claude-haiku-4-5-20251001',
    inputPer1MTokensCents: 100,
    outputPer1MTokensCents: 500,
    webSearchCallCents: 1,
  },
  'perplexity:agent-sonar': {
    provider: 'perplexity',
    model: 'perplexity/sonar',
    inputPer1MTokensCents: 25,
    outputPer1MTokensCents: 250,
    webSearchCallCents: 0.25,
  },
  'dataforseo:ai_mode_live': {
    provider: 'dataforseo',
    model: 'ai_mode_live',
    inputPer1MTokensCents: 0,
    outputPer1MTokensCents: 0,
    webSearchCallCents: 0.4,
  },
  'dataforseo:serp_live': {
    provider: 'dataforseo',
    model: 'serp_live',
    inputPer1MTokensCents: 0,
    outputPer1MTokensCents: 0,
    webSearchCallCents: 0.2,
  },
  'local:deterministic': {
    provider: 'local',
    model: 'deterministic',
    inputPer1MTokensCents: 0,
    outputPer1MTokensCents: 0,
    webSearchCallCents: 0,
  },
};

export function estimateOperationCostCents(params: {
  pricingKey: string;
  tokensIn: number;
  tokensOut: number;
  searchCalls?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}): number {
  if (!Object.hasOwn(MODEL_PRICING_REGISTRY, params.pricingKey)) {
    throw new Error('Unknown model tariff. Paid execution is unavailable.');
  }
  const pricing = MODEL_PRICING_REGISTRY[params.pricingKey]!;
  const calls = params.searchCalls === undefined ? 0 : params.searchCalls;
  const reads = params.cacheReadTokens ?? 0;
  const writes = params.cacheWriteTokens ?? 0;
  if ([params.tokensIn, params.tokensOut, calls, reads, writes].some(n => !Number.isSafeInteger(n) || n < 0)) {
    throw new RangeError('Token and tool usage must be non-negative whole numbers.');
  }
  const luna = params.pricingKey === 'openai:gpt-6-luna';
  if ((!luna && (reads || writes)) || reads + writes > params.tokensIn) throw new Error('Unsupported cache tariff.');
  const longContext = luna && params.tokensIn > 272_000;
  // Standard processing, default 30-minute cache. Round up fractional micro-cents.
  const input = (params.tokensIn - reads - writes) * pricing.inputPer1MTokensCents + reads + writes * 12.5;
  const microCents = Math.ceil(input * (longContext ? 2 : 1))
    + params.tokensOut * pricing.outputPer1MTokensCents * (longContext ? 1.5 : 1)
    + calls * Math.round(pricing.webSearchCallCents * 1_000_000);
  if (!Number.isSafeInteger(microCents)) throw new RangeError('Usage exceeds the supported tariff range.');
  return microCents / 1_000_000;
}

export interface BudgetCheckResult {
  allowed: boolean;
  remainingCents: number;
  projectedSpendCents: number;
  reason?: string;
}

export function checkProjectBudget(params: {
  monthlyBudgetCents: number;
  currentSpendCents: number;
  estimatedOperationCents: number;
}): BudgetCheckResult {
  const projected = params.currentSpendCents + params.estimatedOperationCents;
  if ([params.monthlyBudgetCents, params.currentSpendCents, params.estimatedOperationCents, projected]
    .some(cents => !Number.isFinite(cents) || cents < 0)) {
    return { allowed: false, remainingCents: 0, projectedSpendCents: 0, reason: 'Invalid budget or charge' };
  }
  const remaining = Math.max(0, params.monthlyBudgetCents - params.currentSpendCents);
  if (projected > params.monthlyBudgetCents) {
    return {
      allowed: false,
      remainingCents: remaining,
      projectedSpendCents: projected,
      reason: `Projected spend (${projected.toFixed(2)}c) exceeds project monthly budget (${params.monthlyBudgetCents}c)`,
    };
  }
  return {
    allowed: true,
    remainingCents: Math.max(0, params.monthlyBudgetCents - projected),
    projectedSpendCents: projected,
  };
}

const locations = new Map(Object.entries({
  UK: 2826, GB: 2826, US: 2840, CA: 2124, AU: 2036, DE: 2276, FR: 2250, IE: 2372, NL: 2528,
}));

export function dataForSeoLocation(market: string): number {
  const code = locations.get(market.trim().toUpperCase());
  if (!code) throw new RangeError('Unsupported DataForSEO market. Select a supported market before collecting evidence.');
  return code;
}

/** Advanced operators can multiply the SERP charge for every occurrence. */
export function assertStandardSerpQuery(term: string): void {
  if (!term.trim() || term.length > 700 || /%[0-9a-f]{2}|(?:site|inurl|intitle|intext|filetype|link|define|id|info|inanchor)\s*:/i.test(term.normalize('NFKC'))) {
    throw new RangeError('Use a plain search query up to 700 characters without encoded text or paid search operators.');
  }
}

export function reportedUsdCents(usd: unknown): number {
  if (typeof usd !== 'number' || !Number.isFinite(usd) || usd < 0 || usd > Number.MAX_SAFE_INTEGER / 1e8) {
    throw new Error('Missing or invalid provider charge.');
  }
  // The receipt is in USD. Keep fractional cents until display.
  return Math.round(usd * 1e8) / 1e6;
}
