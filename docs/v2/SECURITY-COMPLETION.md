# Ownvero Rank V2 security decision

14 December 2026 · [Original findings](security_best_practices_report.md) · [Acceptance criteria D1–D3, D6 and D8](COMPLETION.md)

**Release decision · PARTIAL.** Continue internal evaluation with disposable data. Keep live publication, unattended paid work and commercial distribution on hold. Local tests support the controls below. They cannot establish customer consent, recipient identity, infrastructure policy, provider invoices or distribution rights.

## High-priority controls

| Finding | What the evidence supports | Residual risk and operating decision |
| --- | --- | --- |
| 01 · Publication and recovery | **VERIFIED** in [six API cases](../../apps/api/src/publication-guard.test.ts) and [receipt fixtures](../../packages/content-execution/src/receipts.test.ts). A separate dispatch binds the approved version, evidence, destination and project. Ambiguous writes stay locked. An owner can retire an uncertain claim after confirming the original state, without replaying the request. | **PARTIAL** for recovery. A webhook receipt or a pull request shows submission only. WordPress rollback restores a local body as a draft. Require independent verification of downstream state and a crash rehearsal between remote acceptance and local commit. |
| 02 · Credential destinations | **VERIFIED** for [project and destination selection](../../apps/api/src/credential-scope.test.ts) and [guarded requests](../../packages/search-infra/src/safe-http.test.ts). Publishing keys require a project and destination. Each guarded HTTPS request uses a fresh socket, checks resolved addresses, rejects redirects and limits bodies and time. | **EXTERNALLY BLOCKED** for ownership, production DNS, TLS and network egress tests. Verify destinations independently, constrain outbound traffic and rotate legacy publishing keys before enabling them. [Migration and rollback procedure](CONNECTOR-COMPLETION.md). |
| 03 · Erasure | **VERIFIED** for exact target, current membership, password re-entry, session binding, expiry, pending charge protection and one successful deletion under concurrent requests. See [administrative tests](../../apps/api/src/access.test.ts) and [erasure transaction](../../apps/api/src/deletion.ts). | **PARTIAL** for separation of duties. The same operator can approve and execute within five minutes. Freeze new work and reconcile external effects first. Retain required audit records separately before workspace erasure removes its own trail. |
| 03 · Restore | **VERIFIED** for authenticated network restore, tenant ownership, duplicate rejection, linked records, rollback on late failure and the 16 MiB portable limit. [Database cases](../../packages/db/src/backup.test.ts) and [API checks](../../apps/api/src/access.test.ts) cover complementary boundaries. | **PARTIAL** for disaster recovery. Settings exports encrypted copies. The compatibility API also offers readable, authenticated JSON. Protect it in transit and at rest. Recovery fills gaps, preserves existing rows and disables newly restored connectors and schedules. Keep a separate PostgreSQL backup and original master key. |
| 04 · Client sharing | **VERIFIED** for a [single-report grant](../../apps/api/src/client-portal.ts). The API tests use two projects, deny general workspace access and check expiry and revocation. [Browser evidence](ACCESS-COMPLETION.md) covers manager issuance, two fresh browser contexts and denied reuse. | **PARTIAL** for agency use. A code is transferable. Revocation stops new reads but cannot recall delivered data. Workspace roles cover every project, including event values and bulk data. **MISSING** for identity-verified client accounts and project-limited staff roles. |

**Client boundary.** Use a separate workspace per unrelated client, including separate defaults and memberships. The [workspace switch](../../apps/web/src/App.tsx) clears the previous project view and discards stale loads. The [API](../../apps/api/src/auth.ts) independently resolves the session or tenant-bound token. Within a workspace, strategy history is shared. The [network benchmark](../../apps/api/src/app.ts) treats any opted-in project as tenant participation and applies a minimum contributor threshold to aggregate priors. Keep that option off without tenant-wide consent. A contributor threshold alone cannot establish privacy.

**Deletion and billing.** A failed provider operation can still incur a charge. The first regression run showed that a failed job under review could disappear during project deletion. The corrected transaction returns HTTP 409 for the affected project and its entire workspace. The owner can settle the hold against an invoice, then retry with an unexpired approval. Deleting an unaffected sibling project remains possible. A 409 leaves the approval unconsumed. Stop all workers and new submissions before erasure.

## Remaining controls

