# Ownvero Rank Repository Research & Adoption Matrix

Surveyed live via GitHub GraphQL API on 2026-11-26. All revisions are pinned to the exact default-branch commit SHA inspected.

## Decision Taxonomy
- **ADOPT**: Direct dependency or primary design/tooling authority used as shipped.
- **ADAPT**: Core algorithms, schemas, or architectural patterns ported into clean, deep Ownvero Rank TypeScript modules with full unit tests and attribution.
- **EXTRACT**: Selective reusable domain rules, checklists, or agent skill definitions distilled into Ownvero Rank's compact skill library (`skills/`).
- **REFERENCE**: Studied for conceptual, algorithmic, or benchmark insights only (never copied; especially required for experimental or unlicensed research).
- **REJECT**: Evaluated and excluded from Ownvero Rank's runtime stack due to architectural duplication, language mismatch, lock-in, or unnecessary complexity.

---

## 1. Mandatory Development Authorities

| Repository | Pinned SHA | License | Language | Decision | Engineering Rationale |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `morluto/rea` | `68e66e3c1f34` | MIT | TypeScript | **ADOPT** | Competitor UX, workflow, and public-surface reverse-engineering methodology; documented in `docs/research/REA_COMPETITOR_RESEARCH.md`. |
| `meta/astryx` | `ed0c0993ade9` | MIT | TypeScript | **ADOPT** | Single exclusive UI design system (`@astryxdesign/core@0.7.17`, `@astryxdesign/theme-stone@0.7.17`, `@astryxdesign/cli@0.7.17`). Pre-built CSS + typed React 19 primitives + `doctor` verification. |
| `heydamir/unslop` | `620163eedb35` | CC-BY-4.0 | JavaScript | **ADOPT** | Installed in `.agents/skills/unslop`. Governs Ownvero Rank's 9-pass design refinement (4px grid, stone neutral ramp, single accent, sentence case, tabular figures, quiet chrome). Attribution preserved per CC-BY-4.0. |
| `mattpocock/skills` | `6f7f7831a625` | MIT | Shell | **ADOPT** | Installed via `npx skills@latest add mattpocock/skills -a antigravity` (39 skills in `.agents/skills/`). Governs deep modules, domain modeling, TDD, code review, specs, and resumable handoffs. |

---

## 2. Primary Application Candidates (Benchmarked in ADR-001)

| Repository | Pinned SHA | License | Language | Decision | Engineering Rationale |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `Canonry/canonry` | `0b21ab58661c` | MIT | TypeScript | **ADAPT** | Strongest domain intelligence (`packages/intelligence/*`: domain matching, cause attribution, competitor pressure, persistent gaps, share-of-voice, visibility scoring) + Fastify + MCP gateway + clean contracts. SQLite-only monolith and 246KB single schema file rejected in favor of modular PostgreSQL Drizzle schemas. |
| `elmohq/elmo` | `d8dda67d28bd` | MIT | TypeScript | **ADAPT** | Best-in-class commercial infrastructure patterns: PostgreSQL + durable queue backoff/failure scheduling, AES-256-GCM secret encryption (`secrets/crypto.ts`), per-call cost metering (`usage/cost.ts`), domain categorization, and mention-judge evaluation structure. |
| `ansvisor/ansvisor` | `4936a9d2f7fd` | MIT | TypeScript | **REFERENCE** | Useful UX reference for the "Observe → Action → Approval → Measure" agent execution flow and content editor workflow; rejected as foundation due to hard Supabase + legacy Express/JS coupling. |
| `every-app/open-seo` | `6f68494e92a6` | MIT | TypeScript | **REFERENCE** | Clean pay-as-you-go DataForSEO integration and agent-skill UX; rejected as foundation due to Cloudflare Workers/every-app SDK lock-in. |
| `limelit-co/open` | `3ca4b45238f5` | Apache-2.0 | Go | **REJECT** | Excellent single-binary self-hosted ergonomics and multi-provider prompt tracking, but Go/SQLite stack diverges from Ownvero Rank's unified TypeScript + React/Astryx + PostgreSQL architecture. |

---

## 3. Specialist Infrastructure

