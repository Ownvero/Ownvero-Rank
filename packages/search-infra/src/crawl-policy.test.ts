import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { parseRobotsTxt, runMultiPageSiteCrawl, type SafeFetchResult } from './index.js';

const origin = 'https://publisher.example';
const seedUrl = origin + '/';
const requestDelayMs = 0;
function reply(url: string, body = '', status = 200): SafeFetchResult {
  return { finalUrl: url, status, headers: {}, body, truncated: false, redirectHops: 0, elapsedMs: 2 };
}

describe('multi-page crawl boundaries', () => {
  it('merges only matching agent groups and applies wildcards, case, ties, escaping and path anchors', async () => {
    const policy = [
      'User-agent: *', 'Disallow: /', '', '# A blank line must not join distinct rule groups',
      'User-agent: Ownvero Rank-searchauditbot', 'User-agent: OtherBot', 'Disallow: /private',
      'Disallow: /*.zip$', 'Disallow: /temporary*?preview=*', 'Disallow: /café',
      'User-agent: Ownvero Rank-SearchAuditBot', 'Allow: /private/public', 'Disallow: /private/public',
      'User-agent: Googlebot', 'Disallow:',
    ].join('\n');
    expect(parseRobotsTxt(policy).aiCrawlerAccess.Googlebot).toBe('allowed');
    const paths = ['/private', '/%70rivate', '/private/public', '/Private', '/a.zip',
      '/temporary/?preview=1', '/café', '/a.zip?download=1', '/private/public#copy'];
    const requested: string[] = [];
    const result = await runMultiPageSiteCrawl({
      seedUrl, requestDelayMs,
      fetchPage: async (url) => {
        const path = url.slice(origin.length);
        requested.push(path);
        if (path === '/robots.txt') return reply(url, policy);
        if (path === '/sitemap.xml') return reply(url, paths.map((p) => `<loc>${origin}${p}</loc>`).join(''));
        return reply(url, '<title>Publisher</title>');
      },
    });
    expect(requested).toEqual(['/robots.txt', '/sitemap.xml', '/', '/private/public', '/Private', '/a.zip?download=1']);
    expect(result.robots.blockedByPolicy).toBe(5);
    expect(result.orphanUrls).toEqual([origin + '/private/public', origin + '/Private', origin + '/a.zip?download=1']);
  });

  it('checks response and HTML indexing directives together and flags conflicting canonicals', async () => {
    const result = await runMultiPageSiteCrawl({
      seedUrl, requestDelayMs, maxPages: 2,
      fetchPage: async url => {
        if (url.endsWith('.txt') || url.endsWith('.xml')) return reply(url, '', 404);
        if (url === seedUrl) return { ...reply(url,
          '<meta name="robots" content="index"><link rel="canonical" href="/"><link rel="canonical" href="/other"><a href="/page">Read</a>'),
          headers: { 'x-robots-tag': 'noindex, nofollow' } };
        return reply(url, '<meta name="robots" content="follow"><meta name="googlebot" content="none">');
      },
    });
    expect(result.pages[0]?.metaRobots).toContain('noindex');
    expect(result.pages[0]?.defects.map(d => d.code)).toContain('CANONICAL_MULTIPLE');
    expect(result.groupedIssues.find(issue => issue.code === 'META_ROBOTS_NOINDEX')?.affectedCount).toBe(2);
  });

  it('checks redirects, sitemaps, port and robots scope before opening a socket', async () => {
    const seen: string[] = [];
    let root = '';
    const server = createServer((req, res) => {
      seen.push(req.url!);
      if (req.url === '/robots.txt') return res.end(`User-agent: *\nDisallow: /blocked\nSitemap: ${root}/default.xml\nSitemap: http://other.example/sitemap.xml`);
      if (req.url === '/default.xml') return res.end('<sitemapindex><loc>http://other.example/x</loc></sitemapindex>');
      if (req.url === '/') return res.end('<a href="/redirect">A</a><a href="/cross">B</a><a href="http://publisher.example:9000/x">C</a><a href="/loop">D</a><a href="/ok">OK</a>');
      if (req.url === '/ok') return res.end('<title>Allowed</title>');
      res.writeHead(302, { location: req.url === '/cross' ? 'http://other.example/page' : req.url === '/loop' ? '/loop' : '/blocked' });
      res.end();
    });
    await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    root = `http://publisher.example:${(server.address() as AddressInfo).port}`;
    try {
      const result = await runMultiPageSiteCrawl({
        seedUrl: root, requestDelayMs,
        fetchOptions: {
          resolver: async (host) => {
            if (host !== 'publisher.example') throw new Error('Out of scope host');
            return [{ address: '127.0.0.1', family: 4 }];
          },
          isBlockedAddress: () => false,
        },
      });
      expect(seen).toEqual(['/robots.txt', '/default.xml', '/', '/redirect', '/cross', '/loop', '/ok']);
      expect(result.pages.map((p) => p.url)).toEqual([root + '/', root + '/ok']);
      expect(result.robots.blockedByPolicy).toBe(4);
      expect(result.robots.skippedFetches).toBe(1);
      expect(result.groupedIssues.find((i) => i.code === 'REDIRECT_LOOP')?.affectedUrls).toEqual([root + '/loop']);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it.each([['deny', 200], ['throttle', 429], ['outage', 503], ['truncated', 200]] as const)(
    'stops before requesting any page or sitemap on %s', async (mode, status) => {
      const seen: string[] = [];
      await expect(runMultiPageSiteCrawl({
        seedUrl, requestDelayMs,
        fetchPage: async (url) => {
          seen.push(url);
          return { ...reply(url, 'User-agent: *\nDisallow: /', status), truncated: mode === 'truncated' };
        },
      })).rejects.toThrow();
      expect(seen).toEqual([origin + '/robots.txt']);
    },
  );

  it('does not convert cancellation during optional discovery into a successful audit', async () => {
    const controller = new AbortController();
    const seen: string[] = [];
    await expect(runMultiPageSiteCrawl({
      seedUrl, requestDelayMs, fetchOptions: { signal: controller.signal },
      fetchPage: async (url) => {
        seen.push(url);
        if (url.endsWith('.xml')) controller.abort(new Error('Cancelled'));
        return reply(url, '', 404);
      },
    })).rejects.toThrow('Cancelled');
    expect(seen).toEqual([origin + '/robots.txt', origin + '/sitemap.xml']);
  });

  it('caps the attempted frontier even when pages are unreachable and never recommends an unvisited orphan', async () => {
    const seen: string[] = [];
    const result = await runMultiPageSiteCrawl({
      seedUrl, requestDelayMs, maxPages: 2,
      fetchPage: async (url) => {
        if (url.endsWith('robots.txt')) return reply(url, '', 404);
        if (url.endsWith('.xml')) return reply(url, Array.from({ length: 100 }, (_, i) => `<loc>${origin}/${i}</loc>`).join(''));
        seen.push(url);
        if (url !== seedUrl) throw new Error('Unavailable');
        return reply(url, '<a href="/another">Another</a><a href="/extra">Extra</a>');
      },
    });
    expect(seen).toHaveLength(6);
    expect(result.pagesCrawled).toBe(1);
    expect(result.orphanUrls).toEqual([]);
  });
});
