# Investigate Google Search Console performance

In **Research → Search performance → Import CSV**, select **Download template**. The [CSV template](../../apps/web/public/templates/search-console-daily.csv) contains only headers. Fill one row per **date, query and landing page together**. For a seven-day comparison, collect 14 consecutive days. The import sends the CSV to your Ownvero Rank server. It requires no Google connection or paid provider.

## Get the right rows

Separate Queries, Pages and Dates tables cannot tell you which query reached which page on a given day. Joining them can multiply counts. Google's [report exports](https://support.google.com/webmasters/answer/12919797?hl=en) reflect the selected report and filters and can truncate tables to 1,000 rows. If your export already contains all six fields at the required level, skip to [Import the CSV](#import-the-csv).

1. Open Google's [Search Analytics query reference](https://developers.google.com/webmaster-tools/v1/searchanalytics/query). Use its API Explorer or your authorised client with the read-only Search Console scope. Set `siteUrl` to the exact property identifier, such as `sc-domain:example.com` or `https://www.example.com/`. Never put an access token into the CSV.
2. Set both dates to the same final reporting day in Pacific time. Use this request body, replacing the example date. Keep the same property, dimensions and web search scope throughout. Leave country, device and appearance filters off.

```json
{
  "startDate": "2026-11-01",
  "endDate": "2026-11-01",
  "dimensions": ["date", "query", "page"],
  "type": "web",
  "dataState": "final",
  "aggregationType": "auto",
  "rowLimit": 25000,
  "startRow": 0
}
```

