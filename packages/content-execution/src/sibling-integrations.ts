import crypto from 'node:crypto';
import { assertSafeOutboundUrl } from '@ownvero-rank/contracts';
import { guardedHttps, type SafeFetchOptions } from '@ownvero-rank/search-infra';

type SiblingResolver = SafeFetchOptions['resolver'];
const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '::1', '[::1]'];

/**
 * Every request to a sibling product carries a signature or a bearer, so it goes through the
 * connector transport: HTTPS only, no redirects, and the private-address policy is applied to the
 * exact IP each socket connects to (so a hostname that resolves or rebinds to an internal address
 * is refused). Only the explicit loopback test seam uses a plain local request.
 */
async function siblingRequest(url: string, init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: string },
  allowLoopbackForTests: boolean | undefined, resolver?: SiblingResolver): Promise<Response> {
  const parsed = new URL(url);
  if (allowLoopbackForTests && LOOPBACK_HOSTS.includes(parsed.hostname)) {
    return fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(10_000) });
  }
  assertSafeOutboundUrl(url);
  if (parsed.protocol !== 'https:') throw new Error('SSRF_BLOCKED: sibling integrations require HTTPS.');
  return guardedHttps(url, { ...init, signal: AbortSignal.timeout(10_000) }, resolver);
}

/**
 * Ownvero sibling product integration contracts:
 *
 * 1. Ownvero CRM (matched directly to Ownvero/Ownvero-CRM `src/server/journeys/hooks.ts` &
 *    `src/server/insights/attribution.ts`):
 *    - Outbound signed POST to `/api/public/hooks/:hookId` with `X-Ownvero-CRM-Signature: sha256=<hex>`
 *      and `X-Delivery-Id` idempotency key.
 *    - Multi-touch attribution (`first_touch`, `last_touch`, `linear`, `u_shaped`) with exact
 *      largest-remainder minor-unit allocation summing identically to won revenue.
 *
 * 2. Ownvero Leads (optional scoped outreach contract):
 *    - Human-approved outreach prospect handoff signed with `X-Ownvero-Rank-Signature: sha256=<hex>`,
 *      `X-Ownvero-Rank-Timestamp`, and `X-Delivery-Id`.
 *    - Inbound signed webhook verification for outreach status & mandatory suppression enforcement.
 *
 * 3. Ownvero Automate (optional scoped external agent delegation contract):
 *    - Scoped capability-bounded task delegation signed with `X-Ownvero-Rank-Signature: sha256=<hex>`,
 *      explicit `projectId`, `allowedCapabilities`, and `budgetCeilingCents`.
 *    - Inbound signed callback receipt verification.
 */

export type OwnveroCrmAttributionModel = 'first_touch' | 'last_touch' | 'linear' | 'u_shaped';

export function ownveroCrmModelWeights(count: number, model: OwnveroCrmAttributionModel): number[] {
  if (count <= 0) return [];
  if (count === 1) return [1];
  const weights = new Array<number>(count).fill(0);
  if (model === 'first_touch') weights[0] = 1;
  else if (model === 'last_touch') weights[count - 1] = 1;
  else if (model === 'linear') weights.fill(1 / count);
  else if (count === 2) weights.fill(0.5);
  else {
    weights[0] = 0.4;
    weights[count - 1] = 0.4;
    for (let i = 1; i < count - 1; i++) weights[i] = 0.2 / (count - 2);
  }
  return weights;
}

/** Largest-remainder integer allocation matching Ownvero/Ownvero-CRM `allocate()`. */
export function allocateMinorUnits(total: number, weights: number[]): number[] {
  if (!weights.length) return [];
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return weights.map(() => 0);
  const raw = weights.map((w) => (total * w) / sum);
  const parts = raw.map(Math.floor);
  let rest = total - parts.reduce((a, b) => a + b, 0);
  const order = raw
    .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (let cursor = 0; rest > 0; cursor = (cursor + 1) % order.length, rest--) {
    const slot = order[cursor]!.index;
    parts[slot] = (parts[slot] ?? 0) + 1;
  }
  return parts;
}

export interface AttributionDealInput {
  conversionId: string;
  valueCents: number;
  currency: string;
  touchpoints: Array<{ channel: string; landingUrl: string | null; occurredAt: string }>;
}

export interface AttributionSummaryRow {
  channel: string;
  currency: string;
  creditedCents: number;
  dealCount: number;
  touchpointCount: number;
}

