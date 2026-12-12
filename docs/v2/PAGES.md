# From a landing page to a decision

Start in **Overview → Page performance**. Select a URL to inspect the evidence. On the local fictional Harbourline project, the insurance guide has £2,400 in recorded conversions and no matching audit in the selected period. Select **1 converting page without an audit** to isolate it. The relining service page has two tracked terms and two citing answers, a readiness score of 89 and a single £1,850 conversion. Each figure can be checked against its own records.

## Choose the next page

| Question | Control in Pages | What qualifies |
| --- | --- | --- |
| Which pages with conversions have missed audit coverage? | Conversions without an audit | At least one conversion and no matching audit in the selected period |
| Which converting pages need investigation? | Conversions with issues or rank losses | At least one conversion and either a defect in the latest audit or a worsening tracked position |
| Where could we improve a visible ranking? | Positions 4–10 | A tracked term with a current position from 4 to 10 inclusive |
| Which URLs appear in AI answers? | Cited in AI | At least one distinct answer containing a brand citation for this exact URL |
| Which URLs lost positions? | Rank declines | Both recorded ranks are positive and the current numerical position is larger |

**Needs attention** puts pages with findings and at least one other signal first. That second signal can be a conversion, citation, rank loss or position 4–10. The remaining sort keys are number of falling terms, terms in positions 4–10, issue count, imported clicks and URL. This ordering encodes an investigation preference. It does not predict uplift.

Filters, sort order, page, selection and time range survive a reload. Use **Save view** for a recurring review. The summary counts respond to the text search and date and source controls. Changing the segment narrows the table while retaining the counts of the other segments.

## Verify what the numbers mean

- Each family of evidence is grouped by exact URL before the joins. Redirects, alternate protocols, trailing slashes and different query strings can create separate rows. Clicking a path reveals the complete URL. Counts and totals cover stored records only.
- Audit findings use the latest matching audit in the selected window. A missing audit is unknown. A zero means an audit recorded no defects. A citation repeated twice in one response counts as one citing answer.
- Ranking pairs and active referring domains are snapshots. AI answers, audit dates and conversion events follow the rolling window and selected origin. A conversion on the same URL does not establish that a particular answer, keyword or change caused it.
- The [Search Console CSV](SEARCH-PERFORMANCE.md) has an independent date window ending on its latest imported day. In a live or imported view, these clicks stay labelled as imported. The demo view excludes them. No missing date is filled with invented observations.
- The drawer shows up to 20 terms and 15 records per other evidence type. It links to the underlying audit, answer, keyword or search history when present.

## Take ownership

1. Choose **Start my review**. The server requires research permission, checks the workspace and records the assignee, exact URL, time, source, range, metrics, sampled issue codes and proposed verification. It creates one active review for that page and origin. Concurrent starts reuse the same task.
2. In **Opportunities**, use **Mine** or **Page reviews** to find the saved work. Manual reviews have no generated score, cost or confidence. Record the action taken and the outcome observed.
3. Repeat the audit, upload a later dataset or collect another permitted observation. Reopen the review to compare the snapshot with the latest evidence in the same rolling range. The [review comparison](evidence/second/review-comparison.png) includes the import end date, recorded clicks and impressions when available. Check both dates and any incomplete issue list before drawing conclusions. An expired observation or missing URL cannot prove a fix.
4. Use **Reopen in Pages** to inspect the current source records. Record what changed, which other factors could explain it and what still needs checking. The comparison does not automatically verify work or authorise publication.

[API and selection rules](../../apps/api/src/page-intelligence.ts) · [Database cases](../../apps/api/src/page-intelligence.test.ts) · [Browser journey](../../scripts/pages-check.py) · [Measured performance](PAGE-BENCHMARK.md)