| Finding | Evidence and release condition |
| --- | --- |
| 05 · Credentials and spend | **VERIFIED** in [credential](../../apps/api/src/credential-scope.test.ts), [queue](../../packages/jobs/src/jobs.test.ts) and [billing tests](../../apps/api/src/hardening.test.ts). Project overrides are separately rotatable. Removing one restores the workspace default. Uncertain paid executions retain the reservation for owner review. **PARTIAL** for actual cost. Keep supplier-side caps. Compare estimates, failed requests and successful usage against account invoices. **MISSING** for automatic OAuth renewal. [Provider limits](PROVIDER-COMPLETION.md). |
| 06 · Crawl containment | **VERIFIED** for common host spacing, resumed claims, cancellation, stale-worker exclusion and atomic settlement in [local worker tests](../../apps/api/src/crawl-jobs.test.ts). **PARTIAL** at scale. The 100,000-page result measures staged database work. Cancellation cannot recall a dispatched request. Domain selection alone cannot grant crawl permission. **MISSING** for rendered-browser containment and subrequest policy. Keep rendering disabled. [Scope and limits](CRAWL-COMPLETION.md). |
| 07 · Duplicate operations | **VERIFIED** for [changed probes](../../apps/api/src/api.test.ts), [different seeds and projects](../../apps/api/src/hardening.test.ts) and [crawl parameters](../../apps/api/src/crawl-jobs.test.ts). Retest every new execution parameter and job type. A local deduplication key gives no assurance of exactly one remote side effect after a lost response. |
| 08 · Downloads | **VERIFIED** for role-based suppression of customer references on the [CSV and archive paths](../../apps/api/src/access.test.ts) and tenant-scoped [snapshot workbooks](../../apps/api/src/snapshots.test.ts). The [XLSX writer](../../apps/api/src/workbook.ts) uses explicit string cells and enforces row and text limits. **PARTIAL** for per-project data rights and spreadsheet behaviour across locales and re-saves. Keep bulk export inside authorised workspaces. |
| 09 · Browser and imported material | **VERIFIED** for cookie write checks, role enforcement, revocation and bootstrap locks in [API cases](../../apps/api/src/api.test.ts). **PARTIAL** for untrusted uploads and previews. Verify the static application's content security policy on the serving edge independently of API headers. Review proxy upload ceilings and sensitive logging. Never let imported instructions authorise a payment, publication or deletion. |
| 10 · Commercial release | **EXTERNALLY BLOCKED** pending written clearance for the shipped assets, dependencies and notices, plus provider-specific storage, sharing and white-label rights. A signed local licence verifies a product entitlement only. |

## Verification scope

* **VERIFIED** in the local integration run started at `8e4ee31`. The PostgreSQL API command passed 91 tests in 16 files. The database and queue command passed 16 tests in five files, including the concurrent migration check. These counts cover their respective runs before the dependency update and the added check on pending charges.
* **VERIFIED** for the billing and erasure correction in `91f1a21`. All seven [access tests](../../apps/api/src/access.test.ts) passed on disposable PostgreSQL and again on PGlite. The new test uses the durable queue to reserve a synthetic charge, fail the job, verify both deletion blocks and settle the hold through the owner API. It generates no provider traffic.
* **VERIFIED** for the production dependency advisory snapshot. The earlier audit returned one critical, three high and five moderate advisories. Revision `fdea211` updates Zod and pins cross-spawn, minimatch and css-what. The replacement audit reported zero advisories across 289 dependencies. The audited lockfile SHA-256 was `4d9ab999c8238768831c0cfe7a13d847113fff625ca7c2b84a3dd2c35f41129e`. Repeat the audit against the shipping lockfile. This result excludes development dependencies, container packages and infrastructure.
* **EXTERNALLY BLOCKED** for authorised end-to-end production evidence. No live CMS write, production credential, supplier charge or customer property was needed for the local checks. Before deployment, test permitted staging targets, network restrictions, interrupted publication recovery, billing settlement, isolated database recovery and tenant access with the exact release artifact.

---

## Ownvero Rank V2.1 Security & Governance Addendum (15 December 2026)

Commits `0dc0745`, `72c7e4a`, `8e475c9`, and `1fb7c0f` close the remaining local software security gaps recorded in V2.0 (`apps/api/src/governance.test.ts`, `apps/api/src/access.test.ts`, `apps/api/src/search-intelligence-v21.test.ts`, `apps/api/src/agency-v21.test.ts` — verified on both PostgreSQL 16.16 and PGlite):

