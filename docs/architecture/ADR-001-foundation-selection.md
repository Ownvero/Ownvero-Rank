# ADR-001: Application Foundation & Architecture Selection

- **Status**: Accepted
- **Date**: 2026-11-26
- **Owner**: Lead Architect (Ownvero Rank)

## Context
Ownvero Rank requires a single, unified, commercially deployable SEO, GEO, AEO, and Search Intelligence platform built in modular TypeScript with React 19 + Astryx, PostgreSQL for concurrent workloads, MCP support, and an isolated Python worker for specialist research.

Five open-source candidates were benchmarked directly from source:
1. `Canonry/canonry` (`0b21ab58661c`, MIT)
2. `elmohq/elmo` (`d8dda67d28bd`, MIT)
3. `ansvisor/ansvisor` (`4936a9d2f7fd`, MIT)
4. `every-app/open-seo` (`6f68494e92a6`, MIT)
5. `limelit-co/open` (`3ca4b45238f5`, Apache-2.0)

## Benchmark Findings

| Criterion | Canonry | Elmo | Ansvisor | OpenSEO | Limelit |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Stack | Fastify + React/Vite + Drizzle SQLite | TanStack Start + Drizzle PG + pg-boss | Next.js + Express + Supabase | TanStack Start + Cloudflare Workers | Go + SQLite |
| Pure Analytics Engine | **Strongest** (`packages/intelligence`: 40 typed modules) | Good (`mention-judge`, `citations`) | Basic | DataForSEO wrapper | Basic |
| Commercial PG / Multi-tenancy | SQLite-only (single 246KB schema) | **Strongest** (`pg`, `pg-boss`, secrets, usage, entitlements) | Supabase-coupled | Cloudflare D1/DO | SQLite-only |
| Design System Compatibility | Radix + Redux + custom CSS (requires full UI rewrite for Astryx) | Base UI + Tailwind | Radix + Supabase UI | Base UI | Embedded HTML |
| MCP & Integrations | Fastify + MCP gateway + 20 integrations | MCP + OpenAPI | MCP + Composio | MCP + skills | Go MCP SDK |

## Decision
**Synthesize a clean, purpose-built Ownvero Rank TypeScript monorepo** that:
1. **Adapts Canonry's proven domain architecture** (Fastify REST API, typed contracts package, pure functional intelligence modules for domain matching, cause attribution, competitor pressure, share-of-voice, and MCP server).
2. **Adapts Elmo's proven commercial persistence & resilience patterns** (PostgreSQL via Drizzle ORM with PGlite parity for zero-config local/CI, durable job queue with exponential backoff and crash recovery, AES-256-GCM encrypted secret vault, and transparent per-operation cost metering).
3. **Builds the entire frontend exclusively on Meta's Astryx (`@astryxdesign/core` + `@astryxdesign/theme-stone`)** refined with Damir Sokolovsky's **Unslop** discipline — avoiding carrying legacy Radix/Tailwind/Redux bloat from any upstream template.
4. **Owns the proprietary Ownvero Rank Intelligence Core** (`@ownvero-rank/intelligence`: Search Knowledge Graph, 5-stage Citation Failure Diagnosis, Opportunity Engine, Retrieval Simulation Engine, Adaptive Optimisation Loop, Strategy Memory, Benchmarking Network).

## Consequences
- Zero incompatible licenses (100% MIT / Apache-2.0 runtime dependencies; CC-BY-4.0 attribution for Unslop skill; unlicensed research strictly reference-only).
- Clean unidirectional package DAG (`contracts → db/jobs/search-infra/ai-visibility → intelligence → content-execution → api/mcp/web`).
- Single PostgreSQL schema shared across production (`node-postgres`) and local/test (`@electric-sql/pglite`).
