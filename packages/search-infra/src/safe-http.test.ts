import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { safeFetch } from './safe-http.js';

describe('safeFetch SSRF guard', () => {
  let server: http.Server;
  let port: number;
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === '/redirect-internal') {
        res.writeHead(302, { location: 'http://127.0.0.1/admin' });
        return res.end();
      }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html><title>ok</title></html>');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it('blocks literal private IPs before connecting', async () => {
    await expect(safeFetch(`http://127.0.0.1:${port}/`)).rejects.toThrow(/SSRF_BLOCKED/);
    await expect(safeFetch('http://[::ffff:7f00:1]/')).rejects.toThrow(/SSRF_BLOCKED/);
  });

  it('blocks public-looking hostnames that resolve (or rebind) to private addresses at connect time', async () => {
    const rebind = async () => [{ address: '127.0.0.1', family: 4 }];
    await expect(safeFetch(`http://attacker.example:${port}/`, { resolver: rebind })).rejects.toThrow(/private address/);
    const mixed = async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }];
    await expect(safeFetch(`http://mixed.example:${port}/`, { resolver: mixed })).rejects.toThrow(/private address/);
  });

  it('fetches allowed hosts and re-validates every redirect hop', async () => {
    // Treat the local test server as "public" for the first hop only.
    const opts = { resolver: async () => [{ address: '127.0.0.1', family: 4 }], isBlockedAddress: () => false };
    const ok = await safeFetch(`http://public.example:${port}/`, opts);
    expect(ok.status).toBe(200);
    expect(ok.body).toContain('<title>ok</title>');
    await expect(safeFetch(`http://public.example:${port}/redirect-internal`, opts)).rejects.toThrow(/SSRF_BLOCKED/);
  });
});

describe('credentialed HTTPS', () => {
  it('rejects a private address in a mixed answer before sending a write', async () => {
    const { guardedHttps } = await import('./safe-http.js');
    const resolver = async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.2', family: 4 }];
    const init = { method: 'POST', headers: { Authorization: 'fixture' }, body: 'fixture' };
    await expect(guardedHttps('https://publish.example/', init, resolver)).rejects.toThrow(/SSRF_BLOCKED/);
    await expect(guardedHttps('http://publish.example/', init, resolver)).rejects.toThrow(/HTTPS/);
    await expect(guardedHttps('https://127.0.0.1/', init, resolver)).rejects.toThrow(/SSRF_BLOCKED/);
  });
});
