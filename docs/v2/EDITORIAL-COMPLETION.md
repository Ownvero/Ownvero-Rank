# Editorial workflow

## Acceptance criteria

- At the authenticated content API a writer can assign an active editor in this workspace, set a review deadline and plan publication. Reload and a subsequent autosave retain the plan. No plan creates an approval, job or external write. A stale revision or concurrent plan edit returns 409. Invalid dates, another project's document and ineligible assignees fail closed. Every successful change leaves an audit record.
- At the public comparison interface a removed duplicate and a moved line appear as changes. In the editor, selecting a retained revision compares that version against the current text. Restore still creates a separate draft.
- At the factual gate, length alone cannot lower a score. Unsupported numbers remain flagged. At the brief API an explicit target URL cannot borrow an unrelated audit. Traceable suggestions identify dates, source and scope. An empty evidence set stays empty.
- In Chrome a writer can save a plan, find its deadline after reload and open the correct draft. Test light and dark, desktop and narrow widths, and preserve the existing approval and restore journeys.

## Changes and evidence

| Area | Result | Check and limits |
| --- | --- | --- |
| Planning | VERIFIED | [Content API tests](../../apps/api/src/content-revisions.test.ts) passed on an isolated PostgreSQL database. A draft keeps its plan and history through autosave. A plan has its own revision counter, checks the current document version and is saved with its audit entry in a single transaction. Assignees must be active workspace members with writing permission. A viewer receives no editor list and cannot save a plan. |
| Calendar | VERIFIED | [Chrome journey](../../scripts/editorial-check.py) on fictional local data saved a leap-day deadline and a later publication date, reloaded the agenda, opened the intended draft and selected v1 against v3. Dates are calendar days in UTC. Sort order is review deadline, falling back to planned publication for undated reviews. Overdue applies to drafts only. |
| Scheduled publication | PARTIAL | Dates coordinate manual publication. Saving a date never enqueues a CMS write. Use Automation for version-specific review and a separate connector action. Uncertain writes freeze editing. Automatic dispatch at the planned time is MISSING. |
| Revision comparison | VERIFIED | [Diff tests](../../packages/content-execution/src/content-execution.test.ts) caught invisible duplicate removals and moved lines in the previous set-based comparison. The editor uses the same ordered comparison as the server, with 32 changed entries per page. Above 256 edits, the comparison displays both complete bodies as a replacement. Retention remains five prior drafts within 512 KiB plus the legacy immediate previous body. |
| Editorial research | PARTIAL | [HTTP regression](../../apps/api/src/content-revisions.test.ts) caught unrelated opportunity titles and audit findings on explicit targets. Notes use the latest exact-URL audit, up to eight mapped terms and ten matching answers for the project market and language. Notes preserve source labels, record IDs and dates. Simulation records are excluded. No model confirms the claims. Only cited matches to configured competitor domains enter the competitor list. |
| Factual checks | PARTIAL | [Intelligence tests](../../packages/intelligence/src/intelligence.test.ts) passed. Concise answers no longer lose eight points for having fewer than 40 words. The V1 range tuple uses [0, 0] to mean no target. The score reflects rule matches and cannot establish truth. An editor must independently review sources, including price, scope and non-numeric assertions. |
| Review verification | PARTIAL | [Page API tests](../../apps/api/src/page-intelligence.test.ts) caught a direct transition to verified without follow-up evidence. Implemented reviews stay active. Verification records the new audit ID, underlying source and outcome. New technical repairs preserve the exact audit ID and enforce their stated readiness goal. A URL audit does not verify ranking, citation or sales outcomes. Unsupported verification requests fail closed. |

## Operator checks

1. On a disposable seeded installation, run the existing browser setup, then run `CHROME_PATH=/usr/bin/chromium python3 scripts/editorial-check.py` against the same loopback URL. Set `OWNVERO_RANK_WEB_URL` if it differs from the default. The script adds a local draft and assignment.
2. In Content, open **Plan dates**, choose an editor and save both dates. Switch to **Editorial calendar**, filter by editor, then reload. Use **Open** to edit the draft. Use **Diff** to compare a retained version and restore only after reviewing unsaved changes.
3. Use **Check evidence** to inspect matching records without replacing draft text. **Generate grounded draft** creates an editable outline. Project research stays separate from the user's approval notes. Saved documents can refresh the research on demand.
4. For a page repair, start a review under Pages. Once the repair has actually been made, mark it implemented in Opportunities. Repeat the audit on the same URL, destination, source and collection method. On a manual audit review, **Verify latest audit** requires a successful HTTP response and zero remaining findings. A generated technical repair instead needs readiness to improve to at least 85/100 with no critical or high findings. A pasted HTML result records only what that import showed. Inventory changes use a separate comparison in Opportunities.

## Local checks

Seven content API tests and six page API tests passed against isolated PostgreSQL. The browser journey also passed against a static Vite build with a separate local demo API. Astryx Doctor reported 26 passes and no warnings or failures on that build. Its bundle checks do not inspect JSX source. These checks cover the editorial workflow and page repair API. They do not establish external publication, collaboration between concurrent authors or full product acceptance.

## Design and dependencies

The [earlier editor](evidence/15_revisions.png) used three equal columns with repeated document panels. The revised studio gives writing and comparison two columns at wide widths, reflows to one on narrow screens and uses a searchable document selector. The calendar uses rows, with review metadata stacked on phones. Reviewed the new [comparison](evidence/editorial-compare.png), [agenda](evidence/editorial-agenda.png) and [phone agenda](evidence/editorial-agenda-phone.png). These captures show a local development build with fictional records. They do not certify every breakpoint or assistive technology.

The existing Astryx DateInput handles calendar entry. [jsdiff](https://github.com/kpdecker/jsdiff) 9.0.0 supplies bounded edit distance and ordered array comparisons in both runtimes. Its [BSD notice](../../apps/web/public/licenses/diff-BSD-3-Clause.txt) accompanies the web build. No hosted service, database migration or paid API is required for planning or comparison.
