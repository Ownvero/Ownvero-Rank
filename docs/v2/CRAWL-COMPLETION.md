# Website inventory and crawl handoff

14 December 2026 · [Worker](../../apps/api/src/crawl-worker.ts) · [Checks](../../apps/api/src/crawl-jobs.test.ts) · [Investigation](../../apps/api/src/website-investigation.ts) · [Scale log](evidence/completion/crawl-scale.log)

## Run a check

1. Back up the database. Stop old workers, apply migrations including `0010_crawl_frontier`, then start the updated API and worker. Keep old workers offline while new jobs exist. The updated worker can finish older inline checkpoints.
2. In **Website → Site crawl & grouped issues**, use a site you have permission to check. The default is 12 pages, spaced by 250 ms. **Run now** remains a short inspection up to 25 pages. **Queue crawl** accepts 1 through 100,000. For more than 25, choose the project's primary or additional hostname and its standard HTTP or HTTPS port. A project domain alone cannot establish legal permission.
3. Start with a small run. Inspect counts and evidence before increasing the page limit. At 250 ms, 100,000 page requests alone need nearly seven hours before adding network latency, policy refreshes, retries and settlement. Use a long-running worker for large inventories. Short serverless functions can terminate the final transaction.
4. Inspect **Pages**, **Issues** and **Robots.txt**. Above a 50-page limit, use **Find URL** or **Next URLs**. A window contains up to 50 exact requested URLs from the current and earlier run together, with up to three observations per URL. The top metrics cover the whole completed run. Change counts and issue filters cover the current window. The same URL search, page and run selection survive reloads.
5. Repeat the same seed, limit and source after an approved change. Missing URLs, changed final destinations, unsuccessful page responses and earlier site-level samples cannot establish a fix. Review the audit time, source and page evidence before attributing a change. Avoid comparing readiness across rule versions.
6. In **Page audits & Lighthouse**, inspect an eligible page and choose **Preview SEO changes**. Review the single-page sitemap, additive robots sitemap line, optional WebPage JSON-LD or observed redirect-chain mapping. Confirm the proposed sitemap location, markup, intended canonical and redirect permanence before approval. Pasted HTML remains imported evidence. These read-only drafts do not inspect the current production files or deploy a change.

## What changed

- **VERIFIED** on local fixtures. One database-wide clock spaces multi-page requests by normalised hostname across tenants, protocols and ports. The policy runs before each request including redirects. The worker rechecks its claim before opening a connection and before saving each result. Same-origin boundaries, robots policy, a 2 MiB body limit, 15-second resource deadline and five redirects apply. HTTP 429 stops the job. Cancellation cannot recall an already dispatched request.
- **VERIFIED** on local fixtures. One indexed job frontier stores page and sitemap entries. It deduplicates URLs per kind. The page queue caps at three times the page budget to bound attempts when URLs fail. Robots policy refreshes every worker turn. The sitemap request limit ranges from six to 100, with up to 50,000 locations per map. Same-origin links are limited to 500 per page. Audit records cap at 2 MiB each. The private checkpoint keeps counters, never the full inventory.
- **VERIFIED** on local fixtures. A successful worker turn releases the claim without consuming a failure retry. Claim numbers always increase. An interrupted page can be fetched again. Its page, frontier changes and progress are saved together only after a lease check. A stale worker cannot overwrite a later attempt. Cancellation or terminal failure clears staged data.
- **VERIFIED** on PostgreSQL 16. The final transaction takes the job row lock while the claim is current. It stores one crawl run, audits, generated opportunities when available, and completion together. Other workers skip locked rows. Even a settlement longer than the nominal 60-second lease can finish once locked. Cancellation waits for that transaction. If it rolls back, the last committed checkpoint remains recoverable. The 100,000-row final turn below took over 60 seconds. Process death during that transaction has not been forced.
- **VERIFIED** on local fixtures. Page counts deduplicate each rule per requested URL. Group samples are bounded. Site checks include duplicate titles, metadata and HTML, sitemap orphans, failed internal targets, loops and robots exclusions. Duplicate counts apply to successful pages. A broken target needs an observed failure from the same crawl. Site checks expose up to 20 example URLs per rule, with one representative evidence string. An unvisited URL cannot establish a broken link or orphan.
- **VERIFIED** on local fixtures. Indexing checks include X-Robots-Tag, multiple HTML directives, none and noindex. A restriction can be agent-specific. Canonical analysis detects multiple destinations. Word count is descriptive. The legacy THIN_CONTENT code now describes limited semantic structure with zero scoring penalty.
- **PARTIAL** for configuration changes. Eligibility checks reject missing evidence, failed responses, private-address literals, query strings, cross-origin redirects, conflicting canonicals and indexing restrictions. XML location round trips and escaping, JSON-LD encoding, robots line construction and redirect conditions have fixture tests. No remote deployment, site ownership check, structured-data eligibility guarantee or rollback is implied.

