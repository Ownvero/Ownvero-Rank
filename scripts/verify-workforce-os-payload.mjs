#!/usr/bin/env node
// Validate a captured Ownvero Rank -> Ownvero Automate delivery body with the real `action` zod schema
// from a read-only Ownvero/AI-WORKFORCE-OPERATING-SYSTEM checkout (lib/contracts.ts).
// Usage: node scripts/verify-workforce-os-payload.mjs <delivery.json> <path-to-ai-workforce-os-checkout>
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const [deliveryPath, repo] = process.argv.slice(2);
const require = createRequire(import.meta.url);
const zodEntry = require.resolve('zod', { paths: [path.resolve('packages/contracts'), process.cwd()] });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wfos-contract-'));
const out = path.join(dir, 'contracts.mjs');
await build({
  entryPoints: [path.join(repo, 'lib/contracts.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: out,
  alias: { zod: zodEntry },
  external: ['./catalogue'],
  logLevel: 'silent',
});
const { action } = await import(pathToFileURL(out).href);
const body = JSON.parse(fs.readFileSync(deliveryPath, 'utf8'));
const parsed = action.safeParse(body);
console.log(JSON.stringify({ schema: 'lib/contracts.ts#action', accepted: parsed.success, type: body.type, issues: parsed.success ? [] : parsed.error.issues }, null, 2));
process.exit(parsed.success ? 0 : 1);
