import { validateSafeOutboundUrl } from '@ownvero-rank/contracts';
import { extractSitemapUrls } from '@ownvero-rank/search-infra';
import type { pageAudits } from '@ownvero-rank/db';

type Audit = Pick<typeof pageAudits.$inferSelect,
  'url' | 'finalUrl' | 'statusCode' | 'title' | 'canonicalUrl' | 'metaRobots' | 'structuredDataTypes' | 'defects' | 'dataOrigin'>;

function publicPage(value: string) {
  const validated = validateSafeOutboundUrl(value);
  if (!validated.safe || !validated.normalizedUrl) return;
  const url = new URL(validated.normalizedUrl);
  if (url.protocol !== 'https:' || url.port || url.search || url.hash || url.href.length >= 2048 ||
    /[\r\n]|%0[ad]/i.test(value) || url.pathname.startsWith('//')) return;
  return url;
}

/** Read-only candidates for one recorded observation. This never requests the site,
 * infers policy consent, or treats a snapshot as a verified deployment. */
export function crawlPreviews(audit: Audit) {
  const from = publicPage(audit.url);
  const to = publicPage(audit.finalUrl);
  if (!from || !to || from.origin !== to.origin || audit.statusCode !== 200 ||
    !['live_observed', 'imported'].includes(audit.dataOrigin) ||
    /\b(noindex|none)\b/i.test(audit.metaRobots ?? '') ||
    audit.defects.some(d => ['CANONICAL_INVALID_URL', 'CANONICAL_CROSS_DOMAIN', 'CANONICAL_NOINDEX_CONFLICT',
      'CANONICAL_MULTIPLE', 'META_ROBOTS_NOINDEX'].includes(String(d.code)))) return null;
  if (audit.canonicalUrl && (!URL.canParse(audit.canonicalUrl, to.href) ||
    new URL(audit.canonicalUrl, to).href !== to.href)) return null;

  const escaped = to.href.replaceAll('&', '&amp;').replaceAll("'", '&apos;');
  const sitemap = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    '  <url><loc>' + escaped + '</loc></url>',
    '</urlset>',
  ].join('\n');
  const parsed = extractSitemapUrls(sitemap);
  if (parsed.urls.length !== 1 || parsed.urls[0]!.replaceAll('&apos;', "'") !== to.href) return null;
  const robots = 'Sitemap: ' + new URL('/sitemap.xml', to).href;
  // Existing schema needs a separate merge review. Never duplicate it.
  const title = audit.title?.trim();
  const schema = title && title.length <= 512 && !audit.structuredDataTypes.length &&
    !audit.defects.some(d => String(d.code).startsWith('JSONLD_'))
    ? JSON.stringify({ '@context': 'https://schema.org', '@type': 'WebPage', url: to.href, name: title }, null, 2)
      .replaceAll('<', '\\u003c').replaceAll('>', '\\u003e').replaceAll('&', '\\u0026')
    : undefined;
  const redirect = from.href !== to.href && audit.dataOrigin === 'live_observed' &&
    audit.defects.some(d => d.code === 'REDIRECT_CHAIN')
    ? JSON.stringify({ from: from.href, to: to.href, status: 301 }, null, 2)
    : undefined;
  return { sitemap, robots, schema, redirect };
}
