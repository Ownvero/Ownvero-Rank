import crypto from 'node:crypto';

/**
 * Offline Perpetual License Key verification & commercial tier enforcement.
 * Zero external license-server dependencies: verifies Ed25519 cryptographic signatures
 * (v2 keys: SIG-PERP-V2-<TIER>-<CUSTOMER>-<BASE64URL_SIG>) and deterministic v1 keys
 * completely offline so customer-owned self-hosted deployments operate autonomously
 * without phone-home checks.
 *
 * Commercial cost separation:
 * The perpetual license grants software ownership/usage rights for Ownvero Rank itself.
 * Ongoing infrastructure hosting (PostgreSQL/Docker/Vercel), third-party search data
 * providers (e.g. DataForSEO), and AI model inference (BYOK) are customer-borne and
 * billed directly by each customer's chosen providers.
 */

export type LicenseTier = 'starter' | 'agency' | 'enterprise';

export const PERPETUAL_COST_SEPARATION_NOTICE =
  'Perpetual software license covers Ownvero Rank application usage rights offline with no vendor phone-home. Ongoing hosting, search-data APIs, and AI inference costs are separate and paid directly to your chosen BYOK providers.';

export interface LicenseEntitlements {
  tier: LicenseTier;
  maxProjects: number;
  maxMembers: number;
  whiteLabelReports: boolean;
  externalPublishConnectors: boolean;
  customMcpTokens: boolean;
  perpetual: true;
  valid: boolean;
  verificationMode: 'ed25519_offline' | 'checksum_offline' | 'demo_evaluation' | 'unlicensed_starter';
  costSeparationNotice: string;
  reason?: string;
}

const TIER_LIMITS: Record<LicenseTier, Omit<LicenseEntitlements, 'tier' | 'perpetual' | 'valid' | 'verificationMode' | 'costSeparationNotice' | 'reason'>> = {
  starter: {
    maxProjects: 3,
    maxMembers: 5,
    whiteLabelReports: false,
    externalPublishConnectors: true,
    customMcpTokens: true,
  },
  agency: {
    maxProjects: 25,
    maxMembers: 50,
    whiteLabelReports: true,
    externalPublishConnectors: true,
    customMcpTokens: true,
  },
  enterprise: {
    maxProjects: 500,
    maxMembers: 500,
    whiteLabelReports: true,
    externalPublishConnectors: true,
    customMcpTokens: true,
  },
};

function tierFromCode(code: string | undefined): LicenseTier | null {
  if (code === 'STR') return 'starter';
  if (code === 'AGY') return 'agency';
  if (code === 'ENT') return 'enterprise';
  return null;
}

function tierToCode(tier: LicenseTier): 'STR' | 'AGY' | 'ENT' {
  return tier === 'enterprise' ? 'ENT' : tier === 'agency' ? 'AGY' : 'STR';
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0').toUpperCase();
}

/** Generate an Ed25519 keypair for offline perpetual license issuance and verification. */
export function generateLicenseSigningKeyPair(): { publicKeyPem: string; privateKeyPem: string } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

/** Issue an offline-verifiable Ed25519-signed perpetual license key (v2). */
export function issueSignedPerpetualLicenseKey(tier: LicenseTier, customerCode: string, privateKeyPem: string): string {
  const cleanCode = customerCode.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10).padEnd(4, 'X');
  const payload = `SIG-PERP-V2-${tierToCode(tier)}-${cleanCode}`;
  const sig = crypto.sign(null, Buffer.from(payload, 'utf8'), privateKeyPem).toString('base64url');
  return `${payload}-${sig}`;
}

/** Issue a deterministic offline v1 perpetual license key (compatibility / self-hosted lab). */
export function issuePerpetualLicenseKey(tier: LicenseTier, customerCode: string): string {
  const cleanCode = customerCode.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8).padEnd(4, 'X');
  const payload = `SIG-PERP-${tierToCode(tier)}-${cleanCode}`;
  const sig = fnv1aHex(`${payload}:Ownvero Rank-OFFLINE-V1`).slice(0, 6);
  return `${payload}-${sig}`;
}

export interface EvaluateLicenseOptions {
  /** Optional Ed25519 SPKI PEM public key used to verify SIG-PERP-V2-* keys offline. */
  publicKeyPem?: string;
}