- **Project-Scoped Staff & Named Client Isolation (Finding 04)**: Added the `'client'` role and `project_memberships` (`0015_v21_scale_and_governance`), enforced across all project-scoped API routes, `/api/projects`, `/api/portfolio`, `/api/portfolio/search`, `/api/reports/:reportId/download`, programmatic API tokens (`apps/api/src/auth.ts`, `packages/db/src/auth.ts`), and MCP server tools (`apps/mcp/src/index.ts`).
- **Global Emergency Suspension & Separation of Duties (Finding 03 & Area 13)**: Added `POST /api/admin/emergency-suspend` (pauses schedules, cancels queued jobs, locks all external/paid/crawl/publish routes with HTTP 423, and fails closed in `runClaimedJob`) and owner-only `POST /api/admin/emergency-resume`, plus optional two-person cosign (`POST /api/admin/deletion-approvals/cosign`) for project and workspace deletions.
- **Serving-Edge CSP & Body Limits (Finding 09)**: Hardened `deploy/nginx.conf` with strict `Content-Security-Policy` (`default-src 'self'; frame-ancestors 'none'; object-src 'none'`), preserved security headers inside `location /assets/`, `server_tokens off`, global `client_max_body_size 2m`, and `16m` scoped strictly to `location = /api/admin/restore`.
- **OAuth Renewal & Zero-Dependency Audit (Finding 05)**: Added single-flight encrypted OAuth 2.0 `refresh_token` renewal (`packages/search-infra/src/oauth-renewal.ts`, `POST /api/projects/:projectId/integrations/:provider/refresh-oauth`). Production dependency audit (`pnpm audit --prod`) remains at **0 known vulnerabilities** with unchanged lockfile SHA-256 `4d9ab999c8238768831c0cfe7a13d847113fff625ca7c2b84a3dd2c35f41129e`.
- **Still EXTERNALLY BLOCKED**: Production egress verification, live CMS destination rollback against customer sites, third-party penetration testing, OS container CVE scanning, and commercial legal clearance (Finding 10).


---

## V2.1 final release addendum (15 December 2026)

This addendum supersedes the 15 December note above that listed OS container scanning as externally blocked. Scans now run locally. Evidence is under [`evidence/v21/supply-chain`](evidence/v21/supply-chain/) and [`evidence/v21/install`](evidence/v21/install/).

### Defects found and fixed in this pass

| Defect | Impact before the fix | Fix and proof |
| --- | --- | --- |
| **Sibling integration SSRF** | Ownvero CRM, Ownvero Leads and Ownvero Automate dispatch used plain `fetch` against operator-supplied endpoints. An admin-configured URL, or DNS that changed after configuration, could reach internal addresses such as cloud metadata, and could send signed bodies over plain HTTP. | `a34e848`. Every non-test sibling request uses the guarded HTTPS client, which pins the address checked at connect time. Internal, plain-HTTP and credential-bearing URLs return 400 before any delivery. Covered by [four SSRF and rebinding cases](../../packages/content-execution/src/sibling-ssrf.test.ts) and by API assertions in [final-workflows-v21.test.ts](../../apps/api/src/final-workflows-v21.test.ts). |
| **Project scope on routes keyed by resource ID** | Routes such as `/api/approvals/:approvalId/decide` carry no `:projectId`, so the project check skipped them. A project-scoped analyst or token could decide another project's approval, cancel its jobs or schedules, or read tenant-wide audit logs. | `5f85f49`. A global guard resolves each resource's project and applies the caller's per-project role. Workspace-wide controls are refused to scoped accounts. [Three cases](../../apps/api/src/project-scope-guard.test.ts) failed before the guard and pass after it. |
| **MCP scope had no automated test** | Scope enforcement in `apps/mcp/src/index.ts` rested on code review alone. | `75d4594`. [The MCP test](../../apps/mcp/src/mcp-scope.test.ts) runs the real server over stdio. A scoped token sees only its own project, is refused for the other, and stops on revocation. The test fails when the check is removed. |
| **Unrestorable backups** (availability) | Any dump of a 0015–0017 database failed to restore, because a function behind an index called `signal_page_key` unqualified under pg_dump's empty `search_path`. | `97c214f`. Migration `0018_restore_safe_citation_keys`, plus [a test](../../packages/db/src/migrations.pg.test.ts) that rebuilds every expression index under an empty `search_path`. The full [restore rehearsal](evidence/v21/install/rehearsal-amd64/rehearsal.log) passes. |
| **Container base images** | The runtime image carried 311 known vulnerabilities, all from Debian 12 and the unused npm CLI. The web image used end-of-life Alpine 3.21 / nginx 1.27 and ran its master process as root. | `1dac8ec`. The runtime uses `node:22-alpine` with npm, npx, corepack and yarn removed. The web image uses nginx 1.30 and runs as `nginx`. The API, worker and web all run without root. |

### Controls re-verified

