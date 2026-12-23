import { migratePostgres } from '@ownvero-rank/db';

/** Applies pending migrations over the direct (unpooled) connection. Safe to run concurrently. */
const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
if (!url) {
  console.error('[Ownvero Rank migrate] DATABASE_URL_UNPOOLED or DATABASE_URL is required');
  process.exit(1);
}
migratePostgres(url)
  .then(({ applied }) => console.log(`[Ownvero Rank migrate] ${applied.length ? `applied ${applied.join(', ')}` : 'up to date'}`))
  .catch((err) => {
    console.error('[Ownvero Rank migrate] failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
