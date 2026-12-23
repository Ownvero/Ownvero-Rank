# Ownvero Rank V2 security review

Read the [14 December security follow-up](SECURITY-COMPLETION.md) for remediations, evidence and unresolved controls.

12 December 2026 · Source review through `7e4b2e0` with follow-up on `5bf5a92` · [Verification ledger](LEDGER.md)

## Executive summary

**Hold production external writes and commercial distribution.** Local approval decisions and external publication now use separate, version-bound transitions. The reviewed path denied duplicate dispatch, a substituted target, altered rollback instructions and stale revisions in local tests. The remaining high risks concern outbound credential protection, destructive actions, backup integrity and recovery after uncertain writes. Client-specific access within a shared agency tenant also needs explicit policy and enforcement.

This is a focused defensive review of the TypeScript Fastify API, PostgreSQL access, worker and React/Vite frontend. It includes the approval changes in `0cebd14` and `7e4b2e0`. Source references use repository-relative paths and line numbers at that snapshot. No production host, customer data, live provider account or CMS was exercised. No assurance is given for infrastructure, every dependency or legal compliance.

## High priority

### 01 · External publication and rollback — mitigated, recovery incomplete

**Finding.** The earlier publish handler accepted an executed approval again, allowed a different connector or evidence, and could write a new status against a changed document. Rollback relied on mutable local state. These conditions could duplicate or misdirect writes.

**Controls.** `apps/api/src/app.ts:1166–1259` serializes local decisions and records an audit event in the transaction. Approval returns `published: false`. In `apps/api/src/completion-routes.ts:135–149, 1013–1087, 1214–1338`, an HMAC binds the approval ID, tenant, project, document version, title, current and previous bodies, evidence and connector configuration. The server rechecks `content:approve`, state, project, credential scope and the enabled connector. It commits a claim before dispatch, blocks concurrent edits and verifies signed rollback metadata. Only a confirmed response permits the matching local transition.

**Residual risk and test.** A lost response produces `verification_required` with a generic error. A crash can leave `publishing` or `rolling_back` pending. Reconcile the remote record before any further write. Add an audited recovery action and test process termination between remote acceptance and local commit. A webhook acknowledgement or opened pull request alone cannot prove a public page changed. Old unsigned approvals and approvals invalidated by master-key rotation need fresh review. Previously issued unsigned receipts require manual reconciliation.

### 02 · Outbound connector destinations — open

**Finding.** HTTPS and redirect rejection protect configurable WordPress and webhook destinations. Their transport still uses `fetch` in `packages/content-execution/src/connectors.ts:83–119, 235–258, 290–303, 338–356`. The crawler’s connection-time address check in `packages/search-infra/src/safe-http.ts:48–92` applies to its GET client only. A reviewed URL alone cannot ensure a public destination at connection time or prove that the site should receive a workspace credential.

**Action.** Restrict publishing egress to verified destinations, bind credentials to those destinations and enforce address checks at connection time for every read and write. Test target changes, mixed DNS results, redirects, response size and timeout limits using controlled fixtures. Confirm network policy independently. See [OWASP SSRF prevention](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).

### 03 · Administrative deletion and restore — open

**Finding.** `apps/api/src/app.ts:1726–1766` checks permissions and scope. Tenant deletion requires `confirmTenantId`, while project deletion relies on the caller’s management role. Neither path records a prior approval for the destructive action. `packages/db/src/backup.ts:69–124, 147–232` excludes vault rows and checks the bundle checksum and row tenant IDs. The checksum cannot authenticate origin. Individual inserts use `onConflictDoNothing()` without an encompassing transaction or complete ownership checks on referenced projects. A failed restore may leave partial state. The backup includes document and approval history, reports and schedules.

**Action.** Require an explicit, recent, resource-bound approval before removal. Encrypt backups in transit and storage, authenticate bundles, validate parent relationships and restore atomically. Reconfirm schedules before resuming work. Test invalid references, mid-restore failure, duplicate rows, interrupted claims and larger backups against the API body limit in `apps/api/src/app.ts:125–129`.

### 04 · Agency access and sensitive project data — open before sharing

**Finding.** Session membership, token binding and role checks are enforced in `apps/api/src/auth.ts:77–80, 125–158`. Portfolio aggregation scopes by tenant and evidence source in `apps/api/src/portfolio.ts:11–55`. The workspace overview in `apps/api/src/app.ts:466–534, 601–614` returns entire approval rows, observations, connector configurations and revenue to readers. The current access boundary is the workspace. Project selection alone provides no client-level separation within it.

**Action.** Keep unrelated clients in separate tenants. Before sharing an agency tenant, enforce project grants and return only role-appropriate evidence, history, connector fields and export data. Keep credentials and signed URLs out of user-entered configurations and evidence. Verify list, detail, download, job and mutation routes with two clients and multiple roles. See [OWASP authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html).

