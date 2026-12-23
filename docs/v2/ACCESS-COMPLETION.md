# Access and recovery

## Acceptance checks

| Boundary | Pass criteria | Outside the check |
| --- | --- | --- |
| Database backup functions | Reject foreign references and duplicate identifiers. A late insert failure leaves zero partial writes. A retry leaves existing records intact. Restore pauses newly recovered schedules and connectors. | Physical database recovery |
| Owner backup and restore routes | Authenticate legacy-shaped JSON, support encrypted downloads, reject changed data, wrong key and wrong tenant, and return safe errors. | Proxy and storage configuration |
| Administrative HTTP routes | Deletion requires a recent, single-use, session-bound approval for the right actor and exact target. No API token can approve. | Independent second person review |
| Client portal | Grant access to project summaries only. Reject access to other projects, downloads, jobs and mutations. Expiry and revocation block further reads. | External recipients and delivery |

## Operating controls

### Project and workspace deletion

**VERIFIED** on disposable PostgreSQL and PGlite through [the administrative API checks](../../apps/api/src/access.test.ts). The previous project route accepted a management session with no approval. The regression now tests denial, incorrect credentials, two sessions, two resources, simultaneous deletion and the expiry of a tenant approval.

1. Sign in with an administrator or owner session for a project. Only an owner may erase a workspace. Use TLS and include the normal workspace selector and CSRF header.
2. Send `POST /api/admin/deletion-approvals` with JSON fields `resourceType` (project or tenant), `resourceId` (the exact target) and `password` (the signed-in operator's current password). Keep the returned `approvalToken` out of command history and logs.
3. Review the returned resource and expiry. To proceed, send `DELETE /api/projects/:projectId` with that `approvalToken` in the JSON body. For `DELETE /api/admin/tenant` also supply the original `confirmTenantId`. Use the same session within five minutes. Let the approval expire to cancel.
4. Stop workers and reconcile unsettled writes before erasure. A running job, failed job awaiting billing reconciliation or unresolved publication triggers HTTP 409. A project deletion leaves an audit entry. Workspace erasure also removes that workspace's audit trail. Export any required records before erasure.

**PARTIAL** for segregation of duties. This is operator reauthentication and approval by the same person. An owner may still approve their own deletion. The control covers project and tenant erasure. Revocation and narrower record removals retain their existing permission checks.

### Portable backups

**VERIFIED** in [database checks](../../packages/db/src/backup.test.ts), [API checks](../../apps/api/src/access.test.ts) and [legacy import checks](../../apps/api/src/search-performance.test.ts). Before the fix a matching SHA-256 allowed a modified upload, a foreign project reference could pass and a failed late insert left the project behind. Tests now reject each case. Recovery also exercises linked crawl audits, research snapshots, disabled connectors, schedules, a different key, an altered authentication tag and an encrypted transfer above 2 MiB. A 17 MiB fixture is refused.

* Owners can download an encrypted snapshot in Settings → Projects, license & backup, or call `GET /api/admin/backup?format=encrypted`. The original server master key is required. Store it separately and retain it securely across key rotation. Existing `GET /api/admin/backup` consumers receive the same readable JSON fields plus an HMAC. Protect readable copies with storage encryption. Use TLS at the reverse proxy.
* POST the unchanged, compact JSON to `/api/admin/restore` as the owner of the same workspace. The portable request limit is 16 MiB. The server preflights export size within a repeatable-read snapshot and checks the encoded payload. Allow this size at the proxy only for the owner restore endpoint. Larger workspaces require a PostgreSQL backup. Unsigned historical backups require independent verification and a trusted offline operator using the database library. Never expose that library directly as a network endpoint.
* Restore fills missing records. Existing primary keys stay intact after ownership checks. Duplicate identifiers within the bundle, conflicting parents and unique-key collisions abort the transaction. New schedules and connectors remain disabled. Review credentials, destinations and schedules before enabling them. Review superseded approvals again. Reconcile interrupted publication and rollback claims against the actual destination.
* **PARTIAL** for disaster recovery. The portable snapshot excludes accounts, memberships, credentials, client codes, deletion grants, queued jobs and worker state. User-specific saved views require existing user identities. Verify outstanding cost reservations against the accounting records. A complete instance recovery requires a separate PostgreSQL backup, original keys, an isolated restore rehearsal and outbound controls before reconnecting workers.

### Client reporting

**VERIFIED** at the API boundary on PostgreSQL. [Access tests](../../apps/api/src/access.test.ts) use separate codes for two projects and verify grants cannot authorize workspace, job, backup, report download, account, or mutation routes. Revoking one leaves the other working until expiry. Access rows are tied to the issuing membership and rechecked against the issuer's current management role.

1. Select the correct website. Under Settings → Members & RBAC, enter a private label, choose an expiry and create a client code. The browser shows the code once. The server stores a SHA-256 digest.
2. Send the report address `/?client=report` and the code separately through approved channels. Anyone holding the code can read this single report. Never put it in a URL. The browser sends it only in the Authorization header and keeps it out of browser storage.
3. The report shows adjacent 30-day observation counts and page readiness from the existing portfolio query. Fictional projects use demo evidence. Other projects use live observations. Empty measures have a dash. Brand name and footer come from workspace branding. Revenue values, job history, individual answers and other clients are excluded.
4. Review last use or revoke the code in the same tab. Access expires after 1–30 days. Expiry or revocation prevents further reads. An already delivered report can be copied and its browser view stays visible until closed or timed out.

**PARTIAL** for agency permissions. Existing workspace roles still cover every project in that workspace. Keep unrelated clients in separate tenants for staff access and learning isolation. The client report is a narrower read-only channel. Identity-verified client accounts, project-specific staff write roles and automatic report delivery remain **MISSING**. No code or report was sent externally.

Run `python3 scripts/client-report-check.py` after the local QA bootstrap with the same `OWNVERO_RANK_WEB_URL`, `AXE_PATH`, `CHROME_PATH` and `OWNVERO_RANK_SCREENSHOT_DIR` as the other browser checks. The script uses a disposable demo project and revokes its own grant.

### Workspace staff

**VERIFIED** on disposable PostgreSQL in [the read-only account test](../../apps/api/src/access.test.ts). The viewer receives summaries with restricted answer text, connector settings, job payloads, approval snapshots and customer references withheld. Other staff email addresses and token names stay private. Only managers can retrieve older revenue files containing customer references. Fresh CSV and XLSX exports share the same role-aware row construction. The regression exercises CSV generation, listing and download. Other project data, including individual event values and landing URLs, remains visible to workspace members. Use the client report for external readers.

### Browser evidence

**VERIFIED** on a disposable local PostgreSQL instance with seeded fictional data in Chromium. Created a code in [Members](evidence/access/client-manager.png), opened the matching website report in fresh contexts at [1440 pixels](evidence/access/client-light-1440.png) and [390 pixels](evidence/access/client-dark-390.png), then revoked the code and verified the [blocked view](evidence/access/client-revoked.png). The first dark-mode check flagged contrast on the themed canvas. Using the Astryx Card surface and shortening the narrow column label resolved the issue. The [repeat run](evidence/access/client-checks.json) found no horizontal overflow, page errors or automated axe violations in these four states. This run does not establish manual assistive technology conformance or coverage of other browsers.
