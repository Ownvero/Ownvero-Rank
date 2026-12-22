# Search performance and weekly outlook

## Acceptance criteria before implementation

| Public interface | Pass condition | Limits |
| --- | --- | --- |
| Intelligence module | Given 10 clicks on 100 impressions and then 10 on 200, split the zero net change into +7.5 from impressions and −7.5 from CTR. | This arithmetic describes a change. It cannot explain its cause. |
| Search performance API | Preserve existing dates, totals and permissions. Expose the split only for complete adjacent windows. Return pages with two successive declines over three complete windows, ordered by total loss. Include all three windows in the evidence drawer. Reject incompatible groupings. | Imported page pairs can omit queries. |
| Weekly outlook | Use 16 complete weeks. Show a dated, estimated next week, an empirical range, four time-ordered tests and a last-week baseline. Changing the final observation must leave its earlier prediction and range untouched. Withhold projections across gaps or poor recent coverage. | Fixture tests cannot establish forecasting quality for a customer. |
| Browser | Inspect imported evidence, reach an exact page for review, reopen a weekly comparison on mobile and follow an unusual week from Overview. Keep period and provenance explicit. | Synthetic rows on loopback only. |

## Design direction

- Search analysts investigate changes in imported traffic and decide which pages need review.
- The interface stays quiet, precise and compact.
- The existing Ownvero Rank report supplies the spacing, type and palette.
- One chart compares measured history with estimates. Tables expose the underlying weeks.
- Each decision retains its source, date and link back to the evidence.

The existing daily chart and table fit the work. The previous period is hard to scan across four separate metric captions. Inspection ends at the raw records, with no direct path to start a page review. Keep the report structure and add the change summary and investigation links there.

### Portfolio extension

The imported portfolio must return only the active tenant's projects, preserve each project's reporting anchor and distinguish a missing history from zero clicks. Only compare full adjacent periods and never sum different dates. Changing metric, sorting or filtering must survive a URL reload and lead directly to the project's underlying rows. Check at the HTTP and authenticated browser boundaries.

## Investigate an organic change

1. Import [daily Search Console rows](SEARCH-PERFORMANCE.md) into each relevant project. Use final dates for one consistent property and set of extraction filters. Dates, counts and URLs are supplied by the operator.
2. Choose **Overview → Compare projects → Organic search**. Filter by project name or primary domain. Choose clicks, impressions, CTR or average position and order by current result, change or recency. Save the view or reload its URL. CTR changes are percentage points. Lower position numbers rank higher. A dash means missing or incomparable evidence.
3. Open a project to compare selected periods in **Research → Search performance**. Hover a date to see its matching prior day. Change the daily metric to impressions. Totals come from imported query and page pairs, which can omit anonymised or truncated results. A day with at least one row establishes date coverage only.
4. Choose **Landing pages → Sustained declines**. Pages must report every day in three adjacent periods and decline twice. Sorting uses the full first-to-last click loss. The small sequence shows all three totals. The change column always compares the most recent two periods. **Biggest gains** and **Biggest declines** also work for queries. All dates disables period comparisons.
5. Choose **Inspect**, then **Investigate this page**. For a query, follow the link on any dated landing page row instead. The destination uses the exact URL key and preserves the chosen reporting period and imported source. From there, start a page review if authorised and recheck the original evidence after a subsequent import. A decline can reflect demand, ranking, intent, sampling or changed export coverage. Confirm the cause before editing.
6. Choose **Weekly outlook** in the search report. The project dashboard also shows out-of-range weekly click totals under **Imported evidence**. Use **Check weekly outlook** and follow weekly gains or losses to the seven-day page comparison.

## Calculation and safeguards

