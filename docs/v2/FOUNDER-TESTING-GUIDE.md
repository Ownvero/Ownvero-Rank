# Ownvero Rank V2.1 founder testing guide

15 December 2026 · [Operations guide](OPERATIONS-V2.1.md) · [Acceptance checklist](FOUNDER-ACCEPTANCE.md) · [Release decision](../../RELEASE_DECISION.md)

This guide takes you through Ownvero Rank V2.1 in about two hours on a disposable installation. It tells you where each V2.1 capability is, what a correct result looks like and what Ownvero Rank deliberately will not do. Record each result in the [acceptance checklist](FOUNDER-ACCEPTANCE.md).

**Ground rules for this test.** Use fictional or approved data. Do not enter live supplier keys, customer credentials or real contact details. Do not connect a real CMS destination. Ownvero Rank never invents volume, rankings, traffic, authority or revenue. Where no evidence exists, it shows *unavailable* or an empty state. Count any invented number as a defect.

## 1. Install (10 minutes)

1. Put the release kit in an empty directory and run `bash install.sh`. It ends with the address and next steps.
2. Copy `ownvero-rank-v2.1/.env` to protected storage.
3. Open <http://127.0.0.1:5173>, choose **Set up Ownvero Rank**, enter the bootstrap token from `.env` and create your owner account.
4. Expected: four healthy services (`docker compose … ps`), 18 migration records ending at `0018_restore_safe_citation_keys`, and an empty workspace with no sample data.

## 2. Core journeys from V2

Run the V2 checklist items first: onboarding from pasted HTML, a search-performance CSV import, a page repair review, answer evidence, editing and access control. The V2.1 changes below build on them.

## 3. V2.1 capabilities and where to find them

| Area | Where | What to try | What correct looks like |
| --- | --- | --- | --- |
| KPI boards and margins | **Overview → KPI boards & margins** | Build an executive KPI board. Open *Portfolio intelligence*. | Every tile cites its evidence. Metrics without data show as unavailable, never zero. |
| Rank history and cannibalisation | **Research → Rank history & cannibalisation** | Record ranks by device and location. Review a cannibalisation pair. | A canonicalised pair is not flagged. Unobserved points show `—`. |
| Authority and outreach | **Research → Authority & outreach** | Run *Link intersect*, review *Digital PR prospects*, open the *Backlink graph*. | Prospects need human approval. Nothing is sent automatically. |
| AI answer facts | **Visibility → Facts & surfaces** | Compare an answer with approved facts. Open *Prompt-clustered visibility* and *Answer surfaces*. | Contradictions quote the source sentence. Confidence intervals widen with few prompts. *Retrieved only* citations are excluded from the displayed rate. |
| Local | **Visibility → Local listings & reviews** | Add a NAP listing (directory is required). Draft a review reply, then change the source review. | A stale draft is blocked when its source review changes. |
| Rendered crawl and architecture | **Website → Rendered crawl & architecture** | Run a rendered page check on a fictional page. | Without a Chromium binary on the server, the check reports that rendering is unavailable. It must not show a fabricated result. |
| Product catalogue | **Website → Product catalogue** | Reconcile a fictional feed with a page in another currency. | Currency conflicts are flagged without inventing an exchange rate. |
| Pages at scale | **Pages** | Open the inventory on a project with evidence, then import more evidence. | A cold start shows *Preparing the page inventory*. A refresh keeps the table visible with *Updating with new evidence*. Totals always match the evidence. |
| Editorial review | **Content → Review & scheduling** | Comment on a version, resolve it and schedule an approved dispatch. | Comments stay bound to the version they were made on. A date alone cannot publish. |
| Action closure | **Opportunities** → *Verify completed actions* | Move an action through in progress, awaiting approval and executed. | Verification needs new evidence. Marking an action executed does not verify it. |
| Report templates and agency | **Reports** → *Report templates*, *Agency profitability* | Save a template, generate PDF and HTML, record billing and a work log. | The report is labelled *archived*: Ownvero Rank does not claim delivery. Profitability uses only entered amounts. |
| Connected products | **Settings → Connected products & OAuth** | Look at Ownvero CRM, Ownvero Automate, OAuth connections and delivery receipts without configuring them. | Each shows *Not connected yet*. Nothing is sent until an endpoint and secret are configured. Internal or plain-HTTP endpoints are refused. |
| Project-scoped access | **Settings → Members & RBAC** | Invite an analyst limited to one project, sign in as them in a private window, and try a second project's link. | The second project is refused, including its approvals, jobs and reports. |
| Emergency suspension | **Automation → Emergency suspend** | Suspend the workspace, try to queue a crawl, then resume. | While suspended, paid, crawl and publish actions return *Workspace is suspended*. |

Check each surface once in dark mode, at tablet width (768 px) and at phone width (390 px). Use the keyboard alone on at least one form.

## 4. Operations rehearsal (30 minutes)

Follow the [operations guide](OPERATIONS-V2.1.md):

1. Back up, then restore into a new project name and sign in to the copy.
2. Kill the worker process (`kill -9` of its host PID) and confirm it restarts and processes a new job.
3. If you have a V2 installation, run the upgrade on a copy, then the rollback.
4. To repeat the engineering rehearsal end to end, run `scripts/release-rehearsal.sh`, as described in the guide.

## 5. What V2.1 does not claim

* **No live provider data.** Without supplier accounts, Ownvero Rank shows no volume, rank or traffic estimates.
* **No external delivery proof.** Webhooks and CMS writes record *submitted*, not *received*.
* **Native ARM64 untested.** ARM64 was verified under emulation only.
* **Not for commercial distribution.** Legal clearance and the licence findings in the [release decision](../../RELEASE_DECISION.md) remain open.

## Reporting a problem

For each failure, record the release revision, architecture, browser, page address, the steps taken, what you expected and what happened. Add a screenshot without client data. Keep secrets and private records out of Git and out of issue trackers.