| Control | Evidence | Status |
| --- | --- | --- |
| Project-scoped staff, clients, API tokens, reports and exports | [governance.test.ts](../../apps/api/src/governance.test.ts) (scoped staff and named clients across API, portfolio, reports and tokens), [project-scope-guard.test.ts](../../apps/api/src/project-scope-guard.test.ts), [mcp-scope.test.ts](../../apps/mcp/src/mcp-scope.test.ts) | **VERIFIED** locally |
| Jobs and schedules belong to one project | Resource-ID guard cases for jobs, schedules and automation tasks | **VERIFIED** locally |
| Revocation and suspension | Token and session revocation in the MCP and API tests. Emergency suspension blocks dispatch, schedules and workers with HTTP 423 ([governance.test.ts](../../apps/api/src/governance.test.ts)). | **VERIFIED** locally |
| OAuth 2.0 PKCE | S256 challenge, state replay rejected (409), callback exchange, renewal and revocation ([final-workflows-v21.test.ts](../../apps/api/src/final-workflows-v21.test.ts)) against a local token endpoint. | **VERIFIED** locally. **EXTERNALLY BLOCKED** against Google and other real providers. |
| Crawler SSRF and DNS rebinding | Literal private addresses, hostnames that rebind at connect time, mixed answers and per-hop redirect checks ([safe-http.test.ts](../../packages/search-infra/src/safe-http.test.ts)). Robots, port and sitemap scope before any socket opens ([crawl-policy.test.ts](../../packages/search-infra/src/crawl-policy.test.ts)). | **VERIFIED** locally. Production egress rules remain **EXTERNALLY BLOCKED**. |
| CSRF on cookie sessions | A cookie-authenticated write without `x-requested-with: signal` is refused (403) through nginx in the [production smoke](evidence/v21/install/smoke-setup.json). | **VERIFIED** |
| One-time owner bootstrap | A wrong token gets 403, a second bootstrap gets 409, and setup closes after the first owner, on both architectures. | **VERIFIED** |

### Supply-chain results

Tools: Trivy 0.77.0 (DB of 15 December 2026), Syft 1.57.2, gitleaks 8.30.1 and `pnpm audit`. All ran locally in containers. The lockfile hash after the Vitest update is `d14a65fdfe87165890b4d0a78d99c2fb6c686aad5b1ae019d82b6f101b752100`.

| Target | Vulnerabilities | Secrets | Misconfigurations |
| --- | --- | --- | --- |
| `signal-runtime` amd64 and arm64 (Alpine 3.25) | 0 | 0 | 0 |
| `signal-web` amd64 and arm64 (Alpine 3.24, nginx 1.30.9), as shipped in the kit built from `e985bbf` | 0. The kit built from `6aa7447` had 3 HIGH and 1 MEDIUM: BusyBox CVE-2026-140044 (busybox, busybox-binsh, ssl_client 1.37.0-r31) and zlib CVE-2026-4738 (1.3.2-r1). The image now applies Alpine updates at build time: busybox 1.37.0-r32, zlib 1.4-r0. | 0 | 0 |
| Repository (lockfile and Dockerfile) | 0 | 0 | 0 |
| `pnpm audit --prod` (286 packages) | 0 | — | — |
| `pnpm audit` including development (550 packages) | 0 after Vitest 3.2.7 → 4.1.12. Before the update: 2 critical and 3 moderate, all in the test runner (tinypool, @vitest/mocker). | — | — |
| gitleaks, 110 commits and working tree | — | 4 matches, all false positives: an Ownvero Automate idempotency key (a SHA-256 digest), two fixed queue deduplication keys and an unsigned display label in historical seed data. No credential found. | — |

The image rows describe the images in the delivered kit, scanned from the archives after installation ([reports](evidence/v21/supply-chain/), [image IDs](evidence/v21/install/kit-rc2/kit-images.txt)). Trivy's database was downloaded at 04:25 UTC on 15 December 2026. **No known vulnerability is outstanding in the release images.** New advisories appear daily, so rescan before any wider distribution. The build-time `apk upgrade` uses the optional `build_ca` secret only for proxied builds; the shipped trust store matches the base image's 118 certificates, and nothing is left in `/tmp`.

### Findings still open

* **Offline licence v1 keys are forgeable (commercial blocker).** Ed25519 `SIG-PERP-V2-*` keys verify offline against `SIGNAL_LICENSE_PUBLIC_KEY`. Legacy `SIG-PERP-<tier>-<customer>-<6 hex>` keys are still accepted. Their checksum is an FNV-1a hash with a constant that ships in the source, so anyone with the source archive can produce a valid v1 key for any tier. This affects licence enforcement, not tenant data, but it must close before commercial distribution. The recommended fix is to stop accepting v1 keys after migrating any issued keys to V2. That is a product decision, so acceptance was not changed. The backward-compatible transition is prepared in [LICENSE-TRANSITION.md](LICENSE-TRANSITION.md): offline issuing of V2 replacement keys from the sales register (`scripts/license-transition.ts`, rehearsed), a customer switch-over during which v1 keeps working, and the proposed retirement change awaiting founder approval.
* The Ed25519 public key must be configured explicitly. Without it, a V2 key degrades to Starter and the API states the reason.
* Still **EXTERNALLY BLOCKED**: production egress and TLS policy, live CMS rollback against customer destinations, a deployed Ownvero CRM, Ownvero Leads or Ownvero Automate endpoint, native ARM64 hardware, third-party penetration testing and legal clearance for distribution ([licence register](LICENSE-REGISTER.md)).