## Medium priority

### 05 · Credential and cost boundaries — partial

`packages/db/src/crypto.ts:13–44` protects secrets with AES-256-GCM. `apps/api/src/app.ts:1658–1701` masks retrieval and accepts a project ID, but the upsert key is tenant, provider and key name. General provider resolution in `apps/api/src/job-runtime.ts:32–57` and `apps/api/src/completion-routes.ts:159–175` is workspace-wide. The new publication path separately rejects credentials assigned to another project. Clarify workspace defaults, enforce project-specific key selection and test rotation, revocation and cross-project denial. Budget reservations in `packages/jobs/src/queue.ts:89–102` protect the estimated amount. The one-search estimate cannot bound multi-search invoices. Reconcile failures, retries and actual usage before broadening paid access. See [provider review](PROVIDERS.md).

### 06 · Crawl containment and worker retries — partial

`packages/search-infra/src/site-crawler.ts:403–517` checks origin, robots rules, redirect destinations, timing and response limits. `apps/api/src/job-runtime.ts:180–213, 341–365` limits queued crawls to 25 pages and checkpoints to 2 MiB. `packages/jobs/src/queue.ts:158–169` verifies tenant, project, worker, attempt and lease expiry before persistence. Cancellation cannot retract an already dispatched request. Spacing is per job and the seed may be any permitted public origin. There is no rendered-browser containment claim. Test shared host budgets and cancellation under simultaneous workers before raising limits. Require separate isolation and subrequest controls before enabling browser rendering.

### 07 · Duplicate job responses — mitigated

`packages/jobs/src/queue.ts:78–86` deduplicates by tenant and caller key. The initial review found that a caller could reuse a key across operations or projects. Commit `5bf5a92` adds scope and parameter checks before returning stored data in `apps/api/src/app.ts:778–801` and `apps/api/src/metered-execution.ts:62–69`. The tests in `api.test.ts` and `hardening.test.ts` reject changed probes, different seeds and other projects with HTTP 409. The overview, crawl and probe responses strip checkpoint state. Apply the same checks to future operations, including any new inputs that change the downstream request.

### 08 · Export handling — partial

`apps/api/src/research-grid.ts:71–94, 119–134` quotes cells, neutralizes formula prefixes, streams in 500-row batches, audits requests and sends `private, no-store`. Readers can export full matching sets. At the review snapshot the older CSV helper escaped delimiters only. The subsequent fix in `5bf5a92` at `packages/content-execution/src/reporting.ts:6–24` applies the same formula-prefix policy to report cells and headers. Verify downloaded files in supported spreadsheets across locales and after save/reopen. Restrict bulk exports by project and data rights. See [OWASP CSV injection guidance](https://community.owasp.org/attacks/CSV_Injection).

### 09 · Browser and untrusted content — partial

`apps/api/src/auth.ts:93–101, 141–149` sets HttpOnly and SameSite Strict and requires a custom header on cookie-authenticated writes. `apps/api/src/vercel.ts:13–33` requires PostgreSQL, master key, secure cookies and protected bootstrap. `packages/db/src/client.ts:75–79` rejects production PGlite fallback. `scripts/build-vercel.mjs:34–48` configures framing and MIME protections. Confirm the static shell’s content security policy at the edge independently of API Helmet settings. Test an authenticated HTML report preview with untrusted text. `packages/contracts/src/security.ts:106–150` filters known instruction patterns and `apps/api/src/workforce-runtime.ts:325–359` logs flagged prompts. Pattern matching is incomplete. Keep external actions behind independent authorization and exercise untrusted text across imports, reports and agent actions. See [OWASP session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).

## Commercial release gate

**10 · BLOCKED.** The [upstream commercial licence review, lines 3–24](https://github.com/Ownvero/Ownvero-Rank/blob/c8752c8/COMMERCIAL-LICENCE-AUDIT.md#L3-L24) records no release clearance for its candidate. Reconcile shipped assets, packages, notices and permissions against the exact release artifact. Obtain account-specific decisions on data storage, export and white-label rights before distribution. An offline product key cannot establish those rights.

## Verification

**CONTRACT VERIFIED.** API typechecking passed. The focused run passed 35 API tests with PGlite across `api`, `completion`, `content-revisions`, `publication-guard`, `portfolio`, `research-grid` and `crawl-jobs` in `apps/api/src/*.test.ts`. The [four publication cases](../../apps/api/src/publication-guard.test.ts#L76-L144) use injected HTTP responses. No remote writes occurred.

**SIMULATED.** All eight [crawl policy cases](../../packages/search-infra/src/crawl-policy.test.ts) passed on rerun. The sandbox initially denied one temporary loopback listener. Worker recovery uses simulated pages. These checks do not establish production network controls, real connector behaviour or recovery from every crash boundary.
