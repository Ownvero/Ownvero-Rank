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

export const MODEL_PRICING_REGISTRY: Readonly<Record<string, ModelPricing>> = {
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
  'google:gemini-2.5-flash': {
    provider: 'google',
    model: 'gemini-2.5-flash',
    inputPer1MTokensCents: 15,
    outputPer1MTokensCents: 60,
    webSearchCallCents: 3.5,
  },
  'anthropic:claude-3-5-haiku': {
    provider: 'anthropic',
    model: 'claude-3-5-haiku',
    inputPer1MTokensCents: 80,
    outputPer1MTokensCents: 400,
    webSearchCallCents: 1.0,
  },
  'perplexity:sonar': {
    provider: 'perplexity',
    model: 'sonar',
    inputPer1MTokensCents: 100,
    outputPer1MTokensCents: 100,
    webSearchCallCents: 0.5,
  },
  'xai:grok-3-mini': {
    provider: 'xai',
    model: 'grok-3-mini',
    inputPer1MTokensCents: 30,
    outputPer1MTokensCents: 50,
    webSearchCallCents: 1.0,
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
}): number {
  if (!Object.hasOwn(MODEL_PRICING_REGISTRY, params.pricingKey)) {
    throw new Error('Unknown model tariff. Paid execution is unavailable.');
  }
  const pricing = MODEL_PRICING_REGISTRY[params.pricingKey]!;
  const calls = params.searchCalls === undefined ? 0 : params.searchCalls;
  if ([params.tokensIn, params.tokensOut, calls].some(n => !Number.isSafeInteger(n) || n < 0)) {
    throw new RangeError('Token and tool usage must be non-negative whole numbers.');
  }
  const microCents = params.tokensIn * pricing.inputPer1MTokensCents
    + params.tokensOut * pricing.outputPer1MTokensCents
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
