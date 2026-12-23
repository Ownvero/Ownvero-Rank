# Ownvero Rank V1.0 — Commercial Demonstration & Customer Onboarding Guide

## 1. 10-Minute Commercial Demonstration Flow

1. **Start Clean or Demo Mode**:
   - For a live customer proof-of-value, sign into a production workspace and click **Add a website** (no demo fixtures).
   - For an offline sandbox walkthrough, boot locally with `OWNVERO_RANK_SEED_DEMO=true pnpm dev` and select **Ownvero Rank Demo Workspace (fictional data)** (`Harbourline Drainage (Demo)` — every seeded metric carries an explicit `Demo data` badge).
2. **URL-First Evidence-Backed Onboarding** (`Website → Review → Plan`):
   - Enter any public HTTPS website URL. Ownvero Rank fetches the homepage, `robots.txt`, and `sitemap.xml` (SSRF-protected), presenting discovered business identity, offerings, audiences, competitor candidates, starter keywords, and buyer prompts with exact source evidence.
   - Confirm or edit findings, pick a monthly BYOK budget cap, and create the workspace. Ownvero Rank automatically runs an initial technical audit, registers a weekly crawl schedule, and synthesises initial opportunities.
3. **Overview & Provenance Honesty**:
   - Review the 4 headline KPIs (AI citation rate with Wilson 95% CI, organic/technical readiness, open opportunities, attributed revenue vs compute spend), engine comparison chart, and Search Knowledge Graph.
4. **Search Intelligence (`Research`)**:
   - Demonstrate Keyword Explorer (live DataForSEO when configured, or RFC-4180 CSV import keeping unknown metrics strictly `—`), Domain Explorer, SERP & Rank Tracker, Backlinks & Content Gaps, and first-party sync (GSC, GA4, Bing Webmaster Tools, Google Business Profile).
5. **Multi-Surface AI Visibility (`Visibility`)**:
   - Inspect readiness across all 8 AI surfaces (ChatGPT, Google AI Overviews, Google AI Mode, Gemini, Perplexity, Claude, Grok, Microsoft Copilot) + organic SERP, run a live BYOK probe or paste a manual observation (`Imported`), and drill into the Raw Evidence Inspector.
6. **Technical SEO & Multi-Page Crawling (`Website`)**:
   - Run a multi-page crawl inspecting all 27+ deterministic technical & accessibility rules, robots.txt AI-crawler policies (`OAI-SearchBot`, `PerplexityBot`, `Claude-SearchBot`), orphan pages, contextual internal linking recommendations, crawl-to-crawl diffs, PageSpeed/Lighthouse metrics, and AI crawler log analysis.
7. **Opportunities → Evidence-Grounded Content → Human-Gated Publishing**:
   - In **Opportunities**, click **Generate from evidence**, update lifecycle status (`open` → `in progress` → `verified`), and hand off to **Content**.
   - In **Content**, click **Generate grounded draft** to assemble an evidence-backed brief/draft verified by the **Factual Fidelity Gate**, inspect the visual preview & line diff, and submit a version-bound approval (`409 STALE_APPROVAL` prevents silent edits after review).
   - In **Automation**, run the **Central Assistant** or any of the 6 specialists to create real persisted DB deliverables (opportunities, content drafts, approvals, or downloadable reports), inspect the **10-Stage Optimisation Lab** (0.2–0.8 ms local BM25 simulation at £0 pre-spend), and review versioned **Strategy Memory** with one-click **Rollback**.
8. **White-Label Binary PDF Reporting & Ownvero CRM Attribution (`Reports`)**:
   - Export a genuine binary `%PDF-1.4` executive report or print-ready HTML/CSV dataset branded with the agency's white-label header/footer, run an instant prospect audit, and review Ownvero CRM revenue attribution (explicitly distinguished from incremental profit).
9. **Security, BYOK Vault & Offline Perpetual License (`Settings`)**:
   - Show the AES-256-GCM BYOK vault across all 14 supported integrations with live **Test / Configure / Revoke**, Publish Connectors (WordPress REST, GitHub PR, HMAC Webhook), RBAC member management, tenant-scoped MCP API tokens, offline perpetual license verification (zero phone-home), and SHA-256 tenant backup export.

---

## 2. Customer Onboarding Checklist (Day 1)

| Step | Action | Required? |
| :--- | :--- | :--- |
| 1 | Claim owner account using `OWNVERO_RANK_BOOTSTRAP_TOKEN` and create workspace | Required |
| 2 | Onboard primary website via URL-first wizard; confirm offerings, competitors & prompts | Required |
| 3 | Review initial technical audit, robots.txt AI-bot blocks & internal linking opportunities | Core (no paid keys needed) |
| 4 | Import existing GSC / keyword / backlink CSVs or connect first-party GSC/GA4/Bing/GBP tokens | Optional (free) |
| 5 | Add BYOK keys in **Settings → Integrations** (DataForSEO for volumes/SERP/AIO; OpenAI/Perplexity/Gemini/Anthropic/xAI for direct AI probes) and click **Test** | Optional (paid BYOK) |
| 6 | Set per-project monthly budget cap (atomic reservation prevents overspend) | Recommended |
| 7 | Connect WordPress, GitHub PR, or signed CMS Webhook for approval-gated publishing & rollback | Optional |
| 8 | Configure white-label agency branding and schedule weekly executive PDF/HTML reports | Optional (Agency/Enterprise) |
| 9 | Mint a scoped `OWNVERO_RANK_API_TOKEN` for MCP agents (`apps/mcp`) if connecting external AI assistants | Optional |
| 10 | Schedule nightly `./scripts/pg-backup.sh` on self-hosted Postgres or enable Neon point-in-time recovery | Recommended |