- **Reconciliation.** The contribution from impressions equals the change in impressions multiplied by the mean of the two periods' CTRs. The contribution from CTR is the remainder of the click change. This gives the two factors equal shares of their interaction. Round the first contribution to hundredths and assign that residual rounding to the second. This split is descriptive, including when one component offsets another.
- **Portfolio.** The workspace-read route `GET /api/portfolio/search?range=7d` uses one tenant-scoped database statement. It anchors each project's periods to its own latest reporting date. Different date spans stay separate. Zero clicks and missing observations remain distinct. The active tenant is the access boundary. The read-only client portal does not acquire workspace membership.
- **Weekly estimates.** The project summary endpoint reports `weekly_median_v1` using the latest 112 consecutive daily totals, regardless of the selected grid period. The first three weeks establish the first median. Each successive estimate is the median of the preceding three complete seven-day totals. The first nine absolute forecast errors establish a rolling calibration window. For each of the final four weeks, the model computes its interval using the eighth smallest of the previous nine absolute errors as a symmetric radius, floored at zero clicks. It advances by one week only after recording each result.
- **Evidence and uncertainty.** Each of the four test weeks shows its actual total, prior-only estimate and empirical range. The comparison model repeats the previous week. Both report mean absolute error in clicks. The next estimate is withheld for missing dates, fewer than three test weeks covered, worse mean absolute error than the comparison model, or a zero-width range. Above/below labels describe the last observed week versus its own earlier band even when publication of the next estimate is withheld. Older reporting dates yield historical estimates, visibly labelled.
- **Limits.** A nominal 80% target provides no calibrated guarantee under autocorrelation or changing query mixes. Four holdouts are a small diagnostic sample. The latest stored corrections replace earlier imports, so the retrospective checks cannot reconstruct what an operator knew on a historical date. This method models weekly clicks only. It makes no revenue, causal lift, seasonal adjustment or annual seasonality claim. No remote services, model calls or unreviewed dependencies are required. Existing Recharts and Astryx components handle the visualisation.

## Verification on 14 December 2026

| Scope | Status | Evidence |
| --- | --- | --- |
| Deterministic decomposition, dated forecast, anomaly detection and abstention rules | VERIFIED | Five synthetic cases in [search-signals.test.ts](../../packages/intelligence/src/search-signals.test.ts) cover a controlled spike and drop, matching windows, missing dates, failure against the baseline, zero-width intervals and unstable predictions. |
| Tenant separation, corrected imports, three-period decline, page identity and imported portfolio | VERIFIED | Eight [API cases](../../apps/api/src/search-performance.test.ts) with [PostgreSQL 16](evidence/analytics/search-postgres.log). The preceding [PGlite run](evidence/analytics/search-pglite.log) covers seven cases before portfolio implementation. |
| Customer calibration and complete search volume | EXTERNALLY BLOCKED | No authorised historical customer exports or independent truth set. Differences between imported rows and property totals are unquantified. |
| Broader forecasts, causes and actions | PARTIAL | The outlook covers click totals for the week after the last import. It does not forecast revenue or adjust for holidays. Page reviews preserve the existing evidence snapshot, without independent proof of an intervention. |
| Imported portfolio, comparison and weekly investigation | VERIFIED | [Focused Chromium run](evidence/analytics/search-browser.log) on a local Vite production build and PGlite. Synthetic daily rows led to a dated page review. The observed drop from 70 to 21 clicks was entirely in the CTR component. Three of four test weeks fell inside their ranges. The fixture's mean absolute error was 17.5 clicks for both models. |
| Wider browser coverage | PARTIAL | The focused run exercised the new portion of [the journey](../../scripts/search-performance-check.py) with a 30-second action timeout. Axe returned no tagged findings on the portfolio or desktop and mobile outlook. An earlier development-server run was interrupted by a dependency reload. Run the full suite on the release build. |

The [previous daily report](evidence/second/search-performance.png) and [new comparison](evidence/analytics/organic-report.png) use different synthetic projects. Compare workflow and layout only. The [filtered portfolio](evidence/analytics/organic-portfolio.png), [desktop outlook](evidence/analytics/search-outlook.png), [phone outlook](evidence/analytics/search-outlook-mobile.png) and [phone evidence](evidence/analytics/decline-mobile.png) show the same later fixture. The phone drawer was checked at 390 CSS pixels. Adding keyboard focus to the scrollable weekly table addressed a serious automated finding on the first pass.
