// Vercel build: migrate (unpooled) → build web → bundle API → emit Build Output API v3.
// https://vercel.com/docs/build-output-api/v3
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, '.vercel/output');
const run = (cmd, cwd = root) => execSync(cmd, { cwd, stdio: 'inherit', env: process.env });

const migrationUrl = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
if (migrationUrl) {
  run('pnpm --filter @ownvero-rank/api exec tsx src/migrate.ts');
} else {
  console.warn('[build-vercel] No DATABASE_URL_UNPOOLED/DATABASE_URL at build time: skipping migrations.');
}

run('pnpm --filter @ownvero-rank/web build');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'functions/api.func'), { recursive: true });
fs.cpSync(path.join(root, 'apps/web/dist'), path.join(out, 'static'), { recursive: true });

run(`node bundle.mjs vercel`, path.join(root, 'apps/api'));
fs.copyFileSync(path.join(root, 'apps/api/dist/vercel.mjs'), path.join(out, 'functions/api.func/index.mjs'));
fs.writeFileSync(path.join(out, 'functions/api.func/package.json'), JSON.stringify({ type: 'module' }));
fs.writeFileSync(
  path.join(out, 'functions/api.func/.vc-config.json'),
  JSON.stringify({ runtime: 'nodejs22.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, maxDuration: 60 }, null, 2),
);

const config = {
  version: 3,
  routes: [
    {
      src: '/(.*)',
      headers: {
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'referrer-policy': 'strict-origin-when-cross-origin',
        'strict-transport-security': 'max-age=31536000; includeSubDomains',
        'permissions-policy': 'camera=(), microphone=(), geolocation=()',
      },
      continue: true,
    },
    { src: '/assets/(.*)', headers: { 'cache-control': 'public, max-age=31536000, immutable' }, continue: true },
    { src: '/api/(.*)', dest: '/api' },
    { handle: 'filesystem' },
    { src: '/(.*)', dest: '/index.html' },
  ],
  // Daily is the Hobby-plan maximum. On Pro, tighten (e.g. "*/15 * * * *") or run the Docker worker.
  crons: [{ path: '/api/cron/tick', schedule: process.env.OWNVERO_RANK_CRON_SCHEDULE ?? '0 5 * * *' }],
};
fs.writeFileSync(path.join(out, 'config.json'), JSON.stringify(config, null, 2));
console.log('[build-vercel] .vercel/output ready');