export function computeOwnveroCrmMultiTouchAttribution(
  deals: readonly AttributionDealInput[],
  model: OwnveroCrmAttributionModel,
): {
  model: OwnveroCrmAttributionModel;
  rows: AttributionSummaryRow[];
  unattributedCentsByCurrency: Record<string, number>;
  totalWonCentsByCurrency: Record<string, number>;
} {
  const byKey = new Map<string, AttributionSummaryRow>();
  const unattributedCentsByCurrency: Record<string, number> = {};
  const totalWonCentsByCurrency: Record<string, number> = {};

  for (const deal of deals) {
    const currency = deal.currency.toUpperCase();
    const total = Math.round(deal.valueCents);
    totalWonCentsByCurrency[currency] = (totalWonCentsByCurrency[currency] ?? 0) + total;

    if (!deal.touchpoints.length) {
      unattributedCentsByCurrency[currency] = (unattributedCentsByCurrency[currency] ?? 0) + total;
      continue;
    }

    const ordered = [...deal.touchpoints].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
    const shares = allocateMinorUnits(total, ownveroCrmModelWeights(ordered.length, model));
    const seenDealChannel = new Set<string>();

    ordered.forEach((tp, idx) => {
      const key = `${currency}:${tp.channel}`;
      const existing = byKey.get(key) ?? {
        channel: tp.channel,
        currency,
        creditedCents: 0,
        dealCount: 0,
        touchpointCount: 0,
      };
      existing.creditedCents += shares[idx] ?? 0;
      existing.touchpointCount += 1;
      if (!seenDealChannel.has(tp.channel)) {
        seenDealChannel.add(tp.channel);
        existing.dealCount += 1;
      }
      byKey.set(key, existing);
    });
  }

  return {
    model,
    rows: [...byKey.values()].sort((a, b) => b.creditedCents - a.creditedCents || a.channel.localeCompare(b.channel)),
    unattributedCentsByCurrency,
    totalWonCentsByCurrency,
  };
}

export function signHmacSha256Hex(rawBody: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

export function verifySignedWebhookEnvelope(params: {
  rawBody: string;
  signatureHeader: string | undefined;
  timestampHeader?: string | undefined;
  secret: string;
  maxSkewSeconds?: number;
}): { ok: boolean; reason?: string } {
  const { rawBody, signatureHeader, timestampHeader, secret, maxSkewSeconds = 300 } = params;
  if (!signatureHeader) return { ok: false, reason: 'Missing signature header.' };
  if (timestampHeader) {
    const ts = Number(timestampHeader);
    if (!Number.isFinite(ts)) return { ok: false, reason: 'Invalid timestamp header.' };
    if (Math.abs(Math.floor(Date.now() / 1000) - ts) > maxSkewSeconds) {
      return { ok: false, reason: 'Timestamp outside replay window.' };
    }
  }
  const cleanSig = signatureHeader.trim().replace(/^sha256=/i, '').toLowerCase();
  const expected = signHmacSha256Hex(timestampHeader ? `${timestampHeader}.${rawBody}` : rawBody, secret).toLowerCase();
  const a = Buffer.from(cleanSig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: 'Invalid HMAC-SHA256 signature.' };
  }
  return { ok: true };
}

/** Minimum lengths enforced by Ownvero Automate for WEBHOOK_SECRET and service bearer tokens. */
export const WORKFORCE_OS_MIN_SECRET_LENGTH = 32;
export const WORKFORCE_OS_MIN_TOKEN_LENGTH = 32;

export function buildWorkforceOsSignatureHeaders(
  rawBody: string,
  secret: string,
  serviceToken: string | undefined,
  timestamp: string = String(Math.floor(Date.now() / 1000)),
): Record<string, string> {
  if (secret.length < WORKFORCE_OS_MIN_SECRET_LENGTH) {
    throw new Error(`Ownvero Automate signing secret must be at least ${WORKFORCE_OS_MIN_SECRET_LENGTH} characters.`);
  }
  if (!serviceToken || serviceToken.length < WORKFORCE_OS_MIN_TOKEN_LENGTH || /\s/.test(serviceToken)) {
    throw new Error('Ownvero Automate requires a service bearer key of at least 32 non-space characters.');
  }
  return {
    authorization: `Bearer ${serviceToken}`,
    'x-ov-timestamp': timestamp,
    'x-ov-signature': crypto.createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody, 'utf8').digest('hex'),
  };
}

