import type { CrawlRunRecord, OverviewResponse } from '../api.js';

export type Audit = OverviewResponse['audits'][number] & {
  finalUrl?: string; crawlRunId?: string | null; h1Count?: number; imagesWithoutAlt?: number; metaRobots?: string | null;
};
export type Run = Pick<CrawlRunRecord, 'id' | 'seedUrl' | 'maxPages' | 'pagesCrawled' | 'startedAt' | 'finishedAt' | 'dataOrigin'>;
type Group = CrawlRunRecord['groupedIssues'][number] & { sampleEvidence?: string };
export type Investigation = {
  window?: { page: number; size: number; hasNext: boolean };
  history: Run[];
  candidates: Run[];
  current: (Run & Pick<CrawlRunRecord, 'avgReadinessScore' | 'robotsSummary' | 'pagesDiscovered' | 'orphanUrls'>
    & { groupedIssues: Group[] }) | null;
  prior: (Run & { groupedIssues: Group[] }) | null;
  past: Run | null;
  audits: Audit[];
};
export const changes = {
  new: 'New', regressed: 'Regressed', resolved: 'Resolved', unchanged: 'Unchanged',
  improved: 'Improved', unverified: 'Unverified', observed: 'Observed',
};
type Change = keyof typeof changes;
type Finding = Audit['defects'][number];
export type Occurrence = {
  url: string; change: Change; reason: string; current?: Audit; prior?: Audit;
  finding: Finding; before?: Finding; siteCheck?: boolean;
};
export type Issue = Finding & { occurrences: Occurrence[]; open: number };

const severities = ['critical', 'high', 'medium', 'low', 'info'];
function rank(value: string) {
  const index = severities.indexOf(value);
  return index < 0 ? severities.length : index;
}
export function uniquePages(audits: Audit[]) {
  const pages = new Map<string, Audit>();
  for (const page of audits) {
    const existing = pages.get(page.url);
    if (!existing || existing.fetchedAt < page.fetchedAt) pages.set(page.url, page);
  }
  return pages;
}
function defects(audit?: Audit) {
  const rows = new Map<string, Finding>();
  for (const finding of audit?.defects ?? []) {
    const existing = rows.get(finding.code);
    if (!existing || rank(existing.severity) > rank(finding.severity)) rows.set(finding.code, finding);
  }
  return rows;
}
function successful(page: Audit) {
  return page.statusCode >= 200 && page.statusCode < 300;
}
function sameDestination(a: Audit, b: Audit) {
  return a.url === b.url && a.dataOrigin === b.dataOrigin && (a.finalUrl ?? a.url) === (b.finalUrl ?? b.url);
}

/** One count per rule and requested URL. Only like-for-like page evidence can close a finding. */
export function compareFindings(
  current: Audit[], prior: Audit[] = [], past: Audit[] = [], groups: Group[] = [], priorGroups: Group[] = [],
) {
  const now = uniquePages(current);
  const then = uniquePages(prior);
  const earlier = uniquePages(past);
  const rows: Occurrence[] = [];
  let matched = 0;
  for (const url of new Set([...now.keys(), ...then.keys()])) {
    const a = now.get(url);
    const b = then.get(url);
    const c = earlier.get(url);
    const left = defects(a);
    const right = defects(b);
    if (a && b && sameDestination(a, b) && successful(a) && successful(b)) matched++;
    for (const code of new Set([...left.keys(), ...right.keys()])) {
      const finding = left.get(code);
      const before = right.get(code);
      function add(change: Change, reason: string) {
        rows.push({ url, change, reason, current: a, prior: b, finding: (finding ?? before)!, before });
      }
      if (!a) add('unverified', 'This URL was missing from the later crawl.');
      else if (!b) add('observed', 'No previous audit of this URL in the selected scope.');
      else if (!sameDestination(a, b)) add('unverified', 'The final URL or evidence source changed.');
      else if (before && (code === 'EXTRACTABILITY_LOW_STRUCTURE' ||
        (code === 'THIN_CONTENT' && before.severity !== 'info' && finding?.severity !== before.severity))) {
        add('unverified', 'This earlier check used a retired word-count rule. Repeat the audit with the same rules.');
      } else if (!code.startsWith('HTTP_') && (!successful(a) || !successful(b))) {
        add('unverified', 'A failed HTTP response cannot verify a page change.');
      } else if (!finding) {
        if (successful(a)) add('resolved', 'The later audit checked this URL and no longer reported this rule.');
        else add('unverified', 'The URL still returns an unsuccessful response.');
      } else if (!before) {
        if (c && sameDestination(a, c) && (successful(c) || code.startsWith('HTTP_')) && defects(c).has(code)) {
          add('regressed', 'The issue returned after a clear comparison audit.');
        } else add('new', 'First observed against the selected comparison audit.');
      } else if (rank(finding.severity) < rank(before.severity)) add('regressed', 'Severity increased.');
      else if (rank(finding.severity) > rank(before.severity)) add('improved', 'Severity decreased. The issue remains open.');
      else add('unchanged', 'The same rule and severity were recorded on both audits.');
    }
  }

  // Site-level checks depend on the rest of the crawl, sitemap and robots.
  // A grouped issue can list just a representative URL, so its absence alone
  // never establishes that a duplicate, orphan or policy issue was fixed.
  const known = new Set(rows.map(row => JSON.stringify([row.url, row.finding.code])));
  for (const [items, historical] of [[groups, false], [priorGroups, true]] as const) {
    for (const group of items) {
      for (const url of group.affectedUrls ?? []) {
        const key = JSON.stringify([url, group.code]);
        if (known.has(key)) continue;
        known.add(key);
        const finding = { ...group, evidence: group.sampleEvidence ?? 'No sample evidence recorded.' };
        rows.push({
          url, finding, current: now.get(url), prior: then.get(url), siteCheck: true,
          change: historical ? 'unverified' : 'observed',
          reason: historical ? 'The earlier site check needs another full-scope verification.'
            : 'Site check. The recorded URL and evidence may represent a larger group.',
        });
      }
    }
  }
  return { rows, matched };
}

export function groupFindings(rows: Occurrence[]): Issue[] {
  const issues = new Map<string, Issue>();
  for (const row of rows) {
    const code = row.finding.code;
    const issue = issues.get(code) ?? { ...row.finding, occurrences: [], open: 0 };
    if (rank(row.finding.severity) < rank(issue.severity)) issue.severity = row.finding.severity;
    issue.occurrences.push(row);
    if (!['resolved', 'unverified'].includes(row.change)) issue.open++;
    issues.set(code, issue);
  }
  return [...issues.values()].sort((a, b) => Number(!a.open) - Number(!b.open) ||
    rank(a.severity) - rank(b.severity) || b.open - a.open || a.code.localeCompare(b.code));
}
