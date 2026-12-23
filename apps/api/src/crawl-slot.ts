import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { sql, type OwnveroRankDb } from '@ownvero-rank/db';

/** One database clock across jobs, tenants, protocols and ports. Never reserve future
 * slots in advance. A stalled process must compete again when it wakes. */
export async function waitForCrawlSlot(db: OwnveroRankDb, hostname: string, delayMs: number, signal: AbortSignal) {
  const key = createHash('sha256').update(hostname.toLowerCase().replace(/\.$/, '')).digest('hex');
  const delay = Math.max(100, Math.min(2000, delayMs));
  for (;;) {
    signal.throwIfAborted();
    const result = await db.execute(sql`
      INSERT INTO crawl_host_slots(host_key, next_request_at)
      VALUES (${key}, clock_timestamp() + ${delay} * interval '1 millisecond')
      ON CONFLICT(host_key) DO UPDATE
      SET next_request_at = clock_timestamp() + ${delay} * interval '1 millisecond'
      WHERE crawl_host_slots.next_request_at <= clock_timestamp()
      RETURNING host_key
    `);
    signal.throwIfAborted();
    if (result.rows.length) return;
    await sleep(Math.min(delay, 250), undefined, { signal });
  }
}
