import { describe, expect, it } from 'vitest';
import { ownerOf, pageCapture, worklist, type Priority } from './worklist.js';

const base: Priority = {
  id: 'open', title: 'Fix title', summary: 'Audit evidence', category: 'technical_seo', status: 'open',
  targetUrl: 'https://example.test/guide', targetQuery: 'Guide Price', priorityScore: 67,
  effortLevel: 'low', riskLevel: 'low', estimatedCostCents: 120, estimatedMonthlyValueCents: 0,
  dataOrigin: 'demo_seed', linkedDiagnosisStage: null, confidence: 0.6, evidenceStrength: 0.7,
};
const review: Priority = { ...base, id: 'review', category: 'page_review', status: 'in_progress', assignedTo: 'old',
  priorityScore: 0, evidenceRefs: [
    { type: 'assignment', ref: 'first' }, { type: 'assignment', ref: 'me' }, { type: 'outcome_note', ref: 'other' },
  ] };
const verified: Priority = { ...base, id: 'verified', priorityScore: 98, status: 'verified', assignedTo: 'member' };
const all = [verified, review, base];

describe('project worklist', () => {
  it('keeps active reviews ahead of completed scores and reads the last assignment', () => {
    expect(worklist(all, 'me', {})).toEqual([base, review, verified]);
    expect(all[0]).toBe(verified);
    expect(ownerOf(review)).toBe('me');
    expect(worklist(all, 'me', { owner: 'mine', priorityState: 'active' })).toEqual([review]);
    expect(worklist(all, 'me', { owner: 'member', priorityState: 'verified' })).toEqual([verified]);
    expect(worklist(all, 'me', { owner: 'unassigned', q: ' PRICE ' })).toEqual([base]);
    expect(worklist(all, 'me', { category: 'page_review', q: 'example.test' })).toEqual([review]);
    expect(worklist(all, 'me', { category: 'page_review', priorityState: 'open' })).toEqual([]);
  });

  it('keeps captured codes, distinguishes legacy captures and rejects mismatched or malformed evidence', () => {
    const page = { key: 'a'.repeat(64), url: base.targetUrl, issues: 17 };
    const snapshot = { page, captured: '2026-01-05T00:00:00Z', range: '30d' };
    const read = (detail: string, ref = 'demo_seed') => pageCapture({ ...review,
      evidenceRefs: [{ type: 'page_review', ref, detail }] });
    expect(read(JSON.stringify(snapshot))?.issueCodes).toBeUndefined();
    expect(read(JSON.stringify({ ...snapshot, issueCodes: ['NO_H1'], issuesTruncated: true })))
      .toMatchObject({ source: 'demo_seed', issueCodes: ['NO_H1'], issuesTruncated: true, range: '30d' });
    expect(read(JSON.stringify({ ...snapshot, page: { ...page, url: 'https://other.test' } }))).toBeUndefined();
    expect(read(JSON.stringify({ ...snapshot, page: { ...page, key: '/../' } }))).toBeUndefined();
    expect(read(JSON.stringify(snapshot), 'unknown')).toBeUndefined();
    expect(read('broken')).toBeUndefined();
  });
});