## Scale and acceptance

These single measurements reflect concurrent local work. Production performance may differ. The 100-page worker fixture follows 100 static simulated HTML responses from discovery through two claims and checks one unique stored record per URL. A separate interruption fixture forces lease loss after ten completed pages, rechecks robots policy and repeats just the interrupted fetch. An injected write failure checks transaction rollback and retry.

For the four larger settlement tests, SQL stages all except one synthetic page of each inventory. The actual worker reloads policy, fetches the last fixture page, computes groups, commits the full run and cleans staging. The authenticated investigation must return the last 50 records and full coverage counts, including one failed internal target. These timings exclude network crawling. Fixture records contain a small title, one defect and one link. The isolated database is discarded after each suite.

| Staged inventory | Setup ms | Final turn ms | Last 50 URL API ms | Response bytes |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 132 | 1,184 | 254 | 40,117 |
| 1,000 | 679 | 2,100 | 142 | 40,636 |
| 10,000 | 3,850 | 5,818 | 212 | 41,108 |
| 100,000 | 29,534 | 79,612 | 2,724 | 41,582 |

The marked demo inventory also passed [second-page navigation and reload](evidence/completion/website-paging.png), URL filtering and [phone-width navigation](evidence/completion/website-paging-mobile.png) in headless Chromium.

Use a disposable PostgreSQL 16 service granting creation of temporary test databases. No provider credentials or network crawl are needed.

```sh
export OWNVERO_RANK_TEST_PG_ADMIN_URL=postgres://ownvero_rank@127.0.0.1:5544/postgres
pnpm exec vitest run apps/api/src/crawl-jobs.test.ts apps/api/src/website-investigation.test.ts packages/search-infra/src/crawl-policy.test.ts packages/search-infra/src/search-infra.test.ts
OWNVERO_RANK_CRAWL_SCALE=1 pnpm exec vitest run apps/api/src/crawl-jobs.test.ts -t 'staged URL'
```

After disposable demo setup as in [the operator guide](ARCHITECTURE.md), run `python3 scripts/website-check.py`. [Browser evidence](evidence/completion/website-change-previews.png) covers an imported snapshot, two resolved page checks, the three preview fields, queue limit validation, reload and mobile width.

## Outstanding gates

- **PARTIAL** for end-to-end scale. A 100,000-page live crawl, full hourly recovery, worst-case link fan-out and large repeated multi-worker loads have not been measured. Storage and transaction time depend on the page evidence. Rehearse on target hardware. Space schedules to avoid overlapping large runs. A 100,000-page job should not be run on a short-lived cron function alone.
- **MISSING** for a sandboxed rendered-browser worker, rendered-versus-source diff, staged environment pairing, user-defined CSS, XPath and bounded regex extraction, link depth, reciprocal hreflang, near-duplicate content and full site-check membership exports. A passive HTML parser never executes page scripts.
- **EXTERNALLY BLOCKED** for authorised live-property validation, field Core Web Vitals, customer traffic, real sitemap publishing and deployment rollback. No customer surface was contacted.