| Repository | Pinned SHA | License | Language | Decision | Engineering Rationale |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `yaojingang/GEOInflow` | `7007a2f533e6` | MIT | TypeScript | **ADAPT** | Adapted deterministic AI crawler bot registry (GPTBot, OAI-SearchBot, ChatGPT-User, ClaudeBot, PerplexityBot, Google-Extended, Bytespider, Applebot-Extended, CCBot) and AI referral attribution parsing into `@ownvero-rank/search-infra`. |
| `aigclink/geolook` | `9492cb3a1952` | MIT | Python | **REFERENCE** | Referenced for end-to-end GEO lifecycle stages (status → diagnosis → strategy → tickets → execution → verification). |
| `cucuwang/geoptimize` | `33d7655a3329` | MIT | TypeScript | **ADAPT** | Adapted deterministic content-readiness quality gate rules (entity density, answer-first structure, heading hierarchy, factual citation presence, schema integrity, crawlability) into `@ownvero-rank/search-infra`. |
| `StJudeWasHere/seonaut` | `a67387fe63a2` | MIT | Go | **ADAPT** | Adapted canonical technical SEO issue taxonomy (18 deterministic defects: missing/duplicate titles, H1 anomalies, meta robots/noindex conflicts, canonical mismatches, broken links, redirect chains, missing alt/viewport/lang, thin content, orphan signals) into `@ownvero-rank/search-infra`. |
| `GoogleChrome/lighthouse` | `ed5eb559f5bb` | Apache-2.0 | JavaScript | **REFERENCE** | Core Web Vitals thresholds (LCP ≤2.5s, INP ≤200ms, CLS ≤0.1) and accessibility audit criteria integrated into Website Intelligence scoring; optional CLI runner supported when Chromium is provisioned. |
| `GoogleChrome/lighthouse-ci` | `947c5790b8e2` | Apache-2.0 | JavaScript | **REFERENCE** | Budget regression gate semantics incorporated into Ownvero Rank Experimentation Lab rollback guards. |
| `apify/crawlee` | `f890fa635d0e` | Apache-2.0 | TypeScript | **REFERENCE** | Polite crawling patterns (robots.txt respect, per-host rate limiting, SSRF-safe URL canonicalization, content hashing) implemented natively with lightweight fetch + Cheerio to minimize compute/memory footprint. |
| `adbar/trafilatura` | `195a969613c8` | Apache-2.0 | Python | **REFERENCE** | Main-content extraction heuristics (boilerplate stripping, metadata normalization) implemented in `workers/python-research` with stdlib-first fallback and optional `trafilatura` acceleration. |
| `oneglanse/oneglanse` | `fceb458c31e7` | MIT | TypeScript | **REFERENCE** | Referenced for consumer AI response vs API response separation and multi-engine visibility UX. |
| `iannuttall/seo` | `a96797b784d8` | Apache-2.0 | TypeScript | **ADAPT** | Adapted first-party Google Search Console / GA4 adapter contracts and agent-native CLI/MCP query ergonomics. |
| `promptfoo/promptfoo` | `485074451bd3` | MIT | TypeScript | **REFERENCE** | Deterministic assertion & red-team evaluation concepts adapted into Ownvero Rank's factual fidelity & prompt-injection resistance gates. |
| `allinurl/goaccess` | `c58b76c6e44b` | MIT | C | **REFERENCE** | Combined/CLF/Nginx/JSON server log parsing grammar adapted into `@ownvero-rank/search-infra` crawler log analyzer. |
| `google/schema-dts` | `0dc1d1f518af` | Apache-2.0 | TypeScript | **ADOPT** | Direct dependency in `@ownvero-rank/search-infra` providing typed Schema.org JSON-LD validation definitions. |

---

## 4. Advanced Intelligence & Research

