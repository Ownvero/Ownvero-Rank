# Ownvero Rank V2.1 requirements register

15 December 2026 · Branch `completion/ownvero-rank-v2.1` · [Release decision](RELEASE_DECISION.md) · [Resume ledger](RESUME.md)

Each requirement of the V2.1 final completion brief carries one status:

* **VERIFIED**: reproduced in this pass, with the evidence linked.
* **PARTIAL**: works, but the evidence is narrower than the requirement.
* **MISSING**: not built.
* **EXTERNALLY BLOCKED**: needs hardware, accounts, people or authority this environment lacks.

"Local" means a disposable installation on the verification host: Linux 6.18 x86-64, 4 vCPU Intel Xeon @ 2.10 GHz, 15.7 GiB RAM, PostgreSQL 16.15, Node 22, Docker 29.9.3. Revisions are on `completion/ownvero-rank-v2.1`.

## 1. Integrations

| Requirement | Status | Evidence |
| --- | --- | --- |
| Fix the Ownvero Automate delegation defect | **VERIFIED** | `d5261fc`. The payload now matches the repository's real contract (signed `POST /api/webhook`, `type:'run'` body). [Schema acceptance](docs/v2/evidence/v21/integrations/workforce-os-schema-verification.json); [old payload rejected](docs/v2/evidence/v21/integrations/workforce-os-schema-old-payload-rejected.json) |
| Ownvero CRM integration (optional) | **VERIFIED** locally / **EXTERNALLY BLOCKED** live | Signature scheme and attribution models matched to `Ownvero/Ownvero-CRM@0e6318a6` ([final-workflows-v21.test.ts](apps/api/src/final-workflows-v21.test.ts)). No deployed Ownvero CRM was available. |
| Ownvero Leads integration (optional) | **VERIFIED** locally / **EXTERNALLY BLOCKED** live | The CSV export is accepted by Ownvero Leads's import rules ([verification](docs/v2/evidence/v21/integrations/ownvero-leads-csv-import-verification.json)). |
| Integrations stay optional, fail closed and are SSRF-safe | **VERIFIED** | Not-connected states in the UI. `a34e848` guarded HTTPS with rebinding tests ([sibling-ssrf.test.ts](packages/content-execution/src/sibling-ssrf.test.ts)). |
| Reference repositories read-only, with no mandatory runtime dependency | **VERIFIED** | [REFERENCE-REPOSITORIES.md](docs/v2/REFERENCE-REPOSITORIES.md): eight clones, pinned, with clean working trees |

## 2. UI wiring for every V2.1 API

| Requirement | Status | Evidence |
| --- | --- | --- |
| Every V2.1 API reachable from the UI with deep links | **VERIFIED** | `d927379`. Panels mounted in Overview, Research, Visibility, Website, Pages, Content, Opportunities, Reports and Settings. Section, tab and panel state live in the URL. |
| Loading, empty, error, disabled and permission-denied states | **VERIFIED** | `LoadState` and `useAction` in [V21Shared.tsx](apps/web/src/components/V21Shared.tsx) map 403, 409 not-configured and 423 suspended. These were exercised in [v21-ui-check](docs/v2/evidence/v21/ui/v21-ui-check.json). |
| Saved filters | **PARTIAL** | Saved views and URL filters from V2 apply to the V2.1 sections. The individual V2.1 panels add no saved-filter presets of their own. |
| Light and dark, responsive, keyboard and focus | **VERIFIED** | Screenshots at 1440, 768 and 390 px plus dark mode in [evidence/v21/ui](docs/v2/evidence/v21/ui/). Keyboard checks in the V2.1 and Pages journeys. No horizontal overflow. |
| Ownvero Rank identity and Astryx standards | **VERIFIED** | Astryx Doctor 0 warnings and 0 failures on the built bundle (26 pass) and the source (24 pass) ([built](docs/v2/evidence/v21/checks/astryx-doctor-built-final.txt), [source](docs/v2/evidence/v21/checks/astryx-doctor-source-final.txt)) |

## 3. Performance

