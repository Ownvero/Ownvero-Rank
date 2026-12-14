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
- The existing SIGNAL report supplies the spacing, type and palette.
- One chart compares measured history with estimates. Tables expose the underlying weeks.
- Each decision retains its source, date and link back to the evidence.

The existing daily chart and table fit the work. The previous period is hard to scan across four separate metric captions. Inspection ends at the raw records, with no direct path to start a page review. Keep the report structure and add the change summary and investigation links there.
