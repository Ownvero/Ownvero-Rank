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
export SIGNAL_TEST_PG_ADMIN_URL=postgres://signal@127.0.0.1:5544/postgres
SIGNAL_BENCHMARK_FILE=inventory.json pnpm exec tsx scripts/benchmark-inventories.ts
pnpm exec tsx scripts/benchmark-pages.ts > pages.json
pnpm exec tsx scripts/benchmark-reports.ts > reports.json
SIGNAL_CRAWL_SCALE=1 pnpm exec vitest run apps/api/src/crawl-jobs.test.ts -t 'staged URL'
```

---

## SIGNAL V2.1 Addendum — 100k-Page Snapshot & SQL Report Benchmarks (15 December 2026)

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

