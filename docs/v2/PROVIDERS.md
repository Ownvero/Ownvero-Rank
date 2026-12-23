# Visibility provider evidence

For current qualification and invoice handling, see [Provider controls](PROVIDER-COMPLETION.md). The following review covers the earlier baseline.

Reviewed 12 December 2026. The [adapter tests](../../packages/ai-visibility/src/provider-adapters.test.ts) exercise synthetic HTTP responses. No paid probes were sent. Account access, tool support, response formats and invoices remain unverified on live accounts. A provider API response describes that API at capture time. It cannot establish what a signed-in consumer saw.

## What an observation records

The [registry](../../packages/ai-visibility/src/provider-registry.ts) stores the returned `model` or Gemini `modelVersion` in `providerVersion`. A provider can return a family alias, so only a returned snapshot ID identifies a specific snapshot. Missing and invalid values and SERP captures use `unknown`. Replays cannot claim live origin. A supplied replay version carries the prefix `declared:`. Older rows may contain a pricing key. There is no backfill. Separate historical cohorts by origin, engine and returned version, and exclude unknown versions from model-specific comparisons.

| Surface | Evidence counted by the adapter |
| --- | --- |
| OpenAI Responses | [URL citations on message text](https://developers.openai.com/api/docs/guides/tools-web-search). Search actions may list additional pages. |
| Anthropic Messages | Citations on answer text blocks. [Web search results](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool) alone do not count. |
| Gemini | The selected candidate’s [grounding supports](https://ai.google.dev/api/generate-content) must link visible text to a web chunk. |
| Perplexity and Grok legacy responses | Explicit citation arrays. Search result lists alone do not count. |
| DataForSEO | References from matching AI answer blocks, including nested [Google AI Mode](https://docs.dataforseo.com/v3/serp/google/ai_mode/live/advanced/) references. Organic requests retain ranked links separately by engine. The [Bing organic contract](https://docs.dataforseo.com/v3/serp/bing/organic/live/advanced/) does not establish Copilot coverage. |

Generated prose links cannot establish a live citation. Imported and simulated answers keep text-based extraction. Retrieval-only URLs are discarded because there is no separate retrieval record. Citation counts can therefore fall relative to historical runs. A valid SERP without an AI block records that absence. An empty model answer or failed SERP task raises an error.

## Release risks for paid collection

This change leaves requested models and [cost estimates](../../packages/contracts/src/cost.ts) unchanged. The figures below are USD per million input and output text tokens at standard rates. Existing estimates can differ from charges. Treat these migrations as open before expanding paid collection.

| Existing request | Provider guidance and budget impact |
| --- | --- |
| Claude 3.5 Haiku | [Retired 19 February 2026](https://platform.claude.com/docs/en/about-claude/model-deprecations). The replacement `claude-haiku-4-5-20251001` [costs $1 and $5](https://platform.claude.com/docs/en/about-claude/pricing) against the registry’s $0.80 and $4. The request permits three searches at $0.01 each while the estimate assumes one. Cap searches or reserve all three and reconcile reported usage. |
| Gemini 2.5 Flash | [Automatic routing to Gemini 3.5 Flash Lite](https://ai.google.dev/gemini-api/docs/deprecations) began 1 December 2026. [Pricing](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite) is $0.30 and $2.50 including thinking tokens against the registry’s $0.15 and $0.60. Grounding costs $14 per 1,000 billable queries beyond the allowance. One request can generate multiple queries. |
| GPT-4.1 mini | [Shutdown scheduled for 14 January 2027](https://developers.openai.com/api/docs/deprecations). OpenAI recommends `gpt-6-luna`. Verify search support and add token and tool charges before migration. |
| Sonar Chat Completions | [Perplexity’s migration guide](https://docs.perplexity.ai/docs/agent-api/migrate-from-sonar/overview) describes phased conversion after 27 September 2026. Validate Agent API output items, citations and billable tools before switching. |
| Grok 3 mini | The [xAI catalogue](https://docs.x.ai/developers/models) does not verify the legacy search parameters. Confirm a supported model, search contract and rates together. |

Before changing a paid default, add the corresponding tariff, reserve for bounded token and tool use, then reconcile against provider usage including billable failures. Unknown tariff keys currently estimate zero. Keep those keys out of paid routing.

## Local verification

Run `pnpm --filter @ownvero-rank/ai-visibility typecheck` and `pnpm exec vitest run packages/ai-visibility apps/api/src/api.test.ts apps/api/src/outcomes.test.ts`. The local run passed 31 tests, including nine adapter cases. These checks cover parsing, API integration and comparison safeguards. They cannot validate provider availability or actual cost.
