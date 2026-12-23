import { spawn, type ChildProcess } from 'node:child_process';
import dns from 'node:dns';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertSafeOutboundUrl, isBlockedIpAddress } from '@ownvero-rank/contracts';
import type { PageAuditResult } from '@ownvero-rank/contracts';
import { auditHtmlDocument } from './technical-auditor.js';
import {
  computeContentSimhash,
  diffSourceVsRenderedHtml,
  extractHreflangLinks,
  runCustomExtractions,
  type CustomExtractionResult,
  type CustomExtractionRule,
  type HreflangLink,
  type SourceVsRenderedDiff,
} from './technical-depth.js';

export interface BlockedSubrequest {
  url: string;
  resourceType: string;
  reason: string;
}

export interface AllowedSubrequest {
  url: string;
  resourceType: string;
  method: string;
}

export interface RenderedCrawlOptions {
  /** Override Chrome/Chromium executable path (defaults to env OWNVERO_RANK_CHROME_PATH or system binary). */
  chromePath?: string;
  /** Maximum wall-clock render timeout in milliseconds (default 15000, max 30000). */
  timeoutMs?: number;
  /** Quiet settle period after loadEventFired for late JS hydration (default 400ms, max 3000ms). */
  settleMs?: number;
  /** Maximum allowed subrequests including the document (default 40, max 100). */
  maxSubrequests?: number;
  /** Maximum rendered DOM HTML bytes captured (default 2 MiB, max 5 MiB). */
  maxHtmlBytes?: number;
  /** Subrequest origin policy: 'same_origin' blocks all third-party subrequests. */
  subrequestScope?: 'same_origin' | 'allowlist';
  /** Additional permitted origins when subrequestScope === 'allowlist'. */
  allowedOrigins?: string[];
  /** Block heavy/side-channel asset types (Image, Media, Font, WebSocket, EventSource). Default true. */
  blockHeavyResources?: boolean;
  /** Optional custom extraction rules applied to the rendered DOM. */
  extractionRules?: CustomExtractionRule[];
  /** Custom DNS resolver test seam. */
  resolver?: (hostname: string) => Promise<Array<{ address: string; family: number }>>;
  /**
   * Explicit loopback override for isolated local test servers ONLY.
   * Always false in production API calls. Even when true, cloud metadata (169.254.169.254)
   * and RFC1918 private networks remain strictly blocked.
   */
  allowLoopbackForTests?: boolean;
}

export interface RenderedCrawlResult {
  url: string;
  finalUrl: string;
  statusCode: number;
  elapsedMs: number;
  sourceHtml: string;
  renderedHtml: string;
  renderedDiff: SourceVsRenderedDiff;
  audit: PageAuditResult;
  contentSimhash: string;
  hreflangLinks: HreflangLink[];
  customExtractions: CustomExtractionResult[];
  allowedSubrequests: AllowedSubrequest[];
  blockedSubrequests: BlockedSubrequest[];
  consoleErrors: string[];
  browserVersion: string;
  truncated: boolean;
}

