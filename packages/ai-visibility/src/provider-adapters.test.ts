import { describe, expect, it } from 'vitest';
import { executeVisibilityProbe, LIVE_ENGINES, ProviderUnavailableError } from './provider-registry.js';

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('@ownvero-rank/ai-visibility multi-engine contract adapters', () => {
  const baseReq = {
    projectId: 'proj_1',
    query: 'best screenwriting software for UK TV writers',
    market: 'UK',
    language: 'en-GB',
    brandName: 'Acme Scripts',
    brandAliases: ['Acme Scripts'],
    brandDomains: ['acme-scripts.example'],
    competitors: [{ name: 'Final Draft', domain: 'finaldraft.com' }],
  };

  it('limits live routing to bounded models and search snapshots and fails honestly when keys are missing', async () => {
    expect(LIVE_ENGINES.has('gemini')).toBe(false);
    expect(LIVE_ENGINES.has('claude')).toBe(true);
    expect(LIVE_ENGINES.has('grok')).toBe(false);
    expect(LIVE_ENGINES.has('google_ai_overviews')).toBe(true);
    expect(LIVE_ENGINES.has('google_ai_mode')).toBe(true);
    expect(LIVE_ENGINES.has('copilot')).toBe(false);

    await expect(executeVisibilityProbe({ ...baseReq, engine: 'gemini', apiKeys: {} })).rejects.toThrow(
      ProviderUnavailableError,
    );
  });

  it('parses grounded citations and usage for Gemini, Claude, Grok, Google AI Overviews, and AI Mode', async () => {
    const gem = await executeVisibilityProbe({
      ...baseReq,
      engine: 'gemini',
      replayResponse: { format: 'json', text: JSON.stringify({
          candidates: [{
            content: { parts: [{ text: 'UK TV writers often recommend Acme Scripts alongside Final Draft.' }] },
            groundingMetadata: {
              groundingChunks: [{ web: { uri: 'https://acme-scripts.example/uk', title: 'Acme UK' } }],
              groundingSupports: [{ segment: { partIndex: 0 }, groundingChunkIndices: [0] }],
            },
          }],
          usageMetadata: { promptTokenCount: 220, candidatesTokenCount: 140 },
        }) },
    });
    expect(gem.dataOrigin).toBe('imported');
    expect(gem.brandDetection.mentioned).toBe(true);
    expect(gem.citations[0]?.belongsToBrand).toBe(true);
    expect(gem.costCents).toBe(0);

    const claude = await executeVisibilityProbe({
      ...baseReq,
      engine: 'claude',
      apiKeys: { anthropic: 'akey' },
      fetchImpl: async () =>
        jsonResp({
          content: [{
            type: 'text',
            text: 'Acme Scripts is recommended for BBC script formatting.',
            citations: [{ url: 'https://acme-scripts.example/bbc-format', title: 'BBC Format' }],
          }],
          model: 'claude-haiku-4-5-20251001',
          usage: { input_tokens: 300, output_tokens: 180, server_tool_use: { web_search_requests: 1 } },
        }),
    });
    expect(claude.dataOrigin).toBe('live_observed');
    expect(claude.citations[0]?.belongsToBrand).toBe(true);

    const grok = await executeVisibilityProbe({
      ...baseReq,
      engine: 'grok',
      replayResponse: { format: 'json', text: JSON.stringify({
          choices: [{ message: { content: 'Writers compare Final Draft and Acme Scripts.' } }],
          citations: ['https://finaldraft.com/', 'https://acme-scripts.example/'],
          usage: { prompt_tokens: 180, completion_tokens: 90 },
        }) },
    });
    expect(grok.citations).toHaveLength(2);
    expect(grok.citations.some((c) => c.belongsToBrand)).toBe(true);

    const aio = await executeVisibilityProbe({
      ...baseReq,
      engine: 'google_ai_overviews',
      apiKeys: { dataforseo: 'user:pass' },
      fetchImpl: async () =>
        jsonResp({
          cost: 0.002, tasks: [{
            result: [{
              items: [{
                type: 'ai_overview',
                markdown: 'Popular options include Acme Scripts and Final Draft.',
                references: [{ url: 'https://acme-scripts.example/', title: 'Acme Scripts' }],
              }],
            }],
          }],
        }),
    });
    expect(aio.dataOrigin).toBe('live_observed');
    expect(aio.collectionMethod).toBe('serp_snapshot');
    expect(aio.citations[0]?.belongsToBrand).toBe(true);
  });

  it('uses the Responses message and its URL annotations, excluding uncited search hits and generated URLs', async () => {
    const observed = await executeVisibilityProbe({
      ...baseReq,
      engine: 'chatgpt',
      apiKeys: { openai: 'fixture' },
      fetchImpl: async () => jsonResp({
        model: 'gpt-6-luna', status: 'completed', usage: { input_tokens: 100, output_tokens: 50 },
        output: [
          { type: 'web_search_call', action: { sources: [{ url: 'https://acme-scripts.example/search-hit' }] } },
          { type: 'message', content: [{
            type: 'output_text',
            text: 'Acme Scripts is listed at https://acme-scripts.example/generated',
            annotations: [
              { type: 'file_citation', url: 'https://acme-scripts.example/file' },
              { type: 'url_citation', url: 'https://finaldraft.com/source' },
            ],
          }] },
        ],
      }),
    });
    expect(observed.providerVersion).toBe('gpt-6-luna');
    expect(observed.rawResponseText).toContain('Acme Scripts');
    expect(observed.brandDetection.mentioned).toBe(true);
    expect(observed.citations.map((c) => c.url)).toEqual(['https://finaldraft.com/source']);
  });

  it('requires a Gemini support reference to a visible part, scoped to the selected candidate', async () => {
    const observed = await executeVisibilityProbe({
      ...baseReq,
      engine: 'gemini',
      replayResponse: { format: 'json', text: JSON.stringify({
        modelVersion: 'gemini-3.5-flash-lite',
        candidates: [
          {
            content: { parts: [{ thought: true, text: 'Acme Scripts' }, { text: 'Final Draft' }] },
            groundingMetadata: {
              groundingChunks: [
                { web: { uri: 'https://acme-scripts.example/unused' } },
                { web: { uri: 'https://finaldraft.com/source' } },
              ],
              groundingSupports: [
                { segment: { partIndex: 0 }, groundingChunkIndices: [0] },
                { segment: { partIndex: 1 }, groundingChunkIndices: [1, 1, 9, -1] },
              ],
            },
          },
          { content: { parts: [{ text: 'Acme Scripts' }] } },
        ],
      }) },
    });
    expect(observed.providerVersion).toBe('declared:gemini-3.5-flash-lite');
    expect(observed.rawResponseText).toBe('Final Draft');
    expect(observed.brandDetection.mentioned).toBe(false);
    expect(observed.citations.map((c) => c.url)).toEqual(['https://finaldraft.com/source']);
  });

  it('does not mark a retrieval-only response cited or infer a version from the requested model', async () => {
    const gemini = await executeVisibilityProbe({
      ...baseReq,
      engine: 'gemini',
      replayResponse: { format: 'json', text: JSON.stringify({
        candidates: [{
          content: { parts: [{ text: 'Neutral answer.' }] },
          groundingMetadata: { groundingChunks: [{ web: { uri: 'https://acme-scripts.example' } }] },
        }],
      }) },
    });
    expect(gemini).toMatchObject({ providerVersion: 'unknown', citations: [] });
    const claude = await executeVisibilityProbe({
      ...baseReq,
      engine: 'claude',
      apiKeys: { anthropic: 'fixture' },
      fetchImpl: async () => jsonResp({
        model: 'claude-haiku-4-5-20251001',
        usage: { input_tokens: 40, output_tokens: 20, server_tool_use: { web_search_requests: 1 } },
        content: [
          { type: 'web_search_tool_result', content: [{ url: 'https://acme-scripts.example/' }] },
          { type: 'text', text: 'Neutral answer.' },
        ],
      }),
    });
    expect(claude).toMatchObject({ providerVersion: 'claude-haiku-4-5-20251001', citations: [] });
  });

  it('records only returned versions for legacy chat completions', async () => {
    for (const engine of ['perplexity', 'grok'] as const) {
      const obs = await executeVisibilityProbe({
        ...baseReq,
        engine,
        replayResponse: { format: 'json', text: JSON.stringify({
          model: 'snapshot-fixture',
          choices: [{ message: { content: 'Answer.' } }],
          search_results: [{ url: 'https://acme-scripts.example/' }],
        }) },
      });
      expect(obs).toMatchObject({ providerVersion: 'declared:snapshot-fixture', citations: [] });
    }
  });

  it('never upgrades an imported answer to live evidence, even if the caller claims a live model', async () => {
    const observed = await executeVisibilityProbe({
      ...baseReq, engine: 'chatgpt',
      replayResponse: { text: 'https://acme-scripts.example/guide', providerVersion: 'reported-by-user', dataOrigin: 'live_observed' },
    });
    expect(observed).toMatchObject({
      providerVersion: 'declared:reported-by-user', dataOrigin: 'imported', collectionMethod: 'manual_import', costCents: 0,
    });
    expect(observed.citations[0]?.belongsToBrand).toBe(true);
    const unlabelled = await executeVisibilityProbe({
      ...baseReq, engine: 'chatgpt', replayResponse: { text: 'An answer.' },
    });
    expect(unlabelled.providerVersion).toBe('unknown');
  });

  it('keeps absent AI blocks separate from query text, organic links and other surfaces', async () => {
    const request = {
      ...baseReq, query: 'Acme Scripts https://acme-scripts.example', apiKeys: { dataforseo: 'fixture' },
    };
    const items = [
      { type: 'organic', title: 'Acme Scripts', url: 'https://acme-scripts.example' },
      { type: 'ai_overview', items: [{ text: 'Acme Scripts', references: [{ url: 'https://acme-scripts.example/ai' }] }] },
    ];
    const fetchImpl = async () => jsonResp({ status_code: 20000, cost: 0.004, tasks: [{ status_code: 20000, result: [{ items }] }] });
    await expect(executeVisibilityProbe({ ...request, engine: 'copilot', fetchImpl })).rejects.toThrow(/Bing organic/);
    const absent = await executeVisibilityProbe({ ...request, engine: 'google_ai_overviews',
      fetchImpl: async () => jsonResp({ status_code: 20000, cost: 0.002, tasks: [{ status_code: 20000, result: [{ items: items.slice(0, 1) }] }] }),
    });
    expect(absent).toMatchObject({ citations: [], providerVersion: 'unknown', brandDetection: { mentioned: false } });
    expect(absent.rawResponseText).toContain('No AI answer block');
    const answer = await executeVisibilityProbe({ ...request, engine: 'google_ai_mode', fetchImpl });
    expect(answer.rawResponseText).toBe('Acme Scripts');
    expect(answer.citations.map((c) => c.url)).toEqual(['https://acme-scripts.example/ai']);
  });

  it('rejects a failed provider task and empty model responses instead of producing negative evidence', async () => {
    await expect(executeVisibilityProbe({
      ...baseReq, engine: 'google_ai_overviews', apiKeys: { dataforseo: 'fixture' },
      fetchImpl: async () => jsonResp({ status_code: 20000, tasks: [{ status_code: 40200, result: null }] }),
    })).rejects.toThrow(ProviderUnavailableError);
    await expect(executeVisibilityProbe({
      ...baseReq, engine: 'chatgpt', apiKeys: { openai: 'fixture' }, fetchImpl: async () => jsonResp({ output: [] }),
    })).rejects.toThrow(ProviderUnavailableError);
  });
});
