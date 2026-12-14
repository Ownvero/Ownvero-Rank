import { describe, expect, it } from 'vitest';
import { checkProjectBudget, estimateOperationCostCents } from './cost.js';

describe('provider tariffs', () => {
  it('rejects unknown prices and malformed usage instead of accepting free or negative paid work', () => {
    const input = { pricingKey: 'local:deterministic', tokensIn: 1, tokensOut: 0 };
    expect(estimateOperationCostCents(input)).toBe(0);
    for (const pricingKey of ['openai:unknown', '__proto__', 'constructor']) {
      expect(() => estimateOperationCostCents({ ...input, pricingKey })).toThrow(/tariff/i);
    }
    for (const units of [-1, NaN, Infinity, 0.4, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => estimateOperationCostCents({ ...input, tokensIn: units })).toThrow();
      expect(() => estimateOperationCostCents({ ...input, tokensOut: units })).toThrow();
      expect(() => estimateOperationCostCents({ ...input, searchCalls: units })).toThrow();
    }
    for (const cents of [-1, NaN, Infinity]) {
      expect(checkProjectBudget({ monthlyBudgetCents: 100, currentSpendCents: 25, estimatedOperationCents: cents }).allowed).toBe(false);
    }
    expect(estimateOperationCostCents({ ...input, pricingKey: 'openai:gpt-4.1-mini' })).toBeGreaterThan(0);
  });
});
