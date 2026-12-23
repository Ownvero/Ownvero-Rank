import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createDatabase, DEMO_TENANT_ID, seedDemoWorkspace, upsertMembership } from '@ownvero-rank/db';
import { buildApiServer } from './app.js';

const PORT = Number(process.env.PORT ?? 4000);
const HOST = process.env.HOST ?? '127.0.0.1';
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const DATA_DIR = process.env.OWNVERO_RANK_DATA_DIR ?? '.ownvero-rank-data';

/**
 * Production: OWNVERO_RANK_MASTER_KEY is mandatory (>= 32 chars) — startup fails closed without it.
 * Development: a random key is generated once and persisted with 0600 permissions.
 */
function resolveMasterKey(): string {
  const fromEnv = process.env.OWNVERO_RANK_MASTER_KEY;
  if (fromEnv) {
    if (fromEnv.length < 32) throw new Error('OWNVERO_RANK_MASTER_KEY must be at least 32 characters');
    return fromEnv;
  }
  if (IS_PRODUCTION) throw new Error('OWNVERO_RANK_MASTER_KEY is required in production (generate: openssl rand -base64 48)');
  const keyPath = path.join(DATA_DIR, 'master.key');
  if (fs.existsSync(keyPath)) return fs.readFileSync(keyPath, 'utf8').trim();
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const key = crypto.randomBytes(48).toString('base64');
  fs.writeFileSync(keyPath, key, { mode: 0o600 });
  console.warn(`[Ownvero Rank API] Generated development master key at ${keyPath}. Set OWNVERO_RANK_MASTER_KEY in production.`);
  return key;
}

async function main() {
  const masterKey = resolveMasterKey();
  const bootstrapToken = process.env.OWNVERO_RANK_BOOTSTRAP_TOKEN;
  if (IS_PRODUCTION && !bootstrapToken) {
    console.warn('[Ownvero Rank API] OWNVERO_RANK_BOOTSTRAP_TOKEN is not set: first-owner setup is locked until it is configured.');
  }

  const dbHandle = await createDatabase({
    databaseUrl: process.env.DATABASE_URL,
    pglitePath: process.env.OWNVERO_RANK_PGLITE_PATH ?? path.join(DATA_DIR, 'pglite'),
  });

  // Demo data is opt-in, development-only and fictional.
  const seedDemo = process.env.OWNVERO_RANK_SEED_DEMO === 'true' && !IS_PRODUCTION;
  if (process.env.OWNVERO_RANK_SEED_DEMO === 'true' && IS_PRODUCTION) {
    console.warn('[Ownvero Rank API] OWNVERO_RANK_SEED_DEMO ignored in production.');
  }
  if (seedDemo) await seedDemoWorkspace(dbHandle.db);

  const app = await buildApiServer({
    db: dbHandle.db,
    masterKey,
    enableLogger: true,
    secureCookies: IS_PRODUCTION || process.env.OWNVERO_RANK_SECURE_COOKIES === 'true',
    allowedOrigins: (process.env.OWNVERO_RANK_ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean),
    bootstrapToken,
    requireBootstrapToken: IS_PRODUCTION,
    cronSecret: process.env.CRON_SECRET,
    onBootstrap: seedDemo ? (userId) => upsertMembership(dbHandle.db, DEMO_TENANT_ID, userId, 'owner') : undefined,
  });

  await app.listen({ port: PORT, host: HOST });
  console.log(`[Ownvero Rank API] Listening on http://${HOST}:${PORT} (driver=${dbHandle.driver}, demo=${seedDemo})`);

  const shutdown = async () => {
    await app.close();
    await dbHandle.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[Ownvero Rank API] Fatal startup error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
