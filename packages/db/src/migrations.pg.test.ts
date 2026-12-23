import { describe, expect, it } from 'vitest';
import pg from 'pg';
import { MIGRATIONS, migratePostgres, runMigrations } from './index.js';

const url = process.env.OWNVERO_RANK_TEST_PG_MIGRATION_URL;

describe.runIf(url)('migrations on real PostgreSQL', () => {
  it('applies once under concurrent runners, is idempotent, and detects tampering', async () => {
    const results = await Promise.all([migratePostgres(url!), migratePostgres(url!), migratePostgres(url!)]);
    expect(results.flatMap((r) => r.applied).sort()).toEqual(MIGRATIONS.map((m) => m.id).sort());
    expect((await migratePostgres(url!)).applied).toEqual([]);

    const client = new pg.Client({ connectionString: url });
    await client.connect();
    const ex = { exec: async (s: string) => void (await client.query(s)), query: async <T,>(s: string, p?: unknown[]) => (await client.query(s, p)).rows as T[] };
    await expect(runMigrations(ex, [{ ...MIGRATIONS[0]!, sql: MIGRATIONS[0]!.sql + '\n-- edited' }])).rejects.toThrow(/MIGRATION_TAMPERED/);
    const cols = await client.query("SELECT column_name FROM information_schema.columns WHERE table_name='projects' AND column_name='monthly_reserved_cents'");
    expect(cols.rowCount).toBe(1);
    await client.end();
  });

  it('rebuilds every expression index with the empty search_path that pg_dump restores use', async () => {
    await migratePostgres(url!);
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      const { rows } = await client.query<{ name: string }>(`
        SELECT c.relname AS name FROM pg_index i
        JOIN pg_class c ON c.oid = i.indexrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND i.indexprs IS NOT NULL ORDER BY 1`);
      expect(rows.map((r) => r.name)).toContain('page_lookup_citation_gin');
      await client.query("SET search_path = ''");
      for (const { name } of rows) await client.query(`REINDEX INDEX public.${client.escapeIdentifier(name)}`);
      const citations = JSON.stringify([
        { url: 'https://example.test/a', belongsToBrand: 'true' },
        { url: 'https://example.test/a', belongsToBrand: 'true' },
        { url: 'https://other.test/', belongsToBrand: 'false' },
      ]);
      const keys = await client.query<{ k: string[] }>('SELECT public.ownvero_rank_brand_citation_keys($1::jsonb) AS k', [citations]);
      const expected = await client.query<{ k: string }>('SELECT public.ownvero_rank_page_key($1) AS k', ['https://example.test/a']);
      expect(keys.rows[0]!.k).toEqual([expected.rows[0]!.k]);
    } finally {
      await client.end();
    }
  });
});
