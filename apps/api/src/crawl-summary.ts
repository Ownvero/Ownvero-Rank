import { sql, type OwnveroRankDb } from '@ownvero-rank/db';
import type { GroupedCrawlIssue, RobotsPolicySummary } from '@ownvero-rank/search-infra';

// Keep counts exact and evidence samples small. Page findings remain available
// via every member audit; site checks are explicitly labelled as samples.
export async function summarizeCrawl(db: OwnveroRankDb, id: string, seed: string, robots: RobotsPolicySummary) {
  const stats = (await db.execute(sql`
    SELECT count(audit)::int AS pages, round(avg((audit->>'readinessScore')::numeric)) AS score,
      count(*) FILTER (WHERE state='blocked')::int AS blocked,
      count(*) FILTER (WHERE state IN ('skipped', 'loop'))::int AS skipped
    FROM crawl_frontier WHERE job_id = ${id}
  `)).rows[0]!;
  const grouped = await db.execute(sql`
    WITH observations AS (
      SELECT DISTINCT ON (d->>'code', f.position) d->>'code' AS code, f.position, d
      FROM crawl_frontier f CROSS JOIN LATERAL jsonb_array_elements(f.audit->'defects') d
      WHERE f.job_id = ${id}
      ORDER BY d->>'code', f.position
    )
    SELECT DISTINCT ON (code) d, count(*) OVER (PARTITION BY code)::int AS n
    FROM observations ORDER BY code, position
  `);
  const issues: GroupedCrawlIssue[] = grouped.rows.map(row => {
    const { code, category, severity, message, recommendation, url, evidence } = row.d as Record<string, string>;
    return { code, category, severity, message, recommendation, affectedCount: Number(row.n),
      affectedUrls: [url], sampleEvidence: evidence } as GroupedCrawlIssue;
  });
  const site = await db.execute(sql`
    WITH checked AS MATERIALIZED (
      SELECT url, in_sitemap, lower(audit->>'title') AS title, lower(audit->>'metaDescription') AS description,
        audit->>'contentHash' AS hash, audit->'internalLinks' AS links, (audit->>'statusCode')::int AS status
      FROM crawl_frontier WHERE job_id = ${id} AND audit IS NOT NULL
    ), links AS MATERIALIZED (
      SELECT url AS source, link AS target FROM checked, LATERAL jsonb_array_elements_text(links) link
      WHERE url <> link
    ), pages AS (
      SELECT url, in_sitemap, title, description,
        count(*) OVER (PARTITION BY title) AS titles,
        count(*) OVER (PARTITION BY description) AS descriptions,
        count(*) OVER (PARTITION BY hash) AS copies
      FROM checked WHERE status BETWEEN 200 AND 299
    ), problems AS (
      SELECT 'DUPLICATE_TITLE' AS code, url, title AS evidence FROM pages WHERE titles > 1 AND title IS NOT NULL
      UNION ALL SELECT 'DUPLICATE_META_DESCRIPTION', url, description FROM pages WHERE descriptions > 1 AND description IS NOT NULL
      UNION ALL SELECT 'DUPLICATE_CONTENT', url, 'Same HTML hash' FROM pages WHERE copies > 1
      UNION ALL SELECT 'ORPHAN_PAGE', url, 'No observed inbound links from other audited pages'
        FROM pages WHERE in_sitemap AND url <> ${seed} AND url <> ${new URL('/', seed).href}
          AND NOT EXISTS (SELECT 1 FROM links WHERE target = url)
      UNION ALL SELECT 'REDIRECT_LOOP', url, 'Repeated URL in redirect chain'
        FROM crawl_frontier WHERE job_id = ${id} AND state = 'loop'
      UNION ALL SELECT 'BROKEN_INTERNAL_TARGET', source, min(target || ' returned HTTP ' || status)
        FROM links JOIN checked ON checked.url = links.target WHERE status >= 400 GROUP BY source
    )
    SELECT * FROM (
      SELECT code, url, left(evidence, 2048) AS evidence, count(*) OVER (PARTITION BY code)::int AS n,
        row_number() OVER (PARTITION BY code ORDER BY url) AS sample
      FROM problems
    ) ranked WHERE sample <= 20 ORDER BY code, sample
  `);
  const rules: Record<string, [GroupedCrawlIssue['category'], GroupedCrawlIssue['severity'], string, string]> = {
    DUPLICATE_TITLE: ['metadata', 'high', 'Shared title', 'Differentiate pages that answer different queries.'],
    DUPLICATE_META_DESCRIPTION: ['metadata', 'medium', 'Shared description', 'Write a description that reflects this URL.'],
    DUPLICATE_CONTENT: ['canonical', 'high', 'Identical HTML', 'Check whether duplicate URLs should be consolidated.'],
    ORPHAN_PAGE: ['links', 'medium', 'Unlinked sitemap page', 'Verify coverage and add relevant links from hub pages.'],
    REDIRECT_LOOP: ['indexability', 'high', 'Redirect loop', 'Point this URL directly at its intended final destination.'],
    BROKEN_INTERNAL_TARGET: ['links', 'high', 'Link to a failed page', 'Repair the link or restore the target, then crawl both URLs again.'],
  };
  for (const { code, url, n, evidence } of site.rows as Array<{ code: string; url: string; n: number; evidence: string }>) {
    const group = issues.find(i => i.code === code);
    if (group) group.affectedUrls.push(url);
    else {
      const [category, severity, message, recommendation] = rules[code]!;
      issues.push({ code, category, severity, message, recommendation, affectedCount: n,
        affectedUrls: [url], sampleEvidence: evidence });
    }
  }
  const blocked = robots.blockedAiCrawlers.filter(bot => ['OAI-SearchBot', 'PerplexityBot', 'Claude-SearchBot'].includes(bot));
  if (blocked.length) issues.push({
    code: 'ROBOTS_BLOCKS_AI_SEARCH_BOTS', category: 'indexability', severity: 'high',
    message: 'Search crawlers excluded from this site', recommendation: 'Confirm the policy with the site owner before changing access.',
    affectedCount: 1, affectedUrls: [new URL('/robots.txt', seed).href], sampleEvidence: blocked.join(', '),
  });
  const severity = ['critical', 'high', 'medium', 'low', 'info'];
  issues.sort((a, b) => severity.indexOf(a.severity) - severity.indexOf(b.severity) || b.affectedCount - a.affectedCount);
  const orphans = issues.find(i => i.code === 'ORPHAN_PAGE');
  return {
    pagesCrawled: Number(stats.pages), avgReadinessScore: Number(stats.score),
    totalDefects: issues.reduce((sum, issue) => sum + issue.affectedCount, 0),
    orphanUrls: orphans?.affectedUrls ?? [],
    robotsSummary: { ...robots, blockedByPolicy: Number(stats.blocked), skippedFetches: Number(stats.skipped),
      orphanCount: orphans?.affectedCount ?? 0, groupedUrlsSampled: true },
    groupedIssues: issues as unknown as Array<Record<string, unknown>>,
  };
}
