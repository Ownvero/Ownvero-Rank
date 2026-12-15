import crypto from 'node:crypto';
import { assertSafeOutboundUrl } from '@signal/contracts';

/**
 * Ownvero sibling product integration contracts:
 *
 * 1. OVELIO (matched directly to Ownvero/OVELIO `src/server/journeys/hooks.ts` &
 *    `src/server/insights/attribution.ts`):
 *    - Outbound signed POST to `/api/public/hooks/:hookId` with `X-OVELIO-Signature: sha256=<hex>`
 *      and `X-Delivery-Id` idempotency key.
 *    - Multi-touch attribution (`first_touch`, `last_touch`, `linear`, `u_shaped`) with exact
 *      largest-remainder minor-unit allocation summing identically to won revenue.
 *
 * 2. PROSPECTRA (optional scoped outreach contract):
 *    - Human-approved outreach prospect handoff signed with `X-Signal-Signature: sha256=<hex>`,
 *      `X-Signal-Timestamp`, and `X-Delivery-Id`.
 *    - Inbound signed webhook verification for outreach status & mandatory suppression enforcement.
 *
 * 3. AI Workforce OS (optional scoped external agent delegation contract):
 *    - Scoped capability-bounded task delegation signed with `X-Signal-Signature: sha256=<hex>`,
 *      explicit `projectId`, `allowedCapabilities`, and `budgetCeilingCents`.
 *    - Inbound signed callback receipt verification.
 */

export type OvelioAttributionModel = 'first_touch' | 'last_touch' | 'linear' | 'u_shaped';

export function ovelioModelWeights(count: number, model: OvelioAttributionModel): number[] {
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

/** Largest-remainder integer allocation matching Ownvero/OVELIO `allocate()`. */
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
    parts[order[cursor]!.index] += 1;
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

export function computeOvelioMultiTouchAttribution(
  deals: readonly AttributionDealInput[],
  model: OvelioAttributionModel,
): {
  model: OvelioAttributionModel;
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
    const shares = allocateMinorUnits(total, ovelioModelWeights(ordered.length, model));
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

export interface SignedDispatchResult {
  httpStatus: number;
  ok: boolean;
  deliveryKey: string;
  endpoint: string;
  responseBody: unknown;
}

export async function dispatchSignedSiblingWebhook(params: {
  provider: 'ovelio' | 'prospectra' | 'workforce_os';
  endpointUrl: string;
  secret: string;
  deliveryKey: string;
  payload: Record<string, unknown>;
  allowLoopbackForTests?: boolean;
}): Promise<SignedDispatchResult> {
  const { provider, endpointUrl, secret, deliveryKey, payload, allowLoopbackForTests } = params;
  const parsed = new URL(endpointUrl);
  const isLoopback = ['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname);
  if (!(allowLoopbackForTests && isLoopback)) {
    assertSafeOutboundUrl(endpointUrl);
  }
  const rawBody = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000));
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-delivery-id': deliveryKey,
    'idempotency-key': deliveryKey,
    'user-agent': 'SIGNAL-Integration/2.1',
  };

  if (provider === 'ovelio') {
    // Matches Ownvero/OVELIO `verifyHookRequest()` in `src/server/journeys/hooks.ts`
    headers['x-ovelio-signature'] = `sha256=${signHmacSha256Hex(rawBody, secret)}`;
  } else {
    headers['x-signal-timestamp'] = ts;
    headers['x-signal-signature'] = `sha256=${signHmacSha256Hex(`${ts}.${rawBody}`, secret)}`;
  }

  const res = await fetch(endpointUrl, {
    method: 'POST',
    headers,
    body: rawBody,
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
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
