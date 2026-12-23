import { describe, expect, it, vi } from 'vitest';
import { executeVisibilityProbe, probeAvailability, probeReservationCents } from './provider-registry.js';

const base = {
  projectId: 'test', query: 'A buyer question', market: 'UK', language: 'en-GB',
  brandName: 'Signal', brandAliases: [], brandDomains: ['ownvero-rank.example'], competitors: [],
  apiKeys: { anthropic: 'test', openai: 'test', google: 'test', xai: 'test', perplexity: 'test', dataforseo: 'test' },
};

describe('bounded probes', () => {
  it('uses the current Claude snapshot, limits search to one use and derives cost from returned usage', async () => {
    let request: RequestInit | undefined;
    const obs = await executeVisibilityProbe({ ...base, engine: 'claude', fetchImpl: async (_, init) => {
      request = init;
      return Response.json({
        model: 'claude-haiku-4-5-20251001', content: [{ type: 'text', text: 'A direct answer' }],
        usage: { input_tokens: 1000, output_tokens: 500, server_tool_use: { web_search_requests: 0 } },
      });
    } });
    expect(request?.redirect).toBe('error');
    expect(JSON.parse(String(request?.body))).toMatchObject({
      model: 'claude-haiku-4-5-20251001', max_tokens: 1024, tools: [{ name: 'web_search', max_uses: 1 }],
    });
    expect(obs.costCents).toBeCloseTo(0.35, 6);
    expect(probeReservationCents('claude')).toBeGreaterThanOrEqual(21.512);
    expect(obs.billing).toMatchObject({ searchCalls: 0, basis: 'usage_estimate', currency: 'USD' });
  });
  it('limits Responses tools, scores only annotated URLs and meters measured calls, cache and token units', async () => {
    const response = {
      model: 'gpt-6-luna', status: 'completed', output: [
        { type: 'web_search_call', status: 'completed' },
        { type: 'message', content: [{ type: 'output_text', text: 'A direct answer' }] },
      ],
      usage: { input_tokens: 2000, input_tokens_details: { cached_tokens: 100, cache_write_tokens: 400 }, output_tokens: 500 },
    };
    const send = async (data: unknown) => executeVisibilityProbe({
      ...base, engine: 'chatgpt', fetchImpl: async (_, init) => {
        expect(JSON.parse(String(init?.body))).toMatchObject({
          model: 'gpt-6-luna', tools: [{ type: 'web_search' }], max_tool_calls: 1,
          max_output_tokens: 1024, store: false, service_tier: 'default',
        });
        return Response.json(data);
      },
    });
    const obs = await send(response);
    expect(obs.costCents).toBeCloseTo(1.0451, 6);
    expect(obs.billing).toMatchObject({ searchCalls: 1, basis: 'usage_estimate' });
    expect(probeReservationCents('chatgpt')).toBeGreaterThan(obs.costCents);
    for (const mismatch of [{ model: 'unknown' }, { usage: undefined }, { status: 'failed' },
      { output: [...response.output, { type: 'web_search_call' }] }]) {
      await expect(send({ ...response, ...mismatch })).rejects.toThrow();
    }
  });
  it('keeps unbounded and unsupported surfaces import-only and never spends through a simulation', async () => {
    for (const engine of ['grok', 'gemini', 'copilot', 'perplexity'] as const) {
      const fetchImpl = vi.fn(async () => Response.json({}));
      expect(probeAvailability(engine, base.apiKeys).available).toBe(false);
      expect(() => probeReservationCents(engine)).toThrow();
      await expect(executeVisibilityProbe({ ...base, engine, fetchImpl })).rejects.toThrow();
      const simulation = await executeVisibilityProbe({ ...base, engine, fetchImpl, allowSimulation: true });
      expect(simulation.dataOrigin).toBe('simulated');
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });
  it('accepts a reported SERP task charge and rejects unsupported markets, operators and absent invoice data', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ status_code: 20000, cost: 0.0012,
      tasks: [{ status_code: 20000, result: [{ items: [] }] }] }));
    const probe = { ...base, engine: 'google_ai_overviews' as const, fetchImpl };
    for (const change of [{ market: 'XX' }, { query: 'SITE:signal.example test' }, { query: 'site%3Aexample.com' }]) {
      await expect(executeVisibilityProbe({ ...probe, ...change })).rejects.toThrow();
    }
    expect(fetchImpl).not.toHaveBeenCalled();
    const result = await executeVisibilityProbe(probe);
    expect(result.costCents).toBe(0.12);
    expect(result.billing?.basis).toBe('provider_reported');
    expect(probeReservationCents('google_ai_overviews')).toBe(0.2);
    expect(probeReservationCents('google_ai_mode')).toBe(0.4);
    await expect(executeVisibilityProbe({ ...probe, fetchImpl: async () => Response.json({
      tasks: [{ status_code: 20000, result: [{ items: [] }] }],
    }) })).rejects.toThrow();
  });
});
