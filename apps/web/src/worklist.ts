import type { EvidenceSource, PageRecord, WindowKey } from '@ownvero-rank/contracts';
import type { OverviewResponse } from './api.js';

export type Priority = OverviewResponse['opportunities'][number];

export function ownerOf(item: Priority) {
  const assignment = item.evidenceRefs?.findLast(ref => ref.type === 'assignment' && typeof ref.ref === 'string' && ref.ref.trim());
  return typeof assignment?.ref === 'string' ? assignment.ref.trim() : item.assignedTo || '';
}

export function isActive(item: Priority) {
  return ['open', 'in_progress', 'approved', 'awaiting_approval', 'implemented'].includes(item.status);
}

export function worklist(items: Priority[], user: string, filters: Record<string, unknown>) {
  const { owner, priorityState, category } = filters;
  const query = String(filters.q || '').toLowerCase().trim();
  const score = (item: Priority) => item.category === 'page_review' ? -1 : item.priorityScore;
  return items.filter(item => {
    if (category && category !== 'all' && category !== item.category) return false;
    if (priorityState && priorityState !== 'all' && (priorityState === 'active' ? !isActive(item) : item.status !== priorityState)) return false;
    if (owner && owner !== 'all' && ownerOf(item) !== (owner === 'mine' ? user : owner === 'unassigned' ? '' : owner)) return false;
    return !query || [item.title, item.summary, item.targetQuery, item.targetUrl, ...(item.affectedPages ?? [])]
      .some(text => text?.toLowerCase().includes(query));
  }).sort((a, b) => Number(isActive(b)) - Number(isActive(a)) || score(b) - score(a) ||
    a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}

type Capture = {
  captured: string;
  range: WindowKey;
  source: EvidenceSource;
  page: PageRecord;
  latestImport?: string;
  issueCodes?: string[];
  issuesTruncated?: boolean;
};

export function pageCapture(item: Priority): Capture | undefined {
  const ref = item.evidenceRefs?.find(r => r.type === 'page_review');
  const source = ref?.ref;
  if (typeof ref?.detail !== 'string' || (source !== 'demo_seed' && source !== 'imported' && source !== 'live_observed')) return;
  try {
    const stored = JSON.parse(ref.detail);
    const page = stored?.page;
    if (typeof page?.key !== 'string' || !/^[a-f0-9]{64}$/.test(page.key) || typeof page.url !== 'string' ||
      page.url !== item.targetUrl || !['7d','30d','90d','all'].includes(stored.range) ||
      typeof stored.captured !== 'string' || !Number.isFinite(Date.parse(stored.captured))) return;
    const issueCodes = Array.isArray(stored.issueCodes) && stored.issueCodes.every((s: unknown) => typeof s === 'string')
      ? stored.issueCodes : undefined;
    const latestImport = typeof stored.latestImport === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(stored.latestImport)
      && Number.isFinite(Date.parse(stored.latestImport)) ? stored.latestImport : undefined;
    return { source, page, latestImport, captured: stored.captured, range: stored.range, issueCodes, issuesTruncated: stored.issuesTruncated === true };
  } catch { return; }
}
