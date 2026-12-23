# Performance and recovery measurements

14 December 2026 · **PARTIAL** for interactive use at scale. All data in this report is synthetic. These are local workload measurements, with no evidence of production service levels or performance relative to competing platforms.

The shared x86-64 Linux host had a quota of four CPUs. Builds, database checks and Chromium sessions ran during measurement. Node 24.22.3 drove PostgreSQL 16.16, with 128 MB shared buffers, 4 MB work memory, fsync and synchronous commit enabled. The count checks passed. The loaded host and different databases preclude a direct speed comparison with earlier runs. Each latency pair below shows median and 95th percentile milliseconds from 20 samples, rounded to two decimals.

## Research and evidence retrieval

| Operation | Median ms | p95 ms | Evidence |
| --- | ---: | ---: | --- |
| Keyword grid | 80.31 | 110.98 | [Inventory](evidence/completion/inventory.json) |
| Filtered keyword grid | 726.13 | 1,301.37 | Inventory |
| Filtered export | 1,729.87 | 2,219.46 | Inventory |
| Workspace | 266.60 | 515.57 | Inventory |
| Portfolio | 1,779.72 | 2,465.24 | Inventory |
| Rank history | 50.15 | 164.97 | Inventory |
| Page inventory by attention | 14,074.28 | 19,283.69 | [Page API](evidence/completion/pages.json) |
| Filtered page inventory | 7,763.03 | 11,210.82 | Page API |
| Individual page with six evidence groups | 891.86 | 2,445.93 | Page API |

**VERIFIED** for the [inventory workload](../../scripts/benchmark-inventories.ts) run during implementation, starting from revision c8cee43 through schema 0013. It inserted 100,000 audit URLs, 100,000 terms and one million observations across ten dates. The rank load alone took 506 seconds. The [separate page workload](../../scripts/benchmark-pages.ts) used schema 0014 and 100,000 rows each for audits, keywords and daily search data, plus 50,000 backlinks, 10,000 answers, 10,000 revenue events and 1,000 opportunities. Its JSON includes the SHA-256 of the query source. Authenticated requests checked exact counts, filtered ordering, distinct pages and linked evidence.

**PARTIAL** for responsiveness. The 100,000-page listing is slow enough to interrupt investigation. Profile the full joins and facet counts on a quiet representative host. Test tenant-scoped incremental summaries against exact query results before changing the calculation. Repeat cold, warm and concurrent workloads before offering a latency target. The individual inventory runs predate the final reporting and import corrections.

## Work queues, restarts and crawl size

**VERIFIED** for 160 settlements across eight concurrent consumers. Enqueue and drain together took 5.99 seconds, or 26.71 settlements per second. An interrupted 25-page fixture resumed after page ten and completed with 25 distinct page fetches. Tests also cover stale lease rejection, conflicting worker claims and cancellation.

**VERIFIED** for final publication of staged inventories. The [worker scale log](evidence/completion/crawl-scale.log) records 100, 1,000, 10,000 and 100,000 staged pages. At 100,000, fixture preparation took 29.53 seconds and the last turn took 79.61 seconds. The final evidence window was retrieved. **PARTIAL** for actual acquisition. A separate test drives 100 simulated HTML responses through the worker. Large-scale staging uses prepared records and a last fetch. A real 100,000-request crawl, externally measured throughput and crash recovery across that entire process remain unverified. See [crawl limits](CRAWL-COMPLETION.md).

## Report generation and downloads

**VERIFIED** for [this workload](evidence/completion/reports.json). Each operation used one authenticated owner, one warm-up batch and validated file signatures or content, response type and access. Fastify injection excludes the reverse proxy and external network. The disposable fixture has four keywords, two audits, five answers, three revenue rows and two opportunities. Durations apply to individual requests. Concurrency four used five batches of four.

| Format | Sequential generation ms | Sequential download ms | Four concurrent generations ms | Four concurrent downloads ms |
| --- | ---: | ---: | ---: | ---: |
| Executive PDF | 68.98 / 164.63 | 28.86 / 52.30 | 124.27 / 325.70 | 49.48 / 85.38 |
| CSV | 83.03 / 115.09 | 35.79 / 87.27 | 86.10 / 389.68 | 59.23 / 110.77 |
| XLSX | 49.18 / 107.35 | 15.67 / 48.23 | 60.24 / 189.32 | 25.47 / 41.93 |

