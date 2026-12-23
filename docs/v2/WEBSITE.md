# Website investigation

Open **Website → Site crawl & grouped issues**. Pick a completed crawl and an earlier comparison, then filter by change, issue code, severity or URL. Select the URL count to see evidence, recommended changes and verification steps. **Pages** opens individual audits and **Robots.txt** shows policy and recorded orphan URLs.

Without a completed crawl the view uses the latest check per URL from recent independent audits matching the newest source. Use **Audit pasted HTML** to inspect a snapshot locally. Remove private details before submitting. Use **Check URL again** with revised HTML and the same URL to compare snapshots. **Fetch live** is a separate action. An imported result establishes only what the supplied HTML contained.

## How comparisons work

- The [API](../../apps/api/src/website-investigation.ts) scopes reads by tenant and project. It lists up to 50 completed runs and 50 earlier candidates with the same seed URL, source and page limit. Runs must not overlap. Page membership comes from stored crawl IDs, independent of the overview sample. The comparison reads up to 150 page records across three runs.
- [Findings](../../apps/web/src/views/website-findings.ts) count a rule once per requested URL. New means absent from the selected earlier audit. Regressed means severity rose or the rule returned after being clear, based on one further earlier audit. Unchanged means the same rule and severity. Improved means lower severity. Observed identifies first checks and site-level samples.
- A resolution requires a new successful response for the same URL, final destination and evidence source with the rule absent. Missing pages, changed destinations, failed page checks and disappeared site-level samples remain unverified. A successful response can clear a previous HTTP error. Site checks can have representative URLs only. Readiness is the current sample mean. The older aggregate crawl comparison returns null for incomplete or mismatched coverage.
- Single-page history keeps pasted HTML, fetched pages and multi-page checks separate. A rule clearing in a snapshot cannot establish a deployment or search impact.

## Reproduce the checks

Run `pnpm exec vitest run apps/api/src/website-investigation.test.ts apps/web/src/views/website-findings.test.ts`. The seven fixtures cover permissions, sample selection, scoped page comparisons, missing coverage, repeated rules and severity changes.

After the owner bootstrap journey, run `python3 scripts/website-check.py` with Playwright on a disposable seeded loopback demo. Set `OWNVERO_RANK_WEB_URL` if the server is outside the default port 4197. Optional `CHROME_PATH` and `OWNVERO_RANK_SCREENSHOT_DIR` select the browser and evidence directory. The script saves two imported audits in the demo, which may also generate opportunities. It checks the comparison after reload and phone width. Browser requests to external origins are blocked. No production crawl or live PageSpeed result was verified.
