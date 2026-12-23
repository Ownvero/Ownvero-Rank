import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crawlRenderedPage, evaluateBrowserRequestPolicy } from './rendered-crawler.js';

describe('@ownvero-rank/search-infra isolated JS browser crawler', () => {
  let server: http.Server;
  let baseUrl = '';
  let imageHits = 0;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname === '/spa') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html>
<html lang="en">
<head><title>Loading...</title></head>
<body>
  <div id="root">Loading shell</div>
  <img src="/blocked-image.png" alt="ignored" />
  <script src="/hydrate.js"></script>
</body>
</html>`);
        return;
      }
      if (url.pathname === '/hydrate.js') {
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' });
        res.end(`
          (async function() {
            const resp = await fetch('/api/content.json');
            const data = await resp.json();
            document.title = data.title;
            const canon = document.createElement('link');
            canon.rel = 'canonical';
            canon.href = window.location.origin + '/spa';
            document.head.appendChild(canon);
            const ld = document.createElement('script');
            ld.type = 'application/ld+json';
            ld.textContent = JSON.stringify({ "@context": "https://schema.org", "@type": "Service", "name": data.title });
            document.head.appendChild(ld);
            document.getElementById('root').innerHTML =
              '<h1>' + data.h1 + '</h1><p data-sku="' + data.sku + '">' + data.body + '</p><a href="/contact">Contact us</a>';
            // Attempt disallowed cross-origin & cloud-metadata SSRF subrequests
            fetch('http://169.254.169.254/latest/meta-data/').catch(() => {});
            fetch('https://third-party.invalid/tracker.js').catch(() => {});
          })();
        `);
        return;
      }
      if (url.pathname === '/api/content.json') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            title: 'No-Dig Drain Relining Manchester | Harbourline',
            h1: 'Trenchless No-Dig Drain Relining',
            sku: 'HD-REL-2026',
            body: 'Certified structural CIPP drain relining with 25-year guarantee across Greater Manchester.',
          }),
        );
        return;
      }
      if (url.pathname === '/blocked-image.png') {
        imageHits++;
        res.writeHead(200, { 'content-type': 'image/png' });
        res.end(Buffer.from([137, 80, 78, 71]));
        return;
      }
      if (url.pathname === '/subrequest-storm') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><html><head><title>Storm</title></head><body><script>
          for (let i = 0; i < 12; i++) { fetch('/api/content.json?n=' + i).catch(() => {}); }
        </script></body></html>`);
        return;
      }
      res.writeHead(404);
      res.end('Not found');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('blocks loopback/private/metadata targets and cross-origin subrequests in policy checks', async () => {
    const loopbackDenial = await evaluateBrowserRequestPolicy({
      requestUrl: 'http://127.0.0.1:8080/admin',
      resourceType: 'Document',
      documentOrigin: 'http://127.0.0.1:8080',
      subrequestScope: 'same_origin',
      allowedOrigins: new Set(['http://127.0.0.1:8080']),
      blockHeavyResources: true,
      allowLoopbackForTests: false,
    });
    expect(loopbackDenial).toContain('SSRF_BLOCKED');

    const metadataDenial = await evaluateBrowserRequestPolicy({
      requestUrl: 'http://169.254.169.254/latest/meta-data/',
      resourceType: 'Fetch',
      documentOrigin: 'http://169.254.169.254',
      subrequestScope: 'same_origin',
      allowedOrigins: new Set(['http://169.254.169.254']),
      blockHeavyResources: true,
      allowLoopbackForTests: true,
    });
    expect(metadataDenial).toContain('SSRF_BLOCKED');

    const crossOriginDenial = await evaluateBrowserRequestPolicy({
      requestUrl: 'https://evil.example/exfil',
      resourceType: 'Fetch',
      documentOrigin: 'https://harbourline.example',
      subrequestScope: 'same_origin',
      allowedOrigins: new Set(['https://harbourline.example']),
      blockHeavyResources: true,
      allowLoopbackForTests: false,
    });
    expect(crossOriginDenial).toBe('SCOPE_BLOCKED:https://evil.example');

    const fileSchemeDenial = await evaluateBrowserRequestPolicy({
      requestUrl: 'file:///etc/passwd',
      resourceType: 'Document',
      documentOrigin: 'https://harbourline.example',
      subrequestScope: 'same_origin',
      allowedOrigins: new Set(['https://harbourline.example']),
      blockHeavyResources: true,
      allowLoopbackForTests: true,
    });
    expect(fileSchemeDenial).toBe('SCHEME_BLOCKED:file:');
  });

  it('refuses loopback targets when allowLoopbackForTests is false (production default)', async () => {
    await expect(crawlRenderedPage(`${baseUrl}/spa`)).rejects.toThrow(/RENDERED_CRAWL_BLOCKED: SSRF_BLOCKED/);
  });

  it('executes real headless Chromium JS hydration, diffs source vs rendered DOM, and blocks SSRF/cross-origin/image subrequests', async () => {
    imageHits = 0;
    const result = await crawlRenderedPage(`${baseUrl}/spa`, {
      allowLoopbackForTests: true,
      settleMs: 500,
      timeoutMs: 15_000,
      blockHeavyResources: true,
      subrequestScope: 'same_origin',
      extractionRules: [
        { name: 'sku', kind: 'css', selector: 'p[data-sku]', attribute: 'data-sku' },
        { name: 'headline', kind: 'xpath', selector: '//h1/text()' },
      ],
    });

    expect(result.statusCode).toBe(200);
    expect(result.audit.title).toBe('No-Dig Drain Relining Manchester | Harbourline');
    expect(result.audit.structuredDataTypes).toContain('Service');
    expect(result.renderedDiff.changes.some((c) => c.field === 'title')).toBe(true);
    expect(result.renderedDiff.changes.some((c) => c.field === 'canonicalUrl')).toBe(true);
    expect(result.renderedDiff.structuredDataAdded).toContain('Service');
    expect(result.renderedDiff.internalLinksAdded.some((l) => l.endsWith('/contact'))).toBe(true);
    expect(result.renderedDiff.jsDependentSignals.length).toBeGreaterThan(0);
    expect(result.customExtractions.find((e) => e.name === 'sku')?.values).toContain('HD-REL-2026');
    expect(result.customExtractions.find((e) => e.name === 'headline')?.values).toContain('Trenchless No-Dig Drain Relining');

    // Heavy image blocked BEFORE hitting server
    expect(imageHits).toBe(0);
    expect(result.blockedSubrequests.some((b) => b.reason === 'RESOURCE_TYPE_BLOCKED:Image')).toBe(true);
    // Cloud metadata & third-party subrequests blocked
    expect(result.blockedSubrequests.some((b) => b.url.includes('169.254.169.254'))).toBe(true);
    expect(result.blockedSubrequests.some((b) => b.url.includes('third-party.invalid'))).toBe(true);
    // Same-origin hydration script & JSON allowed
    expect(result.allowedSubrequests.some((a) => a.url.endsWith('/hydrate.js'))).toBe(true);
    expect(result.allowedSubrequests.some((a) => a.url.endsWith('/api/content.json'))).toBe(true);
  }, 30_000);

  it('enforces maxSubrequests cap during a subrequest storm', async () => {
    const result = await crawlRenderedPage(`${baseUrl}/subrequest-storm`, {
      allowLoopbackForTests: true,
      maxSubrequests: 3,
      settleMs: 300,
      timeoutMs: 15_000,
    });
    expect(result.allowedSubrequests.length).toBeLessThanOrEqual(3);
    expect(result.blockedSubrequests.some((b) => b.reason === 'SUBREQUEST_LIMIT:3')).toBe(true);
  }, 30_000);
});
