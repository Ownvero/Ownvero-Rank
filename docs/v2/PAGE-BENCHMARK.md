# Page Intelligence at 100,000 URLs

12 December 2026 · [Measured API revision](https://github.com/Ownvero/Ownvero-Rank/blob/5fe0280d3f65d76e0fbbaa605e761ed00f50a78e/apps/api/src/page-intelligence.ts) · [Benchmark script](../../scripts/benchmark-pages.ts)

## Indexed run

On the same machine, the median detail request fell from **421.29 ms to 33.74 ms** after migration 0009. This is a 92% reduction on the single-client synthetic fixture. The 25-row default list still takes more than half a second. The two runs were sequential and shared host load can vary. The larger list timing difference should be treated cautiously.

| Authenticated read | Median ms | p95 ms | Max ms | Largest response in bytes |
| --- | ---: | ---: | ---: | ---: |
| First page, default attention order | 588.12 | 659.67 | 738.33 | 10,221 |
| Declining pages, sorted by clicks, page 90 | 500.99 | 637.88 | 670.52 | 10,198 |
| One URL with all evidence types, 20 distinct keys | 33.74 | 38.84 | 40.62 | 1,305 |

The five URL key indexes increased the fixture's storage from 147.70 MiB to 203.92 MiB. Fixture load and commit took 9.81 s. Node RSS rose from 134.89 to 170.44 MiB. The request path continues to read citation JSON and group records across sources. Both runs used the same script and URL sequence. [Indexed raw measurements](evidence/second/pages-indexed.json) · [Original raw measurements](evidence/second/pages-initial.json)

## Original run through migration 0008

| Authenticated read | Median ms | p95 ms | Max ms | Largest response in bytes |
| --- | ---: | ---: | ---: | ---: |
| First page, default attention order | 811.82 | 1,172.86 | 1,180.86 | 10,221 |
| Declining pages, filtered and sorted by clicks, page 90 | 544.59 | 864.77 | 929.58 | 10,198 |
| One URL with all evidence types, 20 distinct keys | 421.29 | 536.29 | 541.36 | 1,305 |

## Original run and shared method

- **LIVE VERIFIED** on local PostgreSQL 17.3, migrations 0001–0008. The database and Node 22.23.4 ran on one shared Apple M2 with eight logical CPUs, 8 GiB RAM and Darwin 27.2.0 arm64. PostgreSQL used 128 MB shared buffers and 4 MB work memory with fsync and synchronous commit on.
- **SIMULATED** records in one disposable workspace and project. Each URL had one current audit, one tracked keyword and one imported Search Console row dated 1 January 2026. The fixture also included 50,000 active backlinks, 10,000 citing answers, 10,000 conversion events and 1,000 open review tasks. SQL generation and commit took 9.48 s before analysis. The seven tables and indexes occupied 147.70 MiB. Node RSS started at 144.52 MiB and peaked at 165.33 MiB, excluding PostgreSQL and OS cache.
- After `ANALYZE`, each case ran one excluded warm-up followed by 20 serial Fastify injections using an owner session, `source=imported` and `range=30d`. Audits, answers and conversions used the rolling window. Imports used their own latest date. Timing includes authentication, SQL, response serialisation and in-process buffering. It excludes client assertions, network and browser rendering. Percentiles use nearest rank.
- The script checked all nine segment totals, row count and URL keys. The substring `group-1` matched 10,000 URLs, of which 5,000 had a declining term. The second read requested 25 rows at offset 2,225. The third checked every evidence collection and task reference for keys derived from URL numbers `4700 × i + 1`, for `i` from 1 through 20.

This run covers simple records, repeated reads and a single client. Multiple observations per URL, large JSON payloads, concurrent writers, cold starts and hosted database latency need separate tests. The [million-snapshot benchmark](PERFORMANCE.md) measures a different workload.

## Reproduce

From the repository root with locked dependencies installed, set `OWNVERO_RANK_TEST_PG_ADMIN_URL` to a loopback PostgreSQL test server URL without query parameters. Use a dedicated role allowed to create disposable databases. Run `pnpm exec tsx scripts/benchmark-pages.ts`. The script clears application database overrides, creates a fresh test database, checks its generated name and drops it in the cleanup handler. Progress goes to stderr. The JSON report on stdout includes host details, API file hash, sample times and response sizes.

<details>
<summary>Measured samples in request order, milliseconds</summary>

```text
attention 1172.86, 1180.86, 791.31, 775.73, 811.82, 852.50, 910.15, 1046.58, 890.03, 792.51, 842.57, 743.57, 750.61, 833.32, 824.53, 770.80, 782.41, 743.52, 1067.66, 798.06
filtered  512.65, 544.59, 498.49, 486.79, 455.57, 475.54, 504.93, 495.16, 530.99, 547.85, 589.73, 503.88, 578.88, 616.50, 855.84, 624.67, 544.75, 929.58, 864.77, 644.92
detail    536.29, 502.84, 494.35, 541.36, 447.25, 478.38, 436.66, 464.80, 429.65, 386.69, 518.12, 421.29, 410.88, 416.80, 394.97, 378.34, 367.95, 368.08, 377.42, 376.45
```

</details>
