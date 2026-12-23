import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { assertSafeOutboundUrl, isBlockedIpAddress } from '@ownvero-rank/contracts';

/**
 * SSRF-safe HTTP GET for user-supplied URLs.
 *
 * Unlike a pre-flight DNS check, the address is validated inside the socket's `lookup`
 * callback, i.e. on the exact IP the connection uses — so DNS rebinding between "check"
 * and "connect" is impossible. Redirects are followed manually and every hop is re-validated.
 */
export interface SafeFetchResult {
  status: number;
  finalUrl: string;
  redirectHops: number;
  headers: Record<string, string>;
  body: string;
  truncated: boolean;
  elapsedMs: number;
}

export interface SafeFetchOptions {
  timeoutMs?: number;
  maxRedirects?: number;
  maxBytes?: number;
  headers?: Record<string, string>;
  /** Additional caller policy, after URL validation, before every socket (including redirects). */
  beforeRequest?: (url: URL) => void | Promise<void>;
  signal?: AbortSignal;
  /** Test seam: replaces DNS resolution. */
  resolver?: (hostname: string) => Promise<Array<{ address: string; family: number }>>;
  /** Test seam: replaces the private-address policy for resolved IPs. */
  isBlockedAddress?: (ip: string) => boolean;
}

export const CRAWLER_TOKEN = 'Ownvero Rank-SearchAuditBot';
const DEFAULT_UA = `${CRAWLER_TOKEN}/2.0 (+https://github.com/Ownvero/Ownvero-Rank)`;

export class SsrfBlockedError extends Error {
  readonly code = 'SSRF_BLOCKED';
}

export class RedirectLoopError extends Error {
  readonly code = 'REDIRECT_LOOP';
  readonly statusCode = 422;
}

function guardedLookup(
  resolver: SafeFetchOptions['resolver'],
  isBlocked: (ip: string) => boolean = isBlockedIpAddress,
): net.LookupFunction {
  return (hostname, options, callback) => {
    const resolve = resolver
      ? resolver(hostname)
      : dns.promises.lookup(hostname, { all: true, verbatim: true });
    resolve
      .then((addresses) => {
        if (!addresses.length) throw new SsrfBlockedError(`SSRF_BLOCKED: ${hostname} did not resolve`);
        const blocked = addresses.find((a) => isBlocked(a.address));
        if (blocked) {
          throw new SsrfBlockedError(`SSRF_BLOCKED: ${hostname} resolves to private address ${blocked.address}`);
        }
        const first = addresses[0]!;
        if ((options as { all?: boolean }).all) {
          (callback as unknown as (e: null, a: typeof addresses) => void)(null, addresses);
        } else {
          callback(null, first.address, first.family);
        }
      })
      .catch((err: Error) => callback(err as NodeJS.ErrnoException, '', 4));
  };
}

function requestOnce(url: URL, opts: Required<Pick<SafeFetchOptions, 'timeoutMs' | 'maxBytes'>> & SafeFetchOptions & { method?: string; body?: string }) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string; truncated: boolean }>(
    (resolve, reject) => {
      const mod = url.protocol === 'https:' ? https : http;
      const req = mod.request(
        url,
        {
          method: opts.method ?? 'GET',
          // Do not reuse a pooled socket opened by a less restrictive client.
          agent: false,
          lookup: guardedLookup(opts.resolver, opts.isBlockedAddress),
          timeout: opts.timeoutMs,
          signal: opts.signal,
          headers: {
            'User-Agent': DEFAULT_UA,
            Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
            'Accept-Encoding': 'identity',
            ...opts.headers,
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          let truncated = false;
          res.on('data', (chunk: Buffer) => {
            if (truncated) return;
            size += chunk.length;
            if (size > opts.maxBytes) {
              truncated = true;
              chunks.push(chunk.subarray(0, chunk.length - (size - opts.maxBytes)));
              res.destroy();
              return;
            }
            chunks.push(chunk);
          });
          const finish = () =>
            resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8'), truncated });
          res.on('end', finish);
          res.on('close', () => {
            if (!truncated && !res.complete) reject(new Error('Incomplete HTTP response'));
            else finish();
          });
          res.on('error', (e) => (truncated ? finish() : reject(e)));
        },
      );
      req.on('timeout', () => req.destroy(new Error(`TIMEOUT: no response within ${opts.timeoutMs}ms`)));
      req.on('error', reject);
      req.end(opts.body);
    },
  );
}

