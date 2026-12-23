import { guardedHttps } from './safe-http.js';

export type OAuthProviderId = 'google_gsc' | 'google_ga4' | 'google_gbp' | 'google_merchant' | 'bing_webmaster';

export interface OAuthTokenRecord {
  accessToken: string;
  refreshToken?: string | null;
  expiresAt?: Date | null;
  clientId?: string | null;
  clientSecret?: string | null;
  tokenEndpoint?: string | null;
}

export interface RefreshedOAuthToken {
  accessToken: string;
  refreshToken?: string;
  expiresAt: Date;
  tokenType: string;
  scope?: string;
}

const DEFAULT_TOKEN_ENDPOINTS: Record<OAuthProviderId, string> = {
  google_gsc: 'https://oauth2.googleapis.com/token',
  google_ga4: 'https://oauth2.googleapis.com/token',
  google_gbp: 'https://oauth2.googleapis.com/token',
  google_merchant: 'https://oauth2.googleapis.com/token',
  bing_webmaster: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
};

const REFRESH_BUFFER_MS = 5 * 60 * 1000; // renew proactively 5 minutes before expiry
const inFlightRefreshes = new Map<string, Promise<RefreshedOAuthToken>>();

export function isOAuthTokenExpiring(expiresAt: Date | null | undefined, nowMs = Date.now()): boolean {
  if (!expiresAt) return false;
  return expiresAt.getTime() - nowMs <= REFRESH_BUFFER_MS;
}

/**
 * Performs a single-flight OAuth 2.0 refresh_token grant with SSRF-protected HTTPS transport.
 * Concurrent callers for the same `(scopeKey)` share one in-flight network request.
 */
export async function refreshOAuthAccessToken(params: {
  scopeKey: string;
  provider: OAuthProviderId;
  refreshToken: string;
  clientId: string;
  clientSecret: string;
  tokenEndpoint?: string;
  fetchImpl?: typeof fetch;
}): Promise<RefreshedOAuthToken> {
  const existing = inFlightRefreshes.get(params.scopeKey);
  if (existing) return existing;

  const work = (async () => {
    const endpoint = params.tokenEndpoint?.trim() || DEFAULT_TOKEN_ENDPOINTS[params.provider];
    const parsed = new URL(endpoint);
    const allowLoopback =
      process.env.OWNVERO_RANK_ALLOW_LOOPBACK_INTEGRATIONS_FOR_TESTS === '1' &&
      ['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname);
    if (parsed.protocol !== 'https:' && !allowLoopback) {
      throw new Error('OAUTH_INSECURE_ENDPOINT: OAuth token endpoint must use HTTPS.');
    }
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: params.refreshToken,
      client_id: params.clientId,
      client_secret: params.clientSecret,
    });
    const fetchFn = params.fetchImpl ?? (allowLoopback ? fetch : guardedHttps);
    const resp = await fetchFn(endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
    });
    if (!resp.ok) {
      throw new Error(`OAUTH_REFRESH_FAILED: ${params.provider} returned HTTP ${resp.status}`);
    }
    const json = (await resp.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      token_type?: string;
      scope?: string;
    };
    if (!json.access_token || typeof json.access_token !== 'string') {
      throw new Error('OAUTH_REFRESH_INVALID: Provider response omitted access_token.');
    }
    const ttlSec = Number.isFinite(json.expires_in) && (json.expires_in ?? 0) > 0 ? Number(json.expires_in) : 3600;
    return {
      accessToken: json.access_token,
      refreshToken: typeof json.refresh_token === 'string' && json.refresh_token.trim() ? json.refresh_token : undefined,
      expiresAt: new Date(Date.now() + ttlSec * 1000),
      tokenType: json.token_type || 'Bearer',
      scope: json.scope,
    };
  })();

  inFlightRefreshes.set(params.scopeKey, work);
  try {
    return await work;
  } finally {
    inFlightRefreshes.delete(params.scopeKey);
  }
}

export type BuyerJourneyStage = 'awareness' | 'consideration' | 'comparison' | 'decision' | 'retention';

/**
 * Deterministic buyer-journey stage classifier for search queries.
 */
export function classifyBuyerJourneyStage(term: string): BuyerJourneyStage {
  const q = term.trim().toLowerCase();
  if (/\b(login|sign in|support|help|cancel|refund|invoice|account|reset password|troubleshooting|documentation|api docs)\b/.test(q)) {
    return 'retention';
  }
  if (/\b(buy|price|pricing|cost|quote|hire|book|order|near me|demo|trial|discount|coupon|consultation|emergency|call out)\b/.test(q)) {
    return 'decision';
  }
  if (/\b(vs|versus|compare|comparison|alternative|alternatives|best|top \d+|review|reviews|cheapest|rated)\b/.test(q)) {
    return 'comparison';
  }
  if (/\b(how to|guide|checklist|template|examples|solution|service|services|software|platform|tool|tools|agency|contractor|repair|relining)\b/.test(q)) {
    return 'consideration';
  }
  return 'awareness';
}
