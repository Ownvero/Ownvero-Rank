import fs from 'node:fs';
import type { PgliteDatabase } from 'drizzle-orm/pglite';
import { drizzle as drizzlePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { runMigrations } from './migrations.js';
import * as schema from './schema.js';

export type OwnveroRankDb = PgliteDatabase<typeof schema> | NodePgDatabase<typeof schema>;

export interface DatabaseHandle {
  db: OwnveroRankDb;
  driver: 'pglite' | 'postgres';
  execRaw: (sqlText: string) => Promise<void>;
  close: () => Promise<void>;
}

export interface CreateDatabaseOptions {
  /** Pooled application connection (Neon: DATABASE_URL). */
  databaseUrl?: string;
  /** Direct connection used only for migrations (Neon: DATABASE_URL_UNPOOLED). Defaults to databaseUrl. */
  migrationUrl?: string;
  pglitePath?: string;
  /** Apply pending migrations on connect (default true). Serverless entrypoints pass false and migrate at build. */
  runMigrations?: boolean;
  /** node-postgres pool size. Keep small on serverless (Neon's pooler multiplexes). */
  poolMax?: number;
}

function isPostgresUrl(url: string | undefined): url is string {
  return Boolean(url && (url.startsWith('postgres://') || url.startsWith('postgresql://')));
}

/** Applies migrations over a single dedicated (unpooled) connection. */
export async function migratePostgres(connectionString: string): Promise<{ applied: string[] }> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    return await runMigrations({
      exec: async (sqlText) => {
        await client.query(sqlText);
      },
      query: async <T,>(sqlText: string, params?: unknown[]) => (await client.query(sqlText, params)).rows as T[],
    });
  } finally {
    await client.end();
  }
}

export async function createDatabase(options: CreateDatabaseOptions = {}): Promise<DatabaseHandle> {
  const url = options.databaseUrl ?? process.env.DATABASE_URL;
  const shouldMigrate = options.runMigrations ?? true;
  if (isPostgresUrl(url)) {
    const migrationUrl = options.migrationUrl ?? process.env.DATABASE_URL_UNPOOLED ?? url;
    if (shouldMigrate) await migratePostgres(migrationUrl);
    const pool = new pg.Pool({
      connectionString: url,
      max: options.poolMax ?? Number(process.env.OWNVERO_RANK_PG_POOL_MAX ?? 10),
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000,
    });
    pool.on('error', (err) => console.error('[Ownvero Rank DB] idle client error', err.message));
    const db = drizzlePg(pool, { schema });
    return {
      db,
      driver: 'postgres',
      execRaw: async (s) => {
        await pool.query(s);
      },
      close: async () => {
        await pool.end();
      },
    };
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'PostgreSQL DATABASE_URL (postgres:// or postgresql://) is required in production. Ephemeral PGlite storage is forbidden for production customer data.',
    );
  }

  const dataDir = options.pglitePath ?? process.env.OWNVERO_RANK_PGLITE_PATH ?? 'memory://';
  if (dataDir !== 'memory://') {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  // Loaded lazily so Postgres-only deployments (Vercel/Neon) never bundle the WASM engine.
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle: drizzlePglite } = await import('drizzle-orm/pglite');
  const client = dataDir === 'memory://' ? new PGlite() : new PGlite(dataDir);
  await client.waitReady;
  if (shouldMigrate) {
    await runMigrations({
      exec: async (sqlText) => {
        await client.exec(sqlText);
      },
      query: async <T,>(sqlText: string, params?: unknown[]) => (await client.query<T>(sqlText, params)).rows,
    });
  }
  const db = drizzlePglite(client, { schema });
  return {
    db,
    driver: 'pglite',
    execRaw: async (s) => {
      await client.exec(s);
    },
    close: async () => {
      await client.close();
    },
  };
}
