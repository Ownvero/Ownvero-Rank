import crypto from 'node:crypto';
import { createDatabase } from '@ownvero-rank/db';
import { drainQueue } from './job-runtime.js';

/**
 * Persistent worker for crawling, monitoring and scheduled jobs (Docker / any long-running host).
 * Run as many replicas as needed: claims use FOR UPDATE SKIP LOCKED and schedule slots are idempotent.
 */
const workerId = `worker-${process.env.HOSTNAME ?? 'local'}-${crypto.randomUUID().slice(0, 6)}`;
let stopping = false;

async function main() {
  const masterKey = process.env.OWNVERO_RANK_MASTER_KEY;
  if (!masterKey || masterKey.length < 32) throw new Error('OWNVERO_RANK_MASTER_KEY (>= 32 chars) is required');
  const { db, close } = await createDatabase({
    databaseUrl: process.env.DATABASE_URL,
    migrationUrl: process.env.DATABASE_URL_UNPOOLED,
    pglitePath: process.env.OWNVERO_RANK_PGLITE_PATH,
    poolMax: 4,
  });
  const idleMs = Number(process.env.OWNVERO_RANK_WORKER_IDLE_MS ?? 5000);
  console.log(`[Ownvero Rank worker] ${workerId} started`);
  const shutdown = () => {
    stopping = true;
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  while (!stopping) {
    try {
      const s = await drainQueue({ db, masterKey, workerId, deadlineMs: 55_000, maxJobs: 50 });
      if (s.processed || s.schedulesEnqueued) console.log(`[Ownvero Rank worker] ${JSON.stringify(s)}`);
      if (!s.processed) await new Promise((r) => setTimeout(r, idleMs));
    } catch (err) {
      console.error('[Ownvero Rank worker] tick failed:', err instanceof Error ? err.message : err);
      await new Promise((r) => setTimeout(r, idleMs * 2));
    }
  }
  await close();
  console.log(`[Ownvero Rank worker] ${workerId} stopped`);
}

main().catch((err) => {
  console.error('[Ownvero Rank worker] fatal:', err instanceof Error ? err.message : err);
  process.exit(1);
});
