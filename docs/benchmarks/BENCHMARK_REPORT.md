# Ownvero Rank Measured Quantitative Benchmark Report

Measured on `2026-12-15T00:28:36.312Z` via `pnpm test:benchmarks` (`scripts/run-benchmarks.ts`).

## 1. Primary Quantitative Acceptance Suite

| Benchmark | Target | Measured Result | Coverage / Recall | Runtime | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Brand Detection (50 labelled cases: 25 TP / 25 hard negatives) | ≥ 98% precision | **100% precision** (F1 100%) | 100% recall / 100% coverage | 41.8 ms | PASS |
| Citation Extraction (40 labelled grounded outputs) | ≥ 98% accuracy | **100% exact accuracy** (100% precision) | 100% recall / 100% coverage | 9.29 ms | PASS |
| Seeded Technical SEO & A11y Defect Detection (27 seeded classes + clean control) | ≥ 95% detection | **100% detection** (27/27, 0 FP on clean page) | 100% coverage | 175.52 ms (6.05 ms/page) | PASS |
| Adaptive Contextual UCB1 vs Fixed-Rule Strategy (48 synthetic rounds) | Outperform fixed baseline | **+14.37 lift (0.26 lift/£)** vs fixed +8.61 (0.09 lift/£) | Synthetic deterministic reward model (distinct from live customer outcomes) | < 5 ms | PASS |
| Local Retrieval Simulation Throughput (100 candidate runs) | Deterministic, £0 pre-spend | **0.13 ms/simulation** | 100% offline deterministic | 12.92 ms total | PASS (£0 vs ~$1.80 paid LLM eval) |

## 2. Independent Held-Out Generalisation Suite (`verveacoustics.example`)

Disjoint fictional domain never referenced in unit tests or detector rules:

| Held-Out Benchmark | Target | Measured Result | Status |
| :--- | :--- | :--- | :--- |
| Held-Out Brand Detection (20 cases: 10 TP / 10 hard negatives) | ≥ 98% precision | **100% precision**, 90% recall (F1 94.74%) | PASS |
| Held-Out Citation Extraction (20 grounded cases) | ≥ 98% accuracy | **100% exact accuracy** (20/20) | PASS |
| Held-Out Technical SEO Defects (10 fixtures + clean control) | ≥ 95% detection, 0 FP | **100% detection** (10/10, 0 FP) | PASS |

## 3. Accessible Competitor Workflow & Cost Comparison

> Note: Paid third-party SaaS accounts (Ahrefs, Semrush, Profound, Peec AI, Scrunch) are not directly automated or bypassed here; figures below reflect publicly documented pricing/workflows alongside Ownvero Rank's locally measured execution metrics.

| Capability / Workflow | Ownvero Rank (Measured) | Ahrefs / Semrush (Public Docs) | Profound / Peec AI / Scrunch (Public Docs) |
| :--- | :--- | :--- | :--- |
| Core navigation & task depth | 9-section IA; ≤ 3 clicks to research, crawl, brief, or PDF export; URL-addressable state | Multi-product suites with 20+ sub-tools; steep seat/project tiers | AI visibility monitoring focus; limited technical crawl & CMS publishing |
| Technical page auditing speed | **6.05 ms/page** (27 deterministic rules + Lighthouse PSI adapter) | Cloud crawler (credit-metered per crawl) | Limited or absent full multi-page technical SEO auditing |
| Pre-publish content & citation simulation | **0.13 ms/run at £0** (BM25 + extractability + Factual Fidelity Gate) | Paid content add-on credits | Not offered with deterministic factual gate & version-bound approvals |
| AI Visibility surfaces & provenance | 8 engines with explicit `live_observed` / `imported` / `demo_seed` / `simulated` badges; unknown metrics stay blank | Emerging AI add-ons (extra monthly fee) | Paid SaaS monitoring tiers ($99–$499+/mo); opaque sampling |
| Publishing & rollback safety | WordPress, GitHub PR, HMAC Webhook with `409 STALE_APPROVAL` version guard & rollback | Export/copy only or external plugins | Recommendations only; no approval-gated PR/WordPress execution |
| Ownership & operating cost | Self-hostable Docker/Vercel + BYOK atomic budget caps + offline perpetual license (zero phone-home) | Recurring per-seat SaaS subscription | Recurring SaaS subscription |

## 4. Detailed Confusion Matrices & Compute Efficiency
```json
{
  "measuredAt": "2026-12-15T00:28:36.312Z",
  "brand": {
    "totalCases": 50,
    "tp": 25,
    "fp": 0,
    "tn": 25,
    "fn": 0,
    "precisionPct": 100,
    "recallPct": 100,
    "f1Pct": 100,
    "coveragePct": 100,
    "elapsedMs": 41.8,
    "targetMet": true
  },
  "citation": {
    "totalCases": 40,
    "exactMatches": 40,
    "accuracyPct": 100,
    "precisionPct": 100,
    "recallPct": 100,
    "coveragePct": 100,
    "elapsedMs": 9.29,
    "targetMet": true
  },
  "technical": {
    "totalSeededDefects": 27,
    "detected": 27,
    "detectionRatePct": 100,
    "cleanPageFalsePositives": 0,
    "coveragePct": 100,
    "elapsedMs": 175.52,
    "msPerPage": 6.05,
    "targetMet": true
  },
  "simulation": {
    "iterations": 100,
    "elapsedMs": 12.92,
    "msPerSimulation": 0.13,
    "localCostCents": 0,
    "equivalentPaidLlmEvalCostCents": 180
  },
  "adaptive": {
    "rounds": 48,
    "adaptiveCumulativeLift": 14.37,
    "fixedRuleCumulativeLift": 8.61,
    "adaptiveAvgCostCents": 115,
    "fixedRuleAvgCostCents": 210,
    "adaptiveLiftPerPound": 0.26,
    "fixedRuleLiftPerPound": 0.085,
    "adaptiveOutperformedFixed": true,
    "finalStrategyWeights": [
      {
        "strategyKey": "answer_first_pricing_table",
        "trials": 34,
        "avgLift": 0.286,
        "confidence": 0.97
      },
      {
        "strategyKey": "verifiable_statistics_citations",
        "trials": 2,
        "avgLift": 0.15,
        "confidence": 0.5
      },
      {
        "strategyKey": "validated_service_offer_schema",
        "trials": 18,
        "avgLift": 0.291,
        "confidence": 0.97
      },
      {
        "strategyKey": "entity_disambiguation_corroboration",
        "trials": 2,
        "avgLift": 0.15,
        "confidence": 0.5
      }
    ],
    "isSyntheticBenchmark": true
  },
  "heldOut": {
    "domain": "verveacoustics.example",
    "brand": {
      "cases": 20,
      "precisionPct": 100,
      "recallPct": 90,
      "f1Pct": 94.74,
      "targetMet": true
    },
    "citation": {
      "cases": 20,
      "exactMatches": 20,
      "accuracyPct": 100,
      "targetMet": true
    },
    "technical": {
      "seededDefects": 10,
      "detected": 10,
      "detectionRatePct": 100,
      "cleanPageFalsePositives": 0,
      "targetMet": true
    }
  },
  "allTargetsMet": true
}
```