export function evaluateLicense(
  tierRaw: string | null | undefined,
  licenseKey: string | null | undefined,
  options: EvaluateLicenseOptions = {},
): LicenseEntitlements {
  const key = (licenseKey ?? '').trim();
  const publicKeyPem = options.publicKeyPem ?? process.env.OWNVERO_RANK_LICENSE_PUBLIC_KEY;

  // 1. Cryptographically signed Ed25519 offline perpetual license (SIG-PERP-V2-<TIER>-<CUST>-<SIG>)
  if (key.startsWith('SIG-PERP-V2-')) {
    const parts = key.split('-');
    if (parts.length >= 6) {
      const tier = tierFromCode(parts[3]);
      const payload = parts.slice(0, 5).join('-');
      const sigB64 = parts.slice(5).join('-');
      if (tier && publicKeyPem) {
        try {
          const ok = crypto.verify(null, Buffer.from(payload, 'utf8'), publicKeyPem, Buffer.from(sigB64, 'base64url'));
          if (ok) {
            return {
              tier,
              ...TIER_LIMITS[tier],
              perpetual: true,
              valid: true,
              verificationMode: 'ed25519_offline',
              costSeparationNotice: PERPETUAL_COST_SEPARATION_NOTICE,
              reason: `Verified offline Ed25519 perpetual ${tier} license`,
            };
          }
        } catch {
          // fall through to invalid signature downgrade
        }
      }
    }
    return {
      tier: 'starter',
      ...TIER_LIMITS.starter,
      perpetual: true,
      valid: false,
      verificationMode: 'unlicensed_starter',
      costSeparationNotice: PERPETUAL_COST_SEPARATION_NOTICE,
      reason: publicKeyPem
        ? 'Ed25519 license signature verification failed; downgraded to Starter entitlements.'
        : 'OWNVERO_RANK_LICENSE_PUBLIC_KEY is not configured to verify V2 signed keys; running Starter entitlements.',
    };
  }

  // 2. Deterministic offline v1 perpetual license (SIG-PERP-<TIER>-<CUST>-<6HEX>)
  if (key.startsWith('SIG-PERP-')) {
    const parts = key.split('-');
    if (parts.length === 5) {
      const embeddedTier = tierFromCode(parts[2]);
      const payload = parts.slice(0, 4).join('-');
      const expectedSig = fnv1aHex(`${payload}:Ownvero Rank-OFFLINE-V1`).slice(0, 6);
      if (embeddedTier && parts[4] === expectedSig) {
        return {
          tier: embeddedTier,
          ...TIER_LIMITS[embeddedTier],
          perpetual: true,
          valid: true,
          verificationMode: 'checksum_offline',
          costSeparationNotice: PERPETUAL_COST_SEPARATION_NOTICE,
          reason: `Verified offline perpetual ${embeddedTier} license`,
        };
      }
    }
    return {
      tier: 'starter',
      ...TIER_LIMITS.starter,
      perpetual: true,
      valid: false,
      verificationMode: 'unlicensed_starter',
      costSeparationNotice: PERPETUAL_COST_SEPARATION_NOTICE,
      reason: 'Invalid perpetual license key; downgraded to Starter entitlements until a valid key is configured.',
    };
  }

  // 3. Explicit fictional demo workspace key (dev-only seed)
  if (key === 'DEMO-NOT-A-LICENSE') {
    const demoTier: LicenseTier =
      tierRaw === 'enterprise' || tierRaw === 'agency' || tierRaw === 'starter'
        ? tierRaw
        : tierRaw === 'perpetual_agency'
          ? 'agency'
          : 'agency';
    return {
      tier: demoTier,
      ...TIER_LIMITS[demoTier],
      perpetual: true,
      valid: true,
      verificationMode: 'demo_evaluation',
      costSeparationNotice: PERPETUAL_COST_SEPARATION_NOTICE,
      reason: 'Demo evaluation workspace (fictional data)',
    };
  }

  // 4. Newly bootstrapped self-hosted workspace (SIG-<hex>) gets Starter perpetual entitlements until upgraded
  if (/^SIG-[A-F0-9]{8,}$/i.test(key)) {
    return {
      tier: 'starter',
      ...TIER_LIMITS.starter,
      perpetual: true,
      valid: true,
      verificationMode: 'unlicensed_starter',
      costSeparationNotice: PERPETUAL_COST_SEPARATION_NOTICE,
      reason: 'Self-hosted Starter perpetual workspace (activate an Agency or Enterprise key to raise quotas)',
    };
  }

  return {
    tier: 'starter',
    ...TIER_LIMITS.starter,
    perpetual: true,
    valid: false,
    verificationMode: 'unlicensed_starter',
    costSeparationNotice: PERPETUAL_COST_SEPARATION_NOTICE,
    reason: 'No valid license key configured; running Starter entitlements.',
  };
}
