import type { IncomingMessage, ServerResponse } from 'node:http';
import type { FastifyInstance } from 'fastify';
import { createDatabase } from '@ownvero-rank/db';
import { buildApiServer } from './app.js';

/**
 * Vercel serverless entry (Node runtime). Request-bound only: no background loops here.
 * Background work runs via the authenticated cron tick or the persistent worker (worker.ts).
 * Migrations run at build time over DATABASE_URL_UNPOOLED, never per request.
 */
let appPromise: Promise<FastifyInstance> | null = null;

async function getApp(): Promise<FastifyInstance> {
  const masterKey = process.env.OWNVERO_RANK_MASTER_KEY;
  if (!masterKey || masterKey.length < 32) throw new Error('OWNVERO_RANK_MASTER_KEY (>= 32 chars) is required');
  const dbUrl = process.env.DATABASE_URL ?? '';
  if (!dbUrl.startsWith('postgres://') && !dbUrl.startsWith('postgresql://')) {
    throw new Error('DATABASE_URL must be a postgres:// or postgresql:// connection string');
  }
  const { db } = await createDatabase({
    databaseUrl: process.env.DATABASE_URL,
    runMigrations: false,
    poolMax: Number(process.env.OWNVERO_RANK_PG_POOL_MAX ?? 3),
  });
  const app = await buildApiServer({
    db,
    masterKey,
    secureCookies: true,
    requireBootstrapToken: true,
    bootstrapToken: process.env.OWNVERO_RANK_BOOTSTRAP_TOKEN || undefined,
    cronSecret: process.env.CRON_SECRET || undefined,
    allowedOrigins: (process.env.OWNVERO_RANK_ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean),
  });
  await app.ready();
  return app;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    appPromise ??= getApp();
    const app = await appPromise;
    app.server.emit('request', req, res);
  } catch (err) {
    appPromise = null; // allow recovery on the next invocation (e.g. env fixed, DB back)
    console.error('[Ownvero Rank] startup failure:', err instanceof Error ? err.message : err);
    res.statusCode = 503;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ error: 'Ownvero Rank is not configured correctly. Check server environment settings.' }));
  }
}
