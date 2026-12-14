import { describe, expect, it } from 'vitest';
import { compareFindings, groupFindings, type Audit } from './website-findings.js';

const url = 'https://sample.example/page';
const finding = (code: string, severity = 'medium') => ({
  code, category: 'metadata', severity, message: 'Metadata check', evidence: code, recommendation: 'Check your metadata',
});
const page = (id: string, codes: string[], extra: Partial<Audit> = {}): Audit => ({
  id, url, finalUrl: url, statusCode: 200, title: 'Sample', metaDescription: null, canonicalUrl: null,
  responseTimeMs: 50, wordCount: 240, readinessScore: 89, structuredDataTypes: [],
  defects: codes.map(code => finding(code)), dataOrigin: 'live_observed', fetchedAt: '2026-12-01', ...extra,
});
describe('Technical findings', () => {
  it('separates first occurrences, returning problems, fixed and persistent issues per URL', () => {
    const result = compareFindings([page('a', ['fresh', 'back', 'same', 'same'])], [page('b', ['same', 'fixed'])], [page('c', ['back'])]);
    expect(result.matched).toBe(1);
    expect(result.rows.map(r => [r.finding.code, r.change])).toEqual([
      ['fresh', 'new'], ['back', 'regressed'], ['same', 'unchanged'], ['fixed', 'resolved'],
    ]);
  });
  it('does not claim a fix from missing or failed pages, changed destination, mixed source or missing site samples', () => {
    const before = page('b', ['title']);
    for (const current of [[], [page('a', [], { statusCode: 500 })], [page('a', [], { finalUrl: url + '/redirect' })],
      [page('a', [], { dataOrigin: 'imported' })], [page('a', [], { url: url + '/new' })]]) {
      expect(compareFindings(current, [before]).rows[0]?.change).toBe('unverified');
    }
    const site = { ...finding('ORPHAN_PAGE'), affectedUrls: [url], affectedCount: 1 };
    expect(compareFindings([page('a', [])], [page('b', [])], [], [], [site]).rows[0]?.change).toBe('unverified');
    expect(compareFindings([before]).rows[0]?.change).toBe('observed');
  });
  it('does not report retired word-count checks as verified fixes', () => {
    const old = page('old', [], { defects: [finding('THIN_CONTENT', 'high'), finding('EXTRACTABILITY_LOW_STRUCTURE', 'low')] });
    const after = page('new', [], { defects: [finding('THIN_CONTENT', 'info')] });
    expect(compareFindings([after], [old]).rows.map(row => row.change)).toEqual(['unverified', 'unverified']);
    expect(compareFindings([page('later', [])], [after]).rows[0]?.change).toBe('resolved');
  });
  it('sorts open issues by severity, tracks deterioration, and retains partial resolution evidence', () => {
    const current = page('a', [], { defects: [finding('fresh'), finding('title', 'critical')] });
    const old = page('b', ['title']);
    const second = { url: url + '/second', finalUrl: url + '/second' };
    const result = compareFindings([current, page('c', [], second)], [old, page('d', ['title'], second)]);
    const [issue] = groupFindings(result.rows);
    expect(issue).toMatchObject({ severity: 'critical', code: 'title', open: 1 });
    expect(issue?.occurrences.map(row => row.change)).toEqual(['regressed', 'resolved']);
  });
});