| Requirement | Status | Evidence |
| --- | --- | --- |
| A cold snapshot (about 12 s before) never blocks a request | **VERIFIED** | `cd39648`. A cold request answers 202 in 612 ms with `freshness: building`. Background build with advisory locks, tenant-scoped keys, and stale results bounded by `maxStaleSeconds`. |
| Exact parity during a rebuild | **VERIFIED** | 52 of 56 requests during a rebuild were served stale, with exact old and new counts ([pages-100k-nonblocking.json](docs/v2/evidence/v21/pages-100k-nonblocking.json); [scheduler tests](apps/api/src/page-snapshot-scheduler.test.ts)) |
| Standard views p95 < 1 s | **VERIFIED** locally | Attention p95 7.5 ms; during a rebuild p95 387 ms ([PERFORMANCE-COMPLETION.md](docs/v2/PERFORMANCE-COMPLETION.md)) |
| Complex filtered views p95 < 2 s | **VERIFIED** locally | Filtered p95 190 ms; filtered export p95 197 ms |
| Page evidence p95 < 2 s | **VERIFIED** locally | Detail p95 12.2 ms |
| 100k URLs, 100k keywords, 1M observations, with hardware, configuration and samples reported | **VERIFIED** locally | [inventory-100k-1m.json](docs/v2/evidence/v21/inventory-100k-1m.json): grid p95 15.8 ms, portfolio p95 140 ms; the 1M load took 26.4 s |
| Production hardware and multi-user load | **EXTERNALLY BLOCKED** | Only one shared host was available. No sustained mixed-tenant load test was run. |

## 4. Security and governance

