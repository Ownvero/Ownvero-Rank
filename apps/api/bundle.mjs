// Bundles the API entrypoints (workspace TypeScript included) into self-contained ESM files.
import { build } from 'esbuild';

const entries = process.argv.slice(2).length ? process.argv.slice(2) : ['server', 'worker', 'vercel', 'migrate'];
await build({
  entryPoints: Object.fromEntries(entries.map((e) => [e, `src/${e}.ts`])),
  outdir: process.env.OWNVERO_RANK_BUNDLE_OUT ?? 'dist',
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  // PGlite is loaded lazily and only for local/Docker use; pg-native is an optional pg add-on.
  external: ['@electric-sql/pglite', 'drizzle-orm/pglite', 'pg-native'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'info',
});
