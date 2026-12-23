# Ownvero Rank V2 local performance evidence

See the [14 December scale and concurrency results](PERFORMANCE-COMPLETION.md) for the updated branch and shared-host limitations.

12 December 2026 · [Raw samples and database settings](evidence/inventory.json) · [Reproduction script](../../scripts/benchmark-inventories.ts)

**The p95 for a single keyword's history fell from 223.80 ms to 2.55 ms** across two fresh local databases containing a million snapshots each. Migration 0007 added an index aligned with the detail query. There is a write and storage trade-off. History loading took 26.54 seconds in the second run, compared with 14.57 seconds on 0006. Both runs shared the machine with other development work, so this comparison cannot isolate the index's contribution to load time.

## What ran

- **Live verified locally** on PostgreSQL 17.3 with migrations 0001–0007, Node 22.23.4, pnpm 12.21.0, Darwin 27.2.0 arm64, Apple M2, eight logical CPUs and 8 GiB RAM. Both database and client ran on the same shared development machine. PostgreSQL had 128 MB shared buffers, 4 MB work memory, fsync on and synchronous commit on.
- **Simulated inputs** comprised one isolated workspace and project, 100,000 distinct URL audit rows, 100,000 current terms and ten dated rank snapshots per term. The million rows represent keyword history. No public sites were crawled or paid providers invoked. The query and queue timings came from real execution against those records.
- The Node process started the run at **179.44 MiB RSS** and peaked at **191.28 MiB RSS** including Fastify, test driver and in-process response buffering. These figures exclude the PostgreSQL server and OS cache. The test did not measure browser memory.

## Inventory load

| Relation | Rows | Insert time | Rows/s | Total size including indexes |
| --- | ---: | ---: | ---: | ---: |
| Page audits | 100,000 | 2.62 s | 38,097 | 42.26 MiB |
| Current keywords | 100,000 | 1.64 s | 60,829 | 44.72 MiB |
| Historical rank snapshots | 1,000,000 | 26.54 s | 37,673 | 360.09 MiB |

PostgreSQL generated rows in place using set-based inserts with foreign keys and indexes enabled. History loaded in ten batches. Timings exclude migration, subsequent statistics collection and count checks. Actual CSV ingestion, provider collection and live crawling have different overheads. These fixtures use compact records with empty SERP details and defect arrays, so storage and memory for evidence-rich records could be materially larger.

## Authenticated API timings

| Operation | Requests | p50 | p95 | Maximum | Largest response |
| --- | ---: | ---: | ---: | ---: | ---: |
| Demand-sorted grid, 25 of 100,000 | 20 | 5.18 ms | 8.23 ms | 10.02 ms | 9,236 B |
| Filtered grid, page 90 of 100 | 20 | 25.93 ms | 27.11 ms | 27.25 ms | 9,186 B |
| Full filtered CSV, 2,500 matches | 4 | 62.91 ms | 75.20 ms | 75.20 ms | 382,335 B |
| Workspace overview | 20 | 14.41 ms | 16.74 ms | 17.47 ms | 266,563 B |
| Portfolio, adjacent 30-day windows | 20 | 134.91 ms | 143.58 ms | 151.40 ms | 527 B |
| Keyword history, migration 0006 | 20 | 189.20 ms | 223.80 ms | 503.98 ms | 2,294 B |
| Same history with test index on 0006 | 20 | 1.43 ms | 2.00 ms | 2.23 ms | 2,294 B |
| Keyword history, migration 0007 | 20 | 2.17 ms | 2.55 ms | 2.93 ms | 2,294 B |

Each operation had one excluded warm-up followed by serial Fastify injection through the real authenticated routes. The timer includes authentication, project scoping, database queries and serialisation. It excludes browser rendering, transport and post-response assertions. Percentiles use nearest rank. Four exports only establish a short sample and the p95 equals the maximum. The sample sizes cannot establish a service-level guarantee.

The filter combined commercial intent, demo origin and the literal substring `topic 1`, sorted by rank. The test checked page 90 against the expected total and verified that the CSV had 2,500 data rows. It checked that `view=workspace` returned 200 keywords and 100 audits with full counts of 100,000 each. This bound applies to those two collections. Full legacy reads, large answer histories, jobs and other unbounded overview fields still require separate measurement.

The earlier 0006 run repeated the history sequence after building a disposable B-tree on `rank_snapshots (tenant_id, project_id, market, lower(term), observed_at DESC)`. This took 2.36 seconds and 82.48 MiB to build over existing records. The original index covers tenant, project and observation time, so filtering by term can visit many unrelated snapshots. The additional index aligns the equality predicates with the ordering.

The second run used the actual migration 0007 from a fresh installation and the same test terms. It verified ten timestamps in descending order per term. The installed index occupied 119.75 MiB after loading, included in the table size above. Allow for disk space and [blocked writes during a standard index build](https://www.postgresql.org/docs/17/sql-createindex.html) on an existing deployment. Test a maintenance window on a restored copy before a large rollout. The top-level JSON contains the 0007 run and `comparison0006` preserves the original measurements including the trial index.

## Concurrent queue and recovery

Eight independent asynchronous workers enqueued **160** jobs against one project's budget and then drained the queue. Reservation took 50.87 ms across all jobs, and claiming plus settling took 102.77 ms. Whole-run throughput was **1,041.40 jobs/s** in 153.64 ms. Every ID was claimed once, all reservations were released and the final spend matched the fixture. These jobs only exercise queue transactions. Remote execution, worker processes and multi-host contention were outside this test.

A separate 25-page crawl used synthetic HTML and the production crawler with a PostgreSQL checkpoint after each page. The harness interrupted after page ten with a 33,160-byte JSON checkpoint and forced lease expiry. Reclaim took **0.84 ms**. The resumed worker completed the remaining pages and settled the job within **20.99 ms** including reclaim. The stale checkpoint write failed, robots policy was read twice and all 25 page fetches were unique. This checks recovery at a saved boundary. It excludes network delay, production request spacing, waiting for natural lease expiry and the final worker's page-audit materialisation. The worker integration test in [crawl-jobs.test.ts](../../apps/api/src/crawl-jobs.test.ts) covers the final commit path.

## Reproduce

From the repository root, install the locked workspace dependencies, provision a local test PostgreSQL cluster with permission to create temporary databases, and set `OWNVERO_RANK_TEST_PG_ADMIN_URL` to its loopback administration URL. Use a test-only credential and check free space on the database volume for data, temporary files and write-ahead logs. The measured machine had 28 GiB free before the run.

```sh
pnpm exec tsx scripts/benchmark-inventories.ts
```

The script requires a loopback URL without query parameters. It clears production connection overrides for its own process, creates a temporary database with `createTestDatabase({ real: true })` and drops that database on exit through the cleanup handler. It replaces the evidence JSON with the current run only after the checks and cleanup succeed. Use Git history to retrieve the archived prior comparison after a rerun. Rerun on target hardware with representative payloads and concurrent reads before setting customer-facing capacity targets.
