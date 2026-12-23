# ADR-003: Proprietary Ownvero Rank Intelligence Core & Adaptive Loop

- **Status**: Accepted
- **Date**: 2026-11-26

## Core Capabilities (`packages/intelligence`)
1. **Search Knowledge Graph**: Typed directed graph connecting `business`, `product`, `competitor`, `page`, `query`, `buyer_question`, `topic`, `citation_source`, `intervention`, and `commercial_outcome` nodes with weighted, provenance-tagged edges. Supports impact-path traversal and gap discovery.
2. **Observable Citation Failure Diagnosis**: Strictly evidence-grounded 5-stage root-cause classifier (`discovery_blocked` → `crawl_index_defect` → `retrieval_gap` → `relevance_structure_gap` → `authority_corroboration_gap` / `competitor_displacement`). Never invents inaccessible proprietary search-engine internals.
3. **Opportunity Engine**: Ranks candidate actions using a transparent, auditable composite score over commercial value (expected conversions × AOV), observed evidence strength, statistical confidence (Wilson CI width), estimated compute/API cost, implementation effort, and factual/SEO risk.
4. **Search Simulation Engine**: Deterministic local retrieval sandbox (BM25 + passage-level answer extractability + entity/citation prominence) that tests candidate content variants against baseline & competitor passages *before* spending money on live engine probes. Explicitly labels all outputs `origin: "simulated"` to distinguish from `origin: "live_observed"`.
5. **Adaptive Optimisation Engine & Strategy Memory**:
   - Synthesizes concepts from `AutoGEO` (engine-specific preference priors), `AgenticGEO` (critic-guided iterative refinement), and `MAGEO` (reusable contextual strategies — reference-only, no code copied).
   - Uses Upper Confidence Bound (UCB1) with contextual feature matching (engine × query intent × content type) to select candidate strategies from versioned **Strategy Memory**.
   - Every candidate change passes a deterministic **Factual Fidelity Gate** (rejecting fabricated statistics, unsupported claims, entity drift, or keyword stuffing) and critic evaluation before reaching human approval.
   - Controlled, reversible learning: Strategy Memory entries carry `version`, `confidence`, `sample_size`, `limitations`, `expires_at`, and `status` (`active` / `superseded` / `rolled_back`).
6. **Opt-In Benchmarking Network**: Aggregates strictly k-anonymised (`k >= 5` tenants, domain/brand identifiers stripped, differential rounding) validated strategy effectiveness priors only when a workspace explicitly opts in (`benchmark_opt_in = true`). Private deployments remain 100% isolated by default.

## Complete 10-Stage Closed Loop
`Observe → Diagnose → Select → Generate → Simulate → Validate → Approve → Execute → Measure → Learn`
Every stage writes an immutable evidence record with timestamp, model/provider version, cost, and data origin (`live_observed`, `simulated`, or `demo_seed`).
