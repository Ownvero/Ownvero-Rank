import crypto from 'node:crypto';
import pg from 'pg';
import { createDatabase, type DatabaseHandle } from './client.js';

/**
 * Test helper: an isolated, migrated database.
 * - Default: in-memory PGlite.
 * - With OWNVERO_RANK_TEST_PG_ADMIN_URL (e.g. postgres://user@host:5432/postgres): a throwaway real
 *   PostgreSQL database, created and dropped per call, so concurrency is exercised for real.
 */
/** `url` is set for a real PostgreSQL database, so a child process can connect to the same one. */
export async function createTestDatabase(opts: { real?: boolean } = {}): Promise<DatabaseHandle & { kind: 'pglite' | 'postgres'; url?: string }> {
  const admin = process.env.OWNVERO_RANK_TEST_PG_ADMIN_URL;
  if (!admin || opts.real === false) {
    return { ...(await createDatabase({ pglitePath: 'memory://' })), kind: 'pglite' };
  }
  const name = `ownvero_rank_t_${crypto.randomBytes(5).toString('hex')}`;
  const adminClient = new pg.Client({ connectionString: admin });
  await adminClient.connect();
  await adminClient.query(`CREATE DATABASE ${name}`);
  await adminClient.end();
  const url = new URL(admin);
  url.pathname = `/${name}`;
  const handle = await createDatabase({ databaseUrl: url.toString(), poolMax: 20 });
  return {
    ...handle,
    kind: 'postgres',
    url: url.toString(),
    close: async () => {
      await handle.close();
      const c = new pg.Client({ connectionString: admin });
      await c.connect();
      await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await c.end();
    },
  };
}