**MISSING** for concurrent large reports and independent user sessions. Executive reporting still reads whole project histories. Test memory, caps and timeouts with representative histories before enabling recurring production reports.

## Reproduce on a disposable local PostgreSQL cluster

Use a local test role allowed to create isolated databases. The commands below assume the documented loopback test cluster. Each script creates its own fresh database.

```sh
export OWNVERO_RANK_TEST_PG_ADMIN_URL=postgres://ownvero_rank@127.0.0.1:5544/postgres
OWNVERO_RANK_BENCHMARK_FILE=inventory.json pnpm exec tsx scripts/benchmark-inventories.ts
pnpm exec tsx scripts/benchmark-pages.ts > pages.json
pnpm exec tsx scripts/benchmark-reports.ts > reports.json
OWNVERO_RANK_CRAWL_SCALE=1 pnpm exec vitest run apps/api/src/crawl-jobs.test.ts -t 'staged URL'
```

---

## Ownvero Rank V2.1 Addendum — 100k-Page Snapshot & SQL Report Benchmarks (15 December 2026)

Commit `6d74c27` (`0015_v21_scale_and_governance`, statement-triggered `page_inventory_snapshots`/`page_inventory_rows`, GIN `page_lookup_citation_gin`, and `apps/api/src/executive-summary.ts`) was measured on PostgreSQL 16.16 (`work_mem = 4MB`, `shared_buffers = 128MB`, 2-vCPU x86-64 Linux VM) using the exact `scripts/benchmark-pages.ts` (100,000 URLs, 371,000+ evidence rows) and `scripts/benchmark-reports.ts` workloads:

| Operation | V2.0 on Same VM (p50 / p95 ms) | V2.1 Measured (p50 / p95 ms) | Improvement (p95) |
| --- | ---: | ---: | ---: |
| Page inventory by attention (`attention`) | 4,124.51 / 4,270.09 | **10.73 / 14.98** *(cold snapshot build: 12.64 s)* | **285x faster** |
| Filtered page inventory (`filtered`) | 3,919.74 / 4,066.52 | **246.93 / 255.17** | **16x faster** |
| Single page with six evidence groups (`detail`) | 233.47 / 263.19 | **15.22 / 18.73** | **14x faster** |
| Executive PDF generation (seq / 4-concurrent) | — | **22.65 / 36.97** · **68.14 / 103.55** | SQL-aggregated summary |
| CSV generation (seq / 4-concurrent) | — | **14.18 / 26.21** · **40.51 / 44.97** | Bounded streaming |
| XLSX generation (seq / 4-concurrent) | — | **27.01 / 34.51** · **52.34 / 80.01** | Bounded workbook |

All 9 segment counts, 25 ranked rows, and 20 single-page detail evidence assertions passed with 100% parity against the uncached baseline. See [V2.1-COMPLETION.md](V2.1-COMPLETION.md).


---

## Ownvero Rank V2.1 Final — non-blocking page snapshots and scale re-validation (15 December 2026)

**Host:** Linux 6.18 x86-64, 4 logical CPUs (Intel Xeon @ 2.10 GHz), 15.7 GiB RAM, Node 22.23.5. **Database:** PostgreSQL 16.15 on the same host, `shared_buffers = 1GB`, `work_mem = 4MB` (the snapshot build raises it to 256 MB for its own transaction only), `fsync` and `synchronous_commit` on, schema `0001`–`0017`. Each script creates and drops its own disposable database. All data is synthetic. Percentiles come from 20 sequential authenticated requests after one warm-up, through Fastify injection (no reverse proxy or network).

### Page inventory: the cold build no longer blocks a request

The page inventory reads precomputed, tenant-scoped snapshot rows (key: tenant, project, evidence source, range). Rebuilds now run in the background, deduplicated per key and serialised across API processes by an advisory lock. A request waits at most `OWNVERO_RANK_PAGE_SNAPSHOT_WAIT_MS` (default 600 ms) for a rebuild, and not at all when a rebuild is already running or the last one for that key took longer than the budget. After that it receives either:

