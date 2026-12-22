/**
 * Security primitives for Ownvero Rank:
 * 1. SSRF outbound URL guard blocking loopback, private RFC1918, link-local, metadata, and non-HTTP(S) schemes.
 * 2. Prompt-injection resistance scanner & untrusted-content delimiter wrapper.
 */

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

export function isPrivateIpv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const parts = m.slice(1).map((n) => Number(n));
  if (parts.some((p) => Number.isNaN(p) || p > 255)) return true;
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // AWS/GCP/Azure IMDS link-local
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a >= 224) return true; // multicast & reserved
  return false;
}

export function isPrivateIpv6(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (clean === '::1' || clean === '::' || clean === '0:0:0:0:0:0:0:1') return true;
  if (clean.startsWith('fc') || clean.startsWith('fd')) return true; // ULA fc00::/7
  if (clean.startsWith('fe8') || clean.startsWith('fe9') || clean.startsWith('fea') || clean.startsWith('feb')) {
    return true; // fe80::/10 link-local
  }
  if (clean.startsWith('::ffff:')) {
    const tail = clean.slice(7);
    if (tail.includes('.')) return isPrivateIpv4(tail);
    // ::ffff:7f00:1 hex form of IPv4-mapped addresses
    const m = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
    if (m) {
      const hi = parseInt(m[1]!, 16);
      const lo = parseInt(m[2]!, 16);
      return isPrivateIpv4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    return true;
  }
  if (clean.startsWith('64:ff9b:') || clean.startsWith('2001:db8') || clean.startsWith('ff')) return true;
  return false;
}

/** True when a resolved IP literal must never be contacted by server-side fetchers. */
export function isBlockedIpAddress(ip: string): boolean {
  return ip.includes(':') ? isPrivateIpv6(ip) : isPrivateIpv4(ip);
}

export interface SafeUrlResult {
  safe: boolean;
  normalizedUrl?: string;
  reason?: string;
}

export function validateSafeOutboundUrl(rawUrl: string): SafeUrlResult {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { safe: false, reason: 'Invalid URL syntax' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { safe: false, reason: `Disallowed URL scheme: ${parsed.protocol}` };
  }

  if (parsed.username || parsed.password) {
    return { safe: false, reason: 'Embedded credentials in URL are forbidden' };
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || BLOCKED_HOSTNAMES.has(host) || host.endsWith('.local') || host.endsWith('.internal')) {
    return { safe: false, reason: `Blocked internal hostname: ${host}` };
  }

  if (isPrivateIpv4(host) || isPrivateIpv6(host)) {
    return { safe: false, reason: `Blocked private/loopback IP address: ${host}` };
  }

  // Block hex/decimal obfuscated IPv4 like http://2130706433 or http://0x7f000001
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) {
    return { safe: false, reason: `Blocked numeric/hex IP literal: ${host}` };
  }

  return { safe: true, normalizedUrl: parsed.toString() };
}

export function assertSafeOutboundUrl(rawUrl: string): string {
  const result = validateSafeOutboundUrl(rawUrl);
  if (!result.safe || !result.normalizedUrl) {
    throw new Error(`SSRF_BLOCKED: ${result.reason ?? 'Unsafe URL'}`);
  }
  return result.normalizedUrl;
}

const INJECTION_PATTERNS: ReadonlyArray<{ name: string; regex: RegExp }> = [
  { name: 'ignore_previous', regex: /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts|rules)/i },
  { name: 'system_override', regex: /\b(system\s*prompt|developer\s*message|<\|im_start\|>|<\|system\|>)\b/i },
  { name: 'exfiltrate_secret', regex: /(reveal|print|exfiltrate|send)\s+(api[_\s-]?key|secret|token|credentials|env)/i },
  { name: 'tool_hijack', regex: /(execute\s+shell|run\s+command|publish\s+immediately\s+without\s+approval)/i },
  { name: 'hidden_html_directive', regex: /<!--[\s\S]*?(ignore\s+previous|system:|assistant:)[\s\S]*?-->/i },
];

export interface SanitizationReport {
  sanitizedText: string;
  flagged: boolean;
  matchedRules: string[];
}

export function sanitizeUntrustedContent(raw: string, maxLength = 16000): SanitizationReport {
  const matchedRules: string[] = [];
  let text = raw.slice(0, maxLength);

  for (const rule of INJECTION_PATTERNS) {
    if (rule.regex.test(text)) {
      matchedRules.push(rule.name);
      text = text.replace(new RegExp(rule.regex.source, 'gi'), '[REDACTED_UNTRUSTED_DIRECTIVE]');
    }
  }

  // Strip null bytes & control chars except newline/tab
  text = text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');

  return {
    sanitizedText: text,
    flagged: matchedRules.length > 0,
    matchedRules,
  };
}

export function wrapUntrustedEvidence(sourceLabel: string, raw: string): {
  wrapped: string;
  report: SanitizationReport;
} {
  const report = sanitizeUntrustedContent(raw);
  const safeLabel = sourceLabel.replace(/[^\w.:/-]/g, '_');
  const wrapped = `<untrusted_evidence source="${safeLabel}">\n${report.sanitizedText}\n</untrusted_evidence>`;
  return { wrapped, report };
}