| Requirement | Status | Evidence |
| --- | --- | --- |
| Project scope for staff and clients | **VERIFIED** | [governance.test.ts](apps/api/src/governance.test.ts); `5f85f49` closes resource-ID routes ([project-scope-guard.test.ts](apps/api/src/project-scope-guard.test.ts)) |
| Project scope for API tokens and MCP | **VERIFIED** | Token cases in governance tests. `75d4594` runs the real MCP server ([mcp-scope.test.ts](apps/mcp/src/mcp-scope.test.ts)). |
| Project scope for reports, exports and jobs | **VERIFIED** | Report download and export cases. The guard covers jobs, schedules, tasks, templates and generated reports. |
| Revocation and suspension | **VERIFIED** | Token revocation stops the next MCP call. Emergency suspension returns 423 across dispatch, schedules and workers. |
| OAuth PKCE | **VERIFIED** locally / **EXTERNALLY BLOCKED** with real providers | S256, state replay 409, exchange, renewal and revocation in [final-workflows-v21.test.ts](apps/api/src/final-workflows-v21.test.ts) |
| Crawler SSRF and DNS-rebinding tests | **VERIFIED** | [safe-http.test.ts](packages/search-infra/src/safe-http.test.ts), [crawl-policy.test.ts](packages/search-infra/src/crawl-policy.test.ts), [sibling-ssrf.test.ts](packages/content-execution/src/sibling-ssrf.test.ts) |
| Trivy scan of application and images | **VERIFIED** | All four RC2 release images have 0 findings, scanned as delivered in the kit. The web image's BusyBox and zlib findings were fixed by applying Alpine updates at build time. Repository: 0. [Supply-chain evidence](docs/v2/evidence/v21/supply-chain/) |
| Syft SBOMs | **VERIFIED** | SPDX and CycloneDX for the source and for all four images |
| Dependency review | **VERIFIED** | `pnpm audit`: 0 production and 0 development advisories after the Vitest update |
| Secrets review | **VERIFIED** | gitleaks over 110 commits and the working tree: 4 matches, all triaged false positives |
| Licence review | **PARTIAL** | [LICENSE-REGISTER.md](docs/v2/LICENSE-REGISTER.md). All production npm licences are permissive. Draft notices, the dependency inventory and the copyleft source manifest with a draft offer are in [docs/legal](docs/legal/README.md), awaiting legal review. The Ownvero Rank licence is **MISSING**. The source bundle is **EXTERNALLY BLOCKED**. |
| Licence keys cannot be forged | **PARTIAL** | Ed25519 V2 keys are sound. Legacy v1 checksum keys can be forged from the source ([security record](docs/v2/SECURITY-COMPLETION.md#findings-still-open)). A backward-compatible [transition](docs/v2/LICENSE-TRANSITION.md) is prepared and rehearsed. Retiring v1 awaits founder approval. |
| Independent penetration test | **EXTERNALLY BLOCKED** | — |

## 5. Final verification

| Requirement | Status | Evidence |
| --- | --- | --- |
| Unit and PostgreSQL integration tests | **VERIFIED** | 248 of 248 on PostgreSQL 16 ([log](docs/v2/evidence/v21/checks/full-suite-pg-restore-fix.txt)), plus the 2 MCP tests added in `75d4594`. On PGlite, PostgreSQL-only cases skip. |
| Migrations | **VERIFIED** | Fresh install to 0018. Upgrade 0014 → 0018 run twice (the second run applies nothing). Tampering is detected. |
| Builds and typecheck | **VERIFIED** | All workspace packages typecheck. The web, API and four image builds succeed. |
| Browser journeys including new V2.1 end-to-end | **VERIFIED** | e2e 12/12, V2 11/11, V2.1 11/11, Pages at three widths, 0 console or page errors ([log](docs/v2/evidence/v21/checks/browser-journeys-final.txt)). All page requests went to 127.0.0.1 ([host audit](docs/v2/evidence/v21/checks/browser-external-host-audit.txt)). |
| Astryx Doctor with zero warnings | **VERIFIED** | See section 2 |
| axe-core | **VERIFIED** | 0 violations on 10 V2.1 surfaces, including dark mode |
| Manual accessibility (screen reader) | **EXTERNALLY BLOCKED** | Needs a person with assistive technology. It is on the founder checklist. |
| Desktop, tablet and mobile layouts; error states | **VERIFIED** | See section 2 |
| Worker recovery | **VERIFIED** | SIGKILL of the worker and the API. Both restarted healthy and processed new work ([recovery log](docs/v2/evidence/v21/install/recovery.log)). |

## 6. Installation

| Requirement | Status | Evidence |
| --- | --- | --- |
| Linux AMD64 package | **VERIFIED** | Native build. Fresh install 13/13. |
| Linux ARM64 package | **PARTIAL** | Built and fully rehearsed under QEMU emulation, with every container reporting aarch64 ([arm64 evidence](docs/v2/evidence/v21/install/arm64-fresh/)). **Native ARM64 is EXTERNALLY BLOCKED.** |
| Fresh install with a clean database | **VERIFIED** | One-time bootstrap. A wrong token gets 403 and a second claim 409. No sample data in production. |
| Upgrade through 0017, idempotent | **VERIFIED** | From the V2 baseline `06bad11` (0014) to 0018 on both architectures ([amd64](docs/v2/evidence/v21/install/rehearsal-amd64/), [arm64](docs/v2/evidence/v21/install/rehearsal-arm64/)) |
| Backup and restore | **VERIFIED** | After `97c214f`. Before it, every 0015–0017 dump failed to restore. |
| Recovery from a failed restore | **VERIFIED** | Tampered and late-failing dumps left 0 tables. The good dump then restored. |
| Rollback | **VERIFIED** | The pre-upgrade dump restored and ran on the V2 images |
| Health checks, non-root containers, volumes | **VERIFIED** | The API, worker and web run as `node` and `nginx`. All four health checks pass. Data persists across stop and start. |
| Offline licensing | **VERIFIED** for Ed25519 keys | Verified locally with no network call. See the v1 finding in section 4. |
| Documentation | **VERIFIED** | [OPERATIONS-V2.1.md](docs/v2/OPERATIONS-V2.1.md) |

## 7. Deliverables

| Deliverable | Status | Location |
| --- | --- | --- |
| Source archive, AMD64 and ARM64 image archives, install script, `SHA256SUMS` | **VERIFIED** (RC2 from `e985bbf`, install-tested as delivered) | [Checksums](docs/v2/release/SHA256SUMS), [handover](docs/v2/release/README.md), [evidence](docs/v2/evidence/v21/install/kit-rc2/) |
| Durable private download location | **VERIFIED** | Private repository [Ownvero/Seo-Signal-Releases](https://github.com/Ownvero/Seo-Signal-Releases), `v2.1.0-rc2/`. A fresh clone reassembled to the exact checksummed kit ([STORAGE.md](docs/v2/release/STORAGE.md)). GitHub releases are refused for this session (HTTP 403), and public publication is out of scope. |
| Upgrade, backup, restore and rollback guides | **VERIFIED** | [OPERATIONS-V2.1.md](docs/v2/OPERATIONS-V2.1.md) |
| Founder testing guide and acceptance checklist | **VERIFIED** | [FOUNDER-TESTING-GUIDE.md](docs/v2/FOUNDER-TESTING-GUIDE.md), [FOUNDER-ACCEPTANCE.md](docs/v2/FOUNDER-ACCEPTANCE.md) |
| Screenshots, raw evidence, scan reports, SBOMs, licence register | **VERIFIED** | [docs/v2/evidence/v21](docs/v2/evidence/v21/), [LICENSE-REGISTER.md](docs/v2/LICENSE-REGISTER.md) |
| Requirements register, release decision, resume ledger | **VERIFIED** | This file, [RELEASE_DECISION.md](RELEASE_DECISION.md), [RESUME.md](RESUME.md) |

## Carried from V2 and unchanged by V2.1

These stay as recorded in [COMPLETION.md](docs/v2/COMPLETION.md) and [SECURITY-COMPLETION.md](docs/v2/SECURITY-COMPLETION.md):

* **EXTERNALLY BLOCKED**: live paid provider accounts and invoices, authorised customer properties (GSC, GA4, GBP and CMS destinations), production egress, and legal clearance for distribution.
* **PARTIAL**: separation of duties for erasure (optional dual approval exists), and rendered-browser containment at production scale.