const DEFAULT_CHROME_CANDIDATES = [
  process.env.OWNVERO_RANK_CHROME_PATH,
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter((p): p is string => Boolean(p));

const HEAVY_RESOURCE_TYPES = new Set([
  'Image',
  'Media',
  'Font',
  'WebSocket',
  'EventSource',
  'Manifest',
  'Ping',
  'CSPViolationReport',
]);

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function resolveChromeBinary(explicitPath?: string): string {
  const candidates = explicitPath ? [explicitPath, ...DEFAULT_CHROME_CANDIDATES] : DEFAULT_CHROME_CANDIDATES;
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  throw new Error(
    'RENDERED_CRAWLER_UNAVAILABLE: No Chromium/Chrome binary found. Set OWNVERO_RANK_CHROME_PATH or install chromium.',
  );
}

/**
 * Validates a target or subrequest URL against SSRF, scheme, and origin scope rules.
 * Returns null if allowed, or a non-empty denial reason string if blocked.
 */
export async function evaluateBrowserRequestPolicy(params: {
  requestUrl: string;
  resourceType: string;
  documentOrigin: string;
  subrequestScope: 'same_origin' | 'allowlist';
  allowedOrigins: Set<string>;
  blockHeavyResources: boolean;
  allowLoopbackForTests: boolean;
  resolver?: RenderedCrawlOptions['resolver'];
}): Promise<string | null> {
  const {
    requestUrl,
    resourceType,
    documentOrigin,
    subrequestScope,
    allowedOrigins,
    blockHeavyResources,
    allowLoopbackForTests,
    resolver,
  } = params;

  if (blockHeavyResources && HEAVY_RESOURCE_TYPES.has(resourceType)) {
    return `RESOURCE_TYPE_BLOCKED:${resourceType}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(requestUrl);
  } catch {
    return 'INVALID_URL';
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return `SCHEME_BLOCKED:${parsed.protocol}`;
  }
  if (parsed.username || parsed.password) {
    return 'EMBEDDED_CREDENTIALS_BLOCKED';
  }

  // Scope check before DNS lookup so cross-origin domains never trigger DNS resolution.
  if (parsed.origin !== documentOrigin) {
    if (subrequestScope === 'same_origin' || !allowedOrigins.has(parsed.origin)) {
      return `SCOPE_BLOCKED:${parsed.origin}`;
    }
  }

  // SSRF check: always enforce assertSafeOutboundUrl unless exact loopback test override matches.
  const hostLower = parsed.hostname.toLowerCase();
  const isExactLoopback = LOOPBACK_HOSTS.has(hostLower);
  if (!(allowLoopbackForTests && isExactLoopback)) {
    try {
      assertSafeOutboundUrl(requestUrl);
    } catch (err) {
      return `SSRF_BLOCKED:${err instanceof Error ? err.message : 'unsafe_url'}`;
    }
    try {
      const addresses = resolver
        ? await resolver(parsed.hostname)
        : await dns.promises.lookup(parsed.hostname, { all: true, verbatim: true });
      if (!addresses.length) return 'SSRF_BLOCKED:dns_unresolved';
      const blocked = addresses.find((a) => isBlockedIpAddress(a.address));
      if (blocked) return `SSRF_BLOCKED:private_ip_${blocked.address}`;
    } catch {
      return 'SSRF_BLOCKED:dns_lookup_failed';
    }
  }

  return null;
}

interface CdpResponse {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string };
}

class MinimalCdpClient {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }>();
  private listeners = new Map<string, Array<(params: Record<string, unknown>) => void>>();
  private closed = false;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener('message', (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as CdpResponse;
        if (typeof msg.id === 'number') {
          const entry = this.pending.get(msg.id);
          if (entry) {
            this.pending.delete(msg.id);
            if (msg.error) entry.reject(new Error(`CDP error ${msg.error.code ?? ''}: ${msg.error.message ?? 'unknown'}`));
            else entry.resolve(msg.result ?? {});
          }
        } else if (msg.method) {
          const handlers = this.listeners.get(msg.method);
          if (handlers) {
            for (const fn of handlers) fn(msg.params ?? {});
          }
        }
      } catch {
        // ignore malformed CDP frame
      }
    });
    ws.addEventListener('close', () => {
      this.closed = true;
      for (const [, entry] of this.pending) {
        entry.reject(new Error('CDP connection closed'));
      }
      this.pending.clear();
    });
  }

  static connect(wsUrl: string, timeoutMs: number): Promise<MinimalCdpClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        try { ws.close(); } catch { /* ignore */ }
        reject(new Error('CDP WebSocket connect timeout'));
      }, timeoutMs);
      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve(new MinimalCdpClient(ws));
      });
      ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('CDP WebSocket connection failed'));
      });
    });
  }

  on(method: string, handler: (params: Record<string, unknown>) => void): void {
    const arr = this.listeners.get(method) ?? [];
    arr.push(handler);
    this.listeners.set(method, arr);
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    if (this.closed) return Promise.reject(new Error('CDP already closed'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close(): void {
    this.closed = true;
    try { this.ws.close(); } catch { /* ignore */ }
  }
}

async function waitForDevToolsWs(proc: ChildProcess, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let stderrBuf = '';
    const timer = setTimeout(() => {
      reject(new Error(`CHROME_START_TIMEOUT: DevTools endpoint did not appear within ${timeoutMs}ms (${stderrBuf.slice(0, 300)})`));
    }, timeoutMs);

    const onData = (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
      const match = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match?.[1]) {
        clearTimeout(timer);
        proc.stderr?.off('data', onData);
        resolve(match[1]);
      }
    };

    proc.stderr?.on('data', onData);
    proc.once('exit', (code, signal) => {
      clearTimeout(timer);
      reject(new Error(`CHROME_EXITED_EARLY: code=${code} signal=${signal} (${stderrBuf.slice(0, 300)})`));
    });
    proc.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function fetchTextJson(url: string, timeoutMs: number): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Isolated headless Chromium page renderer using Chrome DevTools Protocol (zero external npm deps).
 *
 * Security invariants:
 * - Ephemeral incognito user-data-dir deleted unconditionally on completion.
 * - Every single network request & subrequest is intercepted via CDP `Fetch.requestPaused`
 *   BEFORE leaving Chromium and checked against scheme, scope, resource type, subrequest cap,
 *   and DNS-pinned SSRF IP blocklists.
 * - Cross-origin cookies / Authorization headers are stripped on any allowlisted origin.
 * - Hard wall-clock timeout terminates the Chromium process tree cleanly.
 */
export async function crawlRenderedPage(
  targetUrl: string,
  options: RenderedCrawlOptions = {},
): Promise<RenderedCrawlResult> {
  const startedAt = Date.now();
  const timeoutMs = Math.max(2_000, Math.min(30_000, options.timeoutMs ?? 15_000));
  const settleMs = Math.max(0, Math.min(3_000, options.settleMs ?? 400));
  const maxSubrequests = Math.max(1, Math.min(100, options.maxSubrequests ?? 40));
  const maxHtmlBytes = Math.max(32_768, Math.min(5 * 1024 * 1024, options.maxHtmlBytes ?? 2 * 1024 * 1024));
  const subrequestScope = options.subrequestScope ?? 'same_origin';
  const blockHeavyResources = options.blockHeavyResources ?? true;
  const allowLoopbackForTests = options.allowLoopbackForTests === true;

  const parsedTarget = new URL(targetUrl);
  const allowedOrigins = new Set<string>([
    parsedTarget.origin,
    ...(options.allowedOrigins ?? []).map((o) => new URL(o).origin),
  ]);

  // Pre-validate the initial target URL before even spawning Chromium.
  const initialDenial = await evaluateBrowserRequestPolicy({
    requestUrl: parsedTarget.href,
    resourceType: 'Document',
    documentOrigin: parsedTarget.origin,
    subrequestScope,
    allowedOrigins,
    blockHeavyResources: false,
    allowLoopbackForTests,
    resolver: options.resolver,
  });
  if (initialDenial) {
    throw new Error(`RENDERED_CRAWL_BLOCKED: ${initialDenial}`);
  }

  const chromePath = resolveChromeBinary(options.chromePath);
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ownvero-rank-render-'));
  fs.chmodSync(profileDir, 0o700);

  const args = [
    '--headless=new',
    '--incognito',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--disable-extensions',
    '--disable-sync',
    '--disable-background-networking',
    '--disable-default-apps',
    '--disable-translate',
    '--disable-features=Translate,OptimizationHints,MediaRouter',
    '--no-first-run',
    '--mute-audio',
    '--no-sandbox',
    '--js-flags=--max-old-space-size=256',
    '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`,
    'about:blank',
  ];

  let proc: ChildProcess | null = null;
  let cdp: MinimalCdpClient | null = null;
  let hardTimer: NodeJS.Timeout | null = null;

  const allowedSubrequests: AllowedSubrequest[] = [];
  const blockedSubrequests: BlockedSubrequest[] = [];
  const consoleErrors: string[] = [];

  try {
    proc = spawn(chromePath, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: { ...process.env, HOME: profileDir },
    });

    const browserWsUrl = await waitForDevToolsWs(proc, Math.min(8_000, timeoutMs));
    const devtoolsOrigin = `http://${new URL(browserWsUrl).host}`;

    const versionInfo = (await fetchTextJson(`${devtoolsOrigin}/json/version`, 3_000)) as { Browser?: string };
    const browserVersion = versionInfo.Browser ?? 'Chromium';

    const targets = (await fetchTextJson(`${devtoolsOrigin}/json/list`, 3_000)) as Array<{
      type?: string;
      webSocketDebuggerUrl?: string;
    }>;
    const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error('CHROME_NO_PAGE_TARGET: No page target available in headless browser.');
    }

    cdp = await MinimalCdpClient.connect(pageTarget.webSocketDebuggerUrl, 4_000);

    await cdp.send('Page.enable');
    await cdp.send('Network.enable', { maxTotalBufferSize: maxHtmlBytes, maxResourceBufferSize: maxHtmlBytes });
    await cdp.send('Runtime.enable');
    await cdp.send('Fetch.enable', {
      patterns: [{ urlPattern: '*', requestStage: 'Request' }],
    });

    let statusCode = 0;
    let finalUrl = parsedTarget.href;
    let mainRequestId: string | null = null;
    let responseHeaders: Record<string, string> = {};

    cdp.on('Runtime.exceptionThrown', (params) => {
      const details = params.exceptionDetails as { text?: string; exception?: { description?: string } } | undefined;
      const msg = details?.exception?.description ?? details?.text ?? 'Uncaught JS exception';
      if (consoleErrors.length < 50) consoleErrors.push(msg.slice(0, 400));
    });

    cdp.on('Runtime.consoleAPICalled', (params) => {
      if (params.type === 'error') {
        const argsList = (params.args as Array<{ value?: unknown; description?: string }> | undefined) ?? [];
        const msg = argsList.map((a) => String(a.value ?? a.description ?? '')).join(' ').trim();
        if (msg && consoleErrors.length < 50) consoleErrors.push(msg.slice(0, 400));
      }
    });

    cdp.on('Network.responseReceived', (params) => {
      if (params.type === 'Document' && !mainRequestId) {
        mainRequestId = String(params.requestId ?? '');
        const resp = (params.response ?? {}) as { status?: number; url?: string; headers?: Record<string, string> };
        statusCode = Number(resp.status ?? 0);
        if (resp.url) finalUrl = resp.url;
        if (resp.headers) {
          responseHeaders = {};
          for (const [k, v] of Object.entries(resp.headers)) {
            responseHeaders[k.toLowerCase()] = String(v);
          }
        }
      }
    });

    cdp.on('Fetch.requestPaused', (params) => {
      const requestId = String(params.requestId ?? '');
      const resourceType = String(params.resourceType ?? 'Other');
      const request = (params.request ?? {}) as { url?: string; method?: string; headers?: Record<string, string> };
      const reqUrl = String(request.url ?? '');
      const reqMethod = String(request.method ?? 'GET');

      void (async () => {
        try {
          if (allowedSubrequests.length >= maxSubrequests) {
            blockedSubrequests.push({ url: reqUrl, resourceType, reason: `SUBREQUEST_LIMIT:${maxSubrequests}` });
            await cdp?.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
            return;
          }

          const denial = await evaluateBrowserRequestPolicy({
            requestUrl: reqUrl,
            resourceType,
            documentOrigin: parsedTarget.origin,
            subrequestScope,
            allowedOrigins,
            blockHeavyResources,
            allowLoopbackForTests,
            resolver: options.resolver,
          });

          if (denial) {
            blockedSubrequests.push({ url: reqUrl, resourceType, reason: denial });
            await cdp?.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
            return;
          }

          allowedSubrequests.push({ url: reqUrl, resourceType, method: reqMethod });

          // Strip sensitive headers on any cross-origin request.
          const parsedReq = new URL(reqUrl);
          if (parsedReq.origin !== parsedTarget.origin && request.headers) {
            const safeHeaders = Object.entries(request.headers)
              .filter(([k]) => !/^(authorization|cookie|proxy-authorization)$/i.test(k))
              .map(([name, value]) => ({ name, value: String(value) }));
            await cdp?.send('Fetch.continueRequest', { requestId, headers: safeHeaders });
          } else {
            await cdp?.send('Fetch.continueRequest', { requestId });
          }
        } catch {
          try {
            await cdp?.send('Fetch.failRequest', { requestId, errorReason: 'Aborted' });
          } catch { /* ignore */ }
        }
      })();
    });

    const loadDone = new Promise<void>((resolve, reject) => {
      hardTimer = setTimeout(() => {
        reject(new Error(`RENDER_TIMEOUT: Page did not finish rendering within ${timeoutMs}ms`));
      }, timeoutMs);
      cdp?.on('Page.loadEventFired', () => resolve());
    });

    const navResult = await cdp.send('Page.navigate', { url: parsedTarget.href });
    if (navResult.errorText) {
      throw new Error(`NAVIGATION_FAILED: ${String(navResult.errorText)}`);
    }

    await loadDone;
    if (settleMs > 0) {
      await new Promise((r) => setTimeout(r, settleMs));
    }

    // Grab raw source HTML from main document response if available.
    let sourceHtml = '';
    if (mainRequestId) {
      try {
        const bodyRes = await cdp.send('Network.getResponseBody', { requestId: mainRequestId });
        const raw = String(bodyRes.body ?? '');
        sourceHtml = bodyRes.base64Encoded ? Buffer.from(raw, 'base64').toString('utf8') : raw;
      } catch {
        sourceHtml = '';
      }
    }

    const evalRes = await cdp.send('Runtime.evaluate', {
      expression: 'document.documentElement ? document.documentElement.outerHTML : ""',
      returnByValue: true,
    });
    const evalValue = (evalRes.result as { value?: string } | undefined)?.value ?? '';
    let renderedHtml = typeof evalValue === 'string' ? evalValue : '';
    let truncated = false;
    if (Buffer.byteLength(renderedHtml, 'utf8') > maxHtmlBytes) {
      renderedHtml = renderedHtml.slice(0, maxHtmlBytes);
      truncated = true;
    }
    if (!sourceHtml) sourceHtml = renderedHtml;

    const urlRes = await cdp.send('Runtime.evaluate', {
      expression: 'window.location.href',
      returnByValue: true,
    });
    const currentHref = (urlRes.result as { value?: string } | undefined)?.value;
    if (typeof currentHref === 'string' && /^https?:\/\//i.test(currentHref)) {
      finalUrl = currentHref;
    }

    const elapsedMs = Date.now() - startedAt;
    const renderedDiff = diffSourceVsRenderedHtml(finalUrl, sourceHtml, renderedHtml);
    const audit = auditHtmlDocument({
      url: parsedTarget.href,
      finalUrl,
      statusCode: statusCode || 200,
      responseTimeMs: elapsedMs,
      html: renderedHtml,
    });
    const contentSimhash = computeContentSimhash(renderedHtml).simhash;
    const hreflangLinks = extractHreflangLinks(renderedHtml, finalUrl, responseHeaders.link);
    const customExtractions = options.extractionRules?.length
      ? runCustomExtractions(renderedHtml, options.extractionRules)
      : [];

    return {
      url: parsedTarget.href,
      finalUrl,
      statusCode: statusCode || 200,
      elapsedMs,
      sourceHtml,
      renderedHtml,
      renderedDiff,
      audit,
      contentSimhash,
      hreflangLinks,
      customExtractions,
      allowedSubrequests,
      blockedSubrequests,
      consoleErrors,
      browserVersion,
      truncated,
    };
  } finally {
    if (hardTimer) clearTimeout(hardTimer);
    cdp?.close();
    if (proc && !proc.killed) {
      proc.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        const killTimer = setTimeout(() => {
          try { proc?.kill('SIGKILL'); } catch { /* ignore */ }
          resolve();
        }, 1_000);
        proc?.once('exit', () => {
          clearTimeout(killTimer);
          resolve();
        });
      });
    }
    try {
      fs.rmSync(profileDir, { recursive: true, force: true });
    } catch {
      // ignore temp profile cleanup error
    }
  }
}