| Repository | Pinned SHA | License | Language | Decision | Engineering Rationale |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GEO-optim/GEO` | `c9e985f2bc4b` | Apache-2.0 | Python | **REFERENCE** | Foundational GEO paper (`arXiv:2311.09735`): citation-weighted impression metrics (Position-Adjusted Word Count & Subjective Impression) and empirical strategy taxonomy (statistics addition, quotation addition, cite-sources, fluency). |
| `cxcscmu/AutoGEO` | `49456df23677` | MIT | Python | **REFERENCE** | Engine-specific preference learning & rule extraction (`AutoGEO` ICLR'26) informs Ownvero Rank's per-engine strategy priors without requiring immediate GPU RL fine-tuning. |
| `AIcling/agentic_geo` | `922e5f562a01` | Apache-2.0 | Python | **REFERENCE** | Content-adaptive multi-turn rewriting with critic feedback informs Ownvero Rank's Generate → Simulate → Validate loop. |
| `Wu-beining/MAGEO` | `71c0a547e7f1` | **None (Unlicensed)** | Python | **REFERENCE** | **STRICTLY REFERENCE ONLY (No license file).** Conceptual inspiration for reusable experience-to-skill Strategy Memory; zero code copied. |
| `parameterlab/c-seo-bench` | `352eba1133e2` | MIT | Python/NB | **REFERENCE** | C-SEO Bench methodology (holdout queries, controlled retrieval, anti-gaming checks, statistical significance) informs Ownvero Rank's Experimentation Lab & Search Simulation Engine. |
| `stanford-crfm/helm` | `63754d05db6f` | Apache-2.0 | Python | **REFERENCE** | Standardized multi-scenario evaluation reporting (metrics + uncertainty + provenance) informs Ownvero Rank's benchmark harness. |

---

## 5. Specialist Agent Skills (Distilled into `skills/`)

| Repository | Pinned SHA | License | Language | Decision | Engineering Rationale |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `AgriciDaniel/claude-seo` | `5d7d85ef32ad` | MIT | Python | **EXTRACT** | Extracted structured technical SEO, hreflang, schema, and local/maps audit criteria into Ownvero Rank's compact skill library. |
| `AgriciDaniel/chatgpt-seo` (`codex-seo`) | `b9dd5c8fab72` | MIT | Python | **EXTRACT** | Extracted sourced-fix-plan reporting discipline (every recommendation tied to observed evidence). |
| `Bhanunamikaze/Agentic-SEO-Skill` | `445c46c268d9` | MIT | Python | **EXTRACT** | Extracted agentic audit workflow decomposition; rejected unverified heuristic scores. |
| `coreyhaines31/marketingskills` | `2bf95edb4ebd` | MIT | JavaScript | **EXTRACT** | Extracted conversion-focused brief framing and commercial intent prioritization. |
| `aaron-he-zhu/aaron-marketing-skills` | `7a772c5587e0` | Apache-2.0 | Python | **REFERENCE** | Reviewed for breadth; rejected bloated 120-skill sprawl in favor of 10 high-signal domain skills. |
| `zubair-trabzada/geo-seo-claude` | `989cae01e8eb` | MIT | Python | **EXTRACT** | Extracted citability and brand-mention verification checklists; explicitly rejected speculative `llms.txt` ranking claims per Ownvero Rank measurement policy. |
| `Auriti-Labs/geo-optimizer-skill` | `4f428174fc07` | MIT | Python | **EXTRACT** | Extracted structured evidence reporting and crawler verification steps. |
| `TheCraigHewitt/seomachine` | `120e7b46dc07` | MIT | Python | **EXTRACT** | Extracted long-form content refresh & topical authority clustering procedures. |
| `addyosmani/agentic-seo` | `939dd486d75e` | MIT | JavaScript | **EXTRACT** | Extracted web performance + agentic discoverability checks (structured markup, semantic HTML, fast TTFB). |

---

## 6. Research Directories & Official Authorities

| Source | Pinned SHA / URL | License | Decision | Engineering Rationale |
| :--- | :--- | :--- | :--- | :--- |
| `sasateguh/awesome-ai-search-visibility` | `54fb4ede8d87` | CC0-1.0 | **REFERENCE** | Ecosystem cross-check for AI visibility providers & benchmarks. |
| `ZensInk/awesome-open-source-seo` | `31e4b94341d8` | CC0-1.0 | **REFERENCE** | Ecosystem cross-check for open-source crawlers and SERP tooling. |
| `discoveredlabs/awesome-aeo-seo-tools` | `a4b37d702601` | NOASSERTION | **REFERENCE** | Landscape survey only. |
| `RankSpotAI/awesome-seo-agent-skills` | `8ce4fc6d811b` | CC0-1.0 | **REFERENCE** | Skill taxonomy cross-check. |
| Google Search AI Optimization Guide | `developers.google.com/search/docs/fundamentals/ai-optimization-guide` | Official Docs | **REFERENCE** | Ground truth: no special AI-only meta hacks; focus on crawlability, helpful original content, structured data accuracy, and verifiable facts. |
| OpenAI Bots Documentation | `developers.openai.com/api/docs/bots` | Official Docs | **REFERENCE** | Ground truth for `OAI-SearchBot`, `GPTBot`, and `ChatGPT-User` separation in Ownvero Rank crawler log analysis. |
| Bing Webmaster Guidelines | `bing.com/webmasters/` | Official Docs | **REFERENCE** | IndexNow & Bing crawler hygiene integrated into execution checklists. |
| Aggarwal et al., GEO (2023) | `arxiv.org/abs/2311.09735` | Research | **REFERENCE** | Empirical foundation for citation/statistic/quotation strategy priors in Ownvero Rank Adaptive Optimisation Engine. |
