# Founder acceptance checklist

14 December 2026, updated 15 December 2026 for V2.1 · [V2.1 testing guide](FOUNDER-TESTING-GUIDE.md) · [V2.1 operations](OPERATIONS-V2.1.md) · [Release decision](../../RELEASE_DECISION.md) · [V2 setup and recovery](INTERNAL-TESTING.md) · [Known limits](COMPLETION.md)

**Decision pending.** No founder signature or commercial approval is implied. Record the revision, archive digest, architecture, browser, operator, date and outcome for each check. Keep private recordings, secrets and client data out of Git. Mark a check VERIFIED only after reproducing it. Use PARTIAL for narrower evidence, MISSING for absent behaviour and EXTERNALLY BLOCKED where independent authority or infrastructure is needed.

## First session with disposable evidence

- [ ] **Install and ownership.** Verify the package checksum and architecture. Start a new installation. Expect four healthy services, 18 migration records for V2.1 (14 for V2), a one-time owner claim and no fictional tenants in production. Check a second owner claim is unavailable. Restart without changing the project name or master key.
- [ ] **Onboard a business.** Use pasted, redacted HTML for a fictional site, confirm the domain, objective, language, market and facts, then revisit the project. Expect unknown volume, traffic and revenue to remain unavailable. Check the workspace and project in each deep link.
- [ ] **Investigate a change.** In Research import a permitted [daily query and landing-page CSV](SEARCH-PERFORMANCE.md). Reimport the same rows. Verify stable totals, date boundaries, weighted CTR, query evidence, the landing-page link and the portfolio total. Check short histories have no outlook. Review the four holdouts on a sufficiently long fixture.
- [ ] **Verify a repair.** Compare pasted HTML snapshots for one exact URL. Start a page review. Verify that the original audit alone cannot close the repair. Change the relevant element, repeat the audit and inspect both records. The static review cannot certify JavaScript behaviour.
- [ ] **Check answer evidence.** Import a permitted recorded answer. Inspect the prompt, engine, collection method, supplied model identity, answer, citations, market and date. Confirm that it cannot enter live-only metrics. Review a missing citation without assuming a change will win inclusion.
- [ ] **Review a broken link.** Use the fixture below, inspect the HTTP status and select **Start review**. Confirm an immediate verification is refused. Only then add the later complete snapshot. Choose **Verify latest inventory**, refresh and inspect both records.
- [ ] **Separate missing observations from losses.** Compare a sample with a complete link inventory. Expect no inferred loss. Import one local point with an empty rank. Verify exclusion from observed ranks. Compare a product feed with a page in another currency. Expect a currency conflict without an invented exchange rate.
- [ ] **Edit safely.** Generate a brief, inspect its evidence, save two revisions, compare, restore and reload. Assign an editor, enter review and publication dates and inspect the calendar on a phone. Confirm that a date alone cannot send content. Review sources and reject a disposable local proposal. Do not dispatch it.
- [ ] **Control access.** Switch between two workspaces and try the first workspace's record from the second. Check denial. Issue one temporary client code, open it in an isolated browser profile, check aggregate-only access and revoke it. A fresh read must fail. Staff with workspace access can see all its projects.
- [ ] **Reconcile reporting.** Select imported or live evidence and compare PDF and HTML totals with matching all-time evidence. Check the action list includes its own origins. Export CSV and XLSX. Inspect record IDs, dates, provenance and text beginning with an equals sign. Verify a different workspace cannot download the report.
- [ ] **Check spending and recovery.** With no key, confirm paid operations fail closed. Use the integration tests for unknown prices, unsettled billing, duplicate approvals, lost leases and recovery. Verify a failed charge awaiting review prevents erasure. Restore a full PostgreSQL backup into another empty database and compare records. Confirm the old version can use a separate pre-upgrade copy.
- [ ] **Assess usability.** Compare the eleven [before](evidence/completion/before/) and [after](evidence/completion/after/) screens, open keyboard search, restore a saved view, navigate Back, switch appearance and repeat on tablet and phone. Check error, empty, loading, read-only and expired-code states with a screen reader. Log the exact route and steps for each failure.

### Local inventory fixture

Use only in the disposable workspace. This example represents a fictional test input. It makes no claim about a real website or backlink. Choose **Research → Inventories → Backlink history**. Set the source to Fictional fixture, scope to Founder review, date to 4 February 2025 and mark the fixture complete. Import the following text.

```csv
source_url,target_url,anchor,rel,http_status
https://ref.example/path,https://target.example/service,=SUM(1),nofollow,404
```

Start the review, then use 5 February 2025 and change only the final field to 200. The formula-like anchor must remain literal text in the workbook. A later 2xx response verifies the observed target status for this pair. It cannot prove who changed the target or whether a search engine counted the link.

## V2.1 additions

Follow the [V2.1 testing guide](FOUNDER-TESTING-GUIDE.md) for where each item is and what correct looks like.

- [ ] **One-command install.** `bash install.sh` from the release kit verifies checksums, loads the images for this CPU and reaches four healthy services. Running it again into the same directory is refused.
- [ ] **Large page inventories.** A cold Pages request shows *Preparing the page inventory* instead of waiting. After new evidence the table stays visible while it updates, and totals match the evidence.
- [ ] **V2.1 workspaces.** KPI boards, rank history and cannibalisation, authority and outreach, facts and surfaces, local listings and reviews, rendered crawl, product catalogue, editorial review, action closure, report templates and agency profitability each load, save and reload, with no invented values.
- [ ] **Optional products stay off.** Connected products show *Not connected yet* until configured. An internal or plain-HTTP endpoint is refused. No delivery is attempted without a configured secret.
- [ ] **Project-scoped access.** An analyst limited to one project cannot read or act on another project's approvals, jobs, schedules, reports or exports, nor through an API token or the MCP server.
- [ ] **Backup, restore and rollback.** Back up, restore into a new project and verify. Upgrade a V2 copy and roll it back from the pre-upgrade dump, as in the [operations guide](OPERATIONS-V2.1.md).
- [ ] **Crash recovery.** Kill the worker process. It restarts, becomes healthy and processes new work.

## Independent gates before broader use

- [ ] **Data owner** confirms customer authorisation, retention, export, redistribution and source rights for each integration.
- [ ] **Finance owner** approves new USD limits, reconciles previous counters and verifies provider receipts against a capped authorised test invoice.
- [ ] **Operations owner** runs `scripts/release-rehearsal.sh` on native ARM64 hardware (only emulation was available) and approves network egress rules, a sustained large-site workload, recovery of real encrypted credentials and a production-like restore rehearsal.
- [ ] **Security owner** reviews project-level permissions, client identities, suspension, rendering isolation, publication crash recovery, audit retention and remaining findings in the [security decision](SECURITY-COMPLETION.md).
- [ ] **Product owner** reviews the capability gaps and paid competitor comparisons using equivalent authorised inputs. **Legal owner** clears licensing, branding, provider terms and redistribution before any distribution.

Record a dated decision with scope and outstanding exceptions. No unchecked gate should be reported as passed.
