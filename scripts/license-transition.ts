/**
 * Founder-run, offline tooling for moving customers from legacy v1 licence keys
 * (SIG-PERP-<TIER>-<CUST>-<6HEX>) to Ed25519-signed V2 keys
 * (SIG-PERP-V2-<TIER>-<CUST>-<SIG>). It changes nothing in Ownvero Rank itself:
 * v1 keys keep working until the founders approve retiring them
 * (docs/v2/LICENSE-TRANSITION.md).
 *
 *   pnpm exec tsx scripts/license-transition.ts keygen <dir>
 *   pnpm exec tsx scripts/license-transition.ts issue <private.pem> <register.csv> <out.csv>
 *   pnpm exec tsx scripts/license-transition.ts check <public.pem> <key-file>
 *
 * register.csv is the founders' own sales register, not keys presented by
 * customers: v1 keys can be computed by anyone, so a v1 key is only carried
 * over when it matches the tier and customer the register already records.
 * Columns: customer_code,tier[,v1_key]  (tier: starter | agency | enterprise)
 *
 * Keys are written to files with mode 0600 and never printed.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  evaluateLicense,
  generateLicenseSigningKeyPair,
  issueSignedPerpetualLicenseKey,
  type LicenseTier,
} from '../packages/contracts/src/licensing.js';

const TIERS: readonly LicenseTier[] = ['starter', 'agency', 'enterprise'];

function fail(message: string): never {
  console.error(`license-transition: ${message}`);
  process.exit(1);
}

function writeSecret(file: string, contents: string): void {
  if (fs.existsSync(file)) fail(`${file} already exists; refusing to overwrite it`);
  // 'wx' also refuses to overwrite a file created in the meantime.
  fs.writeFileSync(file, contents, { mode: 0o600, flag: 'wx' });
}

function cleanCode(code: string, max: number): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, max).padEnd(4, 'X');
}

function parseCsv(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'))
    .map((line) => line.split(',').map((cell) => cell.trim()));
}

function keygen(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const name of ['ownvero-rank-license-private.pem', 'ownvero-rank-license-public.pem']) {
    if (fs.existsSync(path.join(dir, name))) fail(`${path.join(dir, name)} already exists; refusing to overwrite it`);
  }
  const { publicKeyPem, privateKeyPem } = generateLicenseSigningKeyPair();
  writeSecret(path.join(dir, 'ownvero-rank-license-private.pem'), privateKeyPem);
  fs.writeFileSync(path.join(dir, 'ownvero-rank-license-public.pem'), publicKeyPem, { flag: 'wx' });
  console.log(`Wrote ${path.join(dir, 'ownvero-rank-license-private.pem')} (keep offline) and ownvero-rank-license-public.pem`);
}

function issue(privatePath: string, registerPath: string, outPath: string): void {
  const privateKeyPem = fs.readFileSync(privatePath, 'utf8');
  const publicKeyPem = crypto.createPublicKey(privateKeyPem).export({ type: 'spki', format: 'pem' }).toString();
  const rows = parseCsv(fs.readFileSync(registerPath, 'utf8'));
  const header = rows.shift();
  if (!header || header[0] !== 'customer_code' || header[1] !== 'tier') {
    fail('register must start with the header customer_code,tier[,v1_key]');
  }

  const out: string[] = ['customer_code,tier,v1_key,v1_status,v2_key'];
  const counts = { issued: 0, carriedOver: 0, refused: 0 };
  const seen = new Set<string>();
  for (const [rawCode = '', rawTier = '', v1Key = ''] of rows) {
    const tier = rawTier.toLowerCase() as LicenseTier;
    const code = cleanCode(rawCode, 10);
    if (!TIERS.includes(tier) || rawCode.length === 0) {
      counts.refused += 1;
      out.push(`${rawCode},${rawTier},${v1Key},refused: unknown tier or empty customer,`);
      continue;
    }
    if (seen.has(code)) {
      counts.refused += 1;
      out.push(`${rawCode},${tier},${v1Key},refused: duplicate customer code ${code},`);
      continue;
    }
    seen.add(code);

    let v1Status = 'none';
    if (v1Key) {
      const v1 = evaluateLicense(null, v1Key, { publicKeyPem });
      const v1Code = v1Key.split('-')[3] ?? '';
      if (v1.verificationMode !== 'checksum_offline' || !v1.valid) {
        counts.refused += 1;
        out.push(`${rawCode},${tier},${v1Key},refused: not a valid v1 key,`);
        continue;
      }
      if (v1.tier !== tier || v1Code !== cleanCode(rawCode, 8)) {
        counts.refused += 1;
        out.push(`${rawCode},${tier},${v1Key},refused: v1 key does not match the register (${v1.tier}/${v1Code}),`);
        continue;
      }
      v1Status = 'matches register';
      counts.carriedOver += 1;
    }

    const v2Key = issueSignedPerpetualLicenseKey(tier, rawCode, privateKeyPem);
    const check = evaluateLicense(null, v2Key, { publicKeyPem });
    if (!check.valid || check.verificationMode !== 'ed25519_offline' || check.tier !== tier) {
      fail(`issued key for ${code} did not verify; nothing was written`);
    }
    counts.issued += 1;
    out.push(`${rawCode},${tier},${v1Key},${v1Status},${v2Key}`);
  }

  writeSecret(outPath, `${out.join('\n')}\n`);
  console.log(
    `Issued ${counts.issued} V2 keys (${counts.carriedOver} replace a matching v1 key), refused ${counts.refused}. ` +
      `Keys are in ${outPath} (mode 0600).`,
  );
  if (counts.refused > 0) process.exitCode = 2;
}

function check(publicPath: string, keyPath: string): void {
  const publicKeyPem = fs.readFileSync(publicPath, 'utf8');
  const key = fs.readFileSync(keyPath, 'utf8').trim();
  const result = evaluateLicense(null, key, { publicKeyPem });
  console.log(JSON.stringify({ valid: result.valid, tier: result.tier, verificationMode: result.verificationMode, reason: result.reason }));
  if (!result.valid) process.exitCode = 1;
}

const [command, ...args] = process.argv.slice(2);
if (command === 'keygen' && args.length === 1) keygen(args[0]!);
else if (command === 'issue' && args.length === 3) issue(args[0]!, args[1]!, args[2]!);
else if (command === 'check' && args.length === 2) check(args[0]!, args[1]!);
else fail('usage: keygen <dir> | issue <private.pem> <register.csv> <out.csv> | check <public.pem> <key-file>');