- the previous committed snapshot, labelled `freshness.state = "stale"` with `asOf` set to its build time, never older than `OWNVERO_RANK_PAGE_SNAPSHOT_MAX_STALE_SECONDS` (default 900 s); or
- with no usable snapshot, HTTP 202 with `freshness.state = "building"` and `Retry-After`. The UI shows "Preparing the page inventory" and polls; it never shows zero counts as if they were real.

Rows are replaced in one transaction, so a reader sees the old or the new snapshot, never a mixture. Inventories viewed in the last hour are rebuilt in the background when evidence changes (`OWNVERO_RANK_PAGE_SNAPSHOT_REFRESH_MS`, default 15 s; `OWNVERO_RANK_PAGE_SNAPSHOT_MAX_BACKGROUND`, default 1 per process).

Evidence: [`pages-100k-nonblocking.json`](evidence/v21/pages-100k-nonblocking.json) (100,000 URLs; 100,000 keywords and daily search rows; 50,000 backlinks; 10,000 answers; 10,000 conversions; 1,000 opportunities).

| Measurement | Result |
| --- | ---: |
| Cold request (no snapshot) | **612.52 ms**, HTTP 202 `building` |
| Cold request to first exact snapshot | 3,457 ms (4 polls) |
| Page inventory by attention, p50 / p95 | **5.48 / 7.50 ms** |
| Filtered inventory (search + segment + sort + page 90), p50 / p95 | **167.26 / 189.89 ms** |
| Single page with six evidence groups, p50 / p95 | **8.30 / 12.19 ms** |
| During a rebuild after new evidence (4 concurrent readers, 56 requests), p50 / p95 / max | **23.91 / 387.34 / 412.18 ms** |
| Requests served the previous snapshot during that rebuild | 52 of 56, each with the exact previous counts; the others had the exact new counts |
| New evidence to exact fresh snapshot | 5.0 s |

Parity: the benchmark asserts exact segment counts, ranked rows and per-page evidence against the fixture, and during the rebuild asserts every response equals either the complete old or the complete new counts. [`page-snapshot-scheduler.test.ts`](../../apps/api/src/page-snapshot-scheduler.test.ts) covers building, stale serving, the staleness bound, per-key deduplication, background refresh and tenant isolation on real PostgreSQL.

### Research inventories at 100,000 URLs, 100,000 keywords and 1,000,000 rank observations

Evidence: [`inventory-100k-1m.json`](evidence/v21/inventory-100k-1m.json). Loading the one million rank snapshots took 26.4 s (37,867 rows/s).

| Operation | p50 ms | p95 ms | Earlier V2 run (p95 ms) |
| --- | ---: | ---: | ---: |
| Keyword grid | 13.50 | 15.81 | 110.98 |
| Filtered keyword grid | 76.05 | 89.84 | 1,301.37 |
| Filtered export | 161.43 | 196.51 | 2,219.46 |
| Workspace | 31.89 | 53.03 | 515.57 |
| Portfolio | 128.64 | 140.29 | 2,465.24 |
| Rank history | 4.89 | 6.87 | 164.97 |

The earlier V2 figures came from a busier two-CPU host with 128 MB shared buffers, so the comparison shows the current margin against the targets, not a controlled speed-up. The job queue settled 160 jobs across 8 concurrent consumers in 382.76 ms, and the interrupted 25-page crawl resumed with 25 distinct fetches.

### Against the V2.1 targets

| Target | Status |
| --- | --- |
| Standard views p95 < 1 s | **VERIFIED** on this host (largest: snapshot reads during a rebuild, 387 ms) |
| Complex filtered views p95 < 2 s | **VERIFIED** (largest: filtered export, 197 ms) |
| Page evidence p95 < 2 s | **VERIFIED** (12.19 ms) |
| Cold snapshot does not block | **VERIFIED** (bounded 600 ms answer; no request waits for the full build) |
| Production hardware and concurrent multi-user load | **NOT VERIFIED**. A single shared host was used, and concurrency covered four readers. Repeat on target hardware before setting service levels. |

Reproduce:

```sh
export OWNVERO_RANK_TEST_PG_ADMIN_URL=postgres://ownvero_rank@127.0.0.1:5544/postgres
pnpm exec tsx scripts/benchmark-pages.ts > pages.json
OWNVERO_RANK_BENCHMARK_FILE=inventory.json pnpm exec tsx scripts/benchmark-inventories.ts
```