/** Maps the Ownvero Automate A2A task view (`GET /api/tasks/:id`) to Ownvero Rank automation task states. */
export function mapWorkforceOsTaskState(state: unknown): 'running' | 'awaiting_approval' | 'completed' | 'failed' | 'cancelled' | 'queued' {
  switch (String(state ?? '')) {
    case 'TASK_STATE_SUBMITTED':
      return 'queued';
    case 'TASK_STATE_WORKING':
      return 'running';
    case 'TASK_STATE_AUTH_REQUIRED':
      return 'awaiting_approval';
    case 'TASK_STATE_COMPLETED':
      return 'completed';
    case 'TASK_STATE_CANCELED':
      return 'cancelled';
    case 'TASK_STATE_FAILED':
      return 'failed';
    default:
      return 'running';
  }
}

export interface SignedDispatchResult {
  httpStatus: number;
  ok: boolean;
  deliveryKey: string;
  endpoint: string;
  responseBody: unknown;
}

export async function dispatchSignedSiblingWebhook(params: {
  provider: 'ownvero_crm' | 'ownvero_leads' | 'workforce_os';
  endpointUrl: string;
  secret: string;
  deliveryKey: string;
  payload: Record<string, unknown>;
  /** Ownvero Automate service bearer (required for `workforce_os`). */
  serviceToken?: string;
  allowLoopbackForTests?: boolean;
  /** Test seam: replaces DNS resolution for the guarded transport. */
  resolver?: SiblingResolver;
}): Promise<SignedDispatchResult> {
  const { provider, endpointUrl, secret, deliveryKey, payload, serviceToken, allowLoopbackForTests, resolver } = params;
  const rawBody = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000));
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-delivery-id': deliveryKey,
    'idempotency-key': deliveryKey,
    'user-agent': 'Ownvero Rank-Integration/2.1',
  };

  if (provider === 'ownvero_crm') {
    // Matches Ownvero/Ownvero-CRM `verifyHookRequest()` in `src/server/journeys/hooks.ts`
    headers['x-ownvero-crm-signature'] = `sha256=${signHmacSha256Hex(rawBody, secret)}`;
  } else if (provider === 'workforce_os') {
    // Matches Ownvero/AI-WORKFORCE-OPERATING-SYSTEM `verifyWebhook()` in `app/api/[...path]/route.ts`:
    // service bearer, 10-digit Unix seconds in `x-ov-timestamp`, and lowercase hex
    // HMAC-SHA256(WEBHOOK_SECRET, `${timestamp}.${exact body bytes}`) in `x-ov-signature`.
    const sig = buildWorkforceOsSignatureHeaders(rawBody, secret, serviceToken, ts);
    Object.assign(headers, sig);
  } else {
    headers['x-ownvero-rank-timestamp'] = ts;
    headers['x-ownvero-rank-signature'] = `sha256=${signHmacSha256Hex(`${ts}.${rawBody}`, secret)}`;
  }

  const res = await siblingRequest(endpointUrl, { method: 'POST', headers, body: rawBody }, allowLoopbackForTests, resolver);
  const text = await res.text();
  let responseBody: unknown = text;
  try {
    responseBody = JSON.parse(text);
  } catch {
    // keep raw text
  }
  return {
    httpStatus: res.status,
    ok: res.ok,
    deliveryKey,
    endpoint: endpointUrl,
    responseBody,
  };
}

/**
 * Reads one delegated task from Ownvero Automate (`GET /api/tasks/:id` with the service bearer).
 * The installation origin is derived from the configured webhook URL, so the bearer never leaves that origin.
 */
export async function fetchWorkforceOsTask(params: {
  webhookUrl: string;
  externalTaskId: string;
  serviceToken: string;
  allowLoopbackForTests?: boolean;
  /** Test seam: replaces DNS resolution for the guarded transport. */
  resolver?: SiblingResolver;
}): Promise<{ ok: boolean; httpStatus: number; state: string | null; body: unknown }> {
  const { webhookUrl, externalTaskId, serviceToken, allowLoopbackForTests } = params;
  if (!/^[0-9a-f-]{36}$/i.test(externalTaskId)) throw new Error('Invalid Ownvero Automate task id.');
  const target = new URL(`/api/tasks/${externalTaskId}`, webhookUrl).toString();
  const res = await siblingRequest(target, {
    method: 'GET',
    headers: { authorization: `Bearer ${serviceToken}`, accept: 'application/json', 'user-agent': 'Ownvero Rank-Integration/2.1' },
  }, allowLoopbackForTests, params.resolver);
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // keep raw text
  }
  const state =
    res.ok && body && typeof body === 'object' && (body as { status?: { state?: unknown } }).status
      ? String((body as { status: { state?: unknown } }).status.state ?? '')
      : null;
  return { ok: res.ok, httpStatus: res.status, state, body };
}