3. Save each response body as a separate JSON file. Repeat with `startRow` increased by 25,000 until the response has no rows. Reset it to zero for the next day. Google's [extraction guide](https://developers.google.com/webmaster-tools/v1/how-tos/all-your-data) describes a daily cap of 50,000 rows per search type and potential losses when requesting query or page detail. Detailed totals can differ from property totals even with every date present.
4. Map each returned row in the requested dimension order. For several files, use the [offline conversion example](#convert-saved-json-locally).

| CSV field | API field | Accepted value |
| --- | --- | --- |
| `date` | `keys[0]` | Calendar date in `YYYY-MM-DD`, from 2000-01-01 through today in UTC. Keep Google's date label. |
| `query` | `keys[1]` | Non-empty search text, up to 512 characters. Case is preserved. |
| `page` | `keys[2]` | Absolute HTTP or HTTPS URL on a configured project domain or subdomain, up to 2,048 characters, without credentials or literal spaces. |
| `clicks` | `clicks` | Whole number from zero through impressions. |
| `impressions` | `impressions` | Whole number from 1 through 2,147,483,647. |
| `position` | `position` | Average position from 1 through 100,000. Keep the decimal part. |

## Import the CSV

1. Confirm the workspace, project and displayed domain. Viewers can inspect existing evidence. Import requires [research access](../../packages/contracts/src/rbac.ts).
2. Use comma-separated UTF-8 text with one physical line per record. Include the header in each file. Quote fields containing commas or double quotes and double embedded quotes. Use a decimal point and omit thousands separators. An optional `CTR` column is ignored. Remove unrelated columns only after aggregating to the required dimensions at source.
3. Select **CSV file** or paste the complete text into **Or paste CSV**. Each file can contain up to **5,000 data rows and 512 KiB**. Keep an original copy before correcting existing data. An identical repeat leaves the record unchanged. Changed figures replace the matching date, trimmed query and normalised URL in this project. Omitting a row does not delete it.
4. Select **Import rows**. Check the date span and counts for new or updated, unchanged and duplicate records. The [importer](../../apps/api/src/search-performance.ts) rejects malformed rows and conflicting duplicate values within a file before writing any of it. Earlier files remain committed. Correct the indicated line and submit the file again.
5. Choose **7 days**, **30 days**, **90 days** or **All dates**. Use **Group by → Queries** to find competing destinations or **Landing pages** to inspect traffic to a URL. Select **Inspect** to see dated source rows, including the opposite dimension, metrics and import time. Search terms can appear in the browser URL and saved filters. Share them only with authorised users.

## Read the results

See [Weekly outlook and portfolio comparisons](ANALYTICS-COMPLETION.md) to inspect the arithmetic behind a change, find landing pages declining across three windows and start a page review. Weekly estimates and retrospective checks require 112 consecutive reporting dates.

- **Coverage.** The latest imported reporting date anchors the current window. The prior window covers the same number of days immediately before it. Comparisons require a record on every date in both windows, also within each compared query or page. Missing rows remain unknown. A completely absent current query cannot appear as a measured loss. Selecting **All dates** disables period comparison. The chart covers at most 90 calendar days.
- **Totals.** Clicks and impressions are sums of the imported rows. CTR divides total clicks by total impressions. Average position divides the sum of each position times its impressions by total impressions. A query appearing against two URLs contributes both page rows. Table filters leave the project totals unchanged.
- **Biggest declines.** The largest absolute click losses appear first. Review impression changes alongside position and CTR before attributing a decline.
- **CTR opportunities.** Both windows need at least 100 impressions, an average position change of at most one place and a CTR drop of at least one percentage point. Ordering uses the CTR drop as a fraction multiplied by current impressions. This prioritises investigation. It makes no forecast of recoverable clicks.
- **Page overlap.** A query qualifies if at least two pages each received ten or more impressions on a shared date, on at least two dates in the current period. The URLs can differ across dates. Check search intent and canonicals before consolidating pages. Overlap alone cannot establish cannibalisation.

The [explorer](../../apps/web/src/components/SearchPerformance.tsx) uses imported `gsc_csv` rows only. The separate first-party keyword sync cannot reconstruct this daily history. Ownvero Rank cannot verify whether an uploaded file came from Google or whether it contains every row.

## Convert saved JSON locally

Place the downloaded `search-console-daily.csv` next to a folder named `responses` containing just the JSON response bodies from step 3. Run this Python 3 example from that directory. It creates a new `imports` folder, splits on row and byte limits and never sends files anywhere. Only import the output after the script finishes successfully.

```python
import csv
import io
import json
from pathlib import Path

header = Path("search-console-daily.csv").read_bytes().rstrip(b"\r\n") + b"\r\n"
files = sorted(Path("responses").glob("*.json"))
if not files:
    raise SystemExit("No response files found")
folder = Path("imports")
folder.mkdir()
part, count, batch = 1, 0, bytearray(header)
for path in files:
    response = json.loads(path.read_text(encoding="utf-8-sig"))
    if "error" in response:
        raise ValueError(f"API error in {path}")
    for row in response.get("rows", []):
        day, query, page = row["keys"]
        clicks, impressions = row["clicks"], row["impressions"]
        if clicks != int(clicks) or impressions != int(impressions):
            raise ValueError(f"Non-integer counts in {path}")
        line = io.StringIO()
        csv.writer(line).writerow([day, query, page, int(clicks), int(impressions), row["position"]])
        record = line.getvalue().encode("utf-8")
        if len(record) + len(header) > 524288:
            raise ValueError(f"Row too large in {path}")
        if count == 5000 or len(batch) + len(record) > 524288:
            (folder / f"part-{part:04}.csv").write_bytes(batch)
            part, count, batch = part + 1, 0, bytearray(header)
        batch.extend(record)
        count += 1
if count:
    (folder / f"part-{part:04}.csv").write_bytes(batch)
    print(f"Wrote {part} CSV file(s)")
else:
    print("No reported rows")
```

The [API tests](../../apps/api/src/search-performance.test.ts) cover isolation, duplicate handling, calculations and backup compatibility. The [browser journey](../../scripts/search-performance-check.py) downloads the template, fills it with synthetic rows in a disposable project, uploads the file and checks a repeat paste. These tests do not contact Google.