export async function safeFetch(rawUrl: string, options: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const opts = { timeoutMs: 10_000, maxRedirects: 5, maxBytes: 5 * 1024 * 1024, ...options };
  const start = Date.now();
  let current = new URL(assertSafeOutboundUrl(rawUrl));
  const visited = new Set<string>();
  for (let hops = 0; ; hops++) {
    current.hash = '';
    if (visited.has(current.href)) throw new RedirectLoopError('Repeated URL in redirect chain.');
    visited.add(current.href);
    // Pass a copy so additional policy can only narrow the validated URL set.
    opts.signal?.throwIfAborted();
    await opts.beforeRequest?.(new URL(current));
    opts.signal?.throwIfAborted();
    const res = await requestOnce(current, opts);
    opts.signal?.throwIfAborted();
    const location = res.headers.location;
    if (res.status >= 300 && res.status < 400 && location) {
      if (hops >= opts.maxRedirects) throw new Error(`REDIRECT_LIMIT: more than ${opts.maxRedirects} redirects`);
      const next = new URL(assertSafeOutboundUrl(new URL(location, current).toString()));
      if (next.origin !== current.origin) opts.headers = undefined;
      current = next;
      continue;
    }
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) headers[k] = Array.isArray(v) ? v.join(', ') : v;
    return {
      status: res.status,
      finalUrl: current.toString(),
      redirectHops: hops,
      headers,
      body: res.body,
      truncated: res.truncated,
      elapsedMs: Date.now() - start,
    };
  }
}

/**
 * Single-hop, credential-bearing request for the server's JSON connectors.
 * The caller binds the exact destination before supplying credentials. Every
 * socket uses the crawler's guarded lookup, including reads and rollbacks.
 */
export async function guardedHttps(
  input: string | URL,
  init: RequestInit = {},
  resolver?: SafeFetchOptions['resolver'],
): Promise<Response> {
  const url = new URL(assertSafeOutboundUrl(String(input)));
  if (url.protocol !== 'https:') throw new Error('HTTPS required for credentials');
  const method = init.method ?? 'GET';
  if (!['GET', 'POST', 'PATCH', 'PUT'].includes(method) ||
      (init.body != null && (typeof init.body !== 'string' || Buffer.byteLength(init.body) > 2 * 1024 * 1024))) {
    throw new Error('Unsupported or oversized connector request');
  }
  const headers = new Headers(init.headers);
  if (['host', 'connection', 'transfer-encoding', 'content-length', 'upgrade'].some(h => headers.has(h))) {
    throw new Error('Disallowed connector headers');
  }
  headers.set('accept-encoding', 'identity');
  headers.set('user-agent', headers.get('user-agent') ?? 'Ownvero Rank-Connector/2.0');
  headers.set('accept', headers.get('accept') ?? 'application/json');
  const deadline = AbortSignal.timeout(25_000);
  const signal = init.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
  const res = await requestOnce(url, {
    method, body: init.body ?? undefined, headers: Object.fromEntries(headers),
    timeoutMs: 15_000, maxBytes: 2 * 1024 * 1024, signal, resolver,
  });
  if (res.status >= 300 && res.status < 400) throw new Error('Connector redirects are forbidden');
  if (res.truncated) throw new Error('Oversized connector response');
  const responseHeaders = new Headers();
  for (const [key, value] of Object.entries(res.headers)) {
    if (value !== undefined) responseHeaders.set(key, Array.isArray(value) ? value.join(', ') : value);
  }
  return new Response([204, 205].includes(res.status) ? null : res.body, {
    status: res.status, headers: responseHeaders,
  });
}
