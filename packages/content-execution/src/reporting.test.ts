import { describe, expect, it } from 'vitest';
import {
  buildCsvExport, buildWhiteLabelHtmlReport, buildWhiteLabelPdfReport, executiveSummary, reportLabels,
} from './index.js';

const project = { currency: 'EUR', monthlySpendCents: 4.25, dataOrigin: 'live_observed' };
const meta = {
  projectName: 'Test & Co', primaryDomain: 'test.example', market: 'DE',
  topOpportunities: [], groupedIssues: [],
};
const event = { dataOrigin: 'live_observed', eventType: 'conversion', valueCents: 12345 };

describe('Legacy report safeguards', () => {
  it('protects text in headers and rows while retaining signed numeric values', () => {
    for (const prefix of ['=', '+', '-', '@', '  =', '\t', '\u0001 +', '＝', '＋', '＠', '－']) {
      const cell = prefix + 'test';
      expect(buildCsvExport([cell], [[cell]])).toBe("'" + cell + "\n'" + cell + '\n');
    }
    expect(buildCsvExport(['Value', 'Delta', 'Empty'], [['=A,"b"', -0.25, null], ['\n@x', -12, '']]))
      .toBe('Value,Delta,Empty\n"\'=A,""b""",-0.25,\n"\'\n@x",-12,\n');
  });

  it('defaults an imported project to live evidence and supports a separate imported cohort', () => {
    const onboarded = { ...project, dataOrigin: 'imported' };
    const rows = [event, { ...event, valueCents: 678, dataOrigin: 'imported' }];
    expect(executiveSummary(onboarded, [], [], rows, [])).toMatchObject({
      evidenceOrigin: 'live_observed', kpis: { attributedRevenueCents: 12345 },
    });
    expect(executiveSummary(onboarded, [], [], rows, [], 'imported')).toMatchObject({
      evidenceOrigin: 'imported', kpis: { attributedRevenueCents: 678 },
    });
  });

  it('uses a single project origin, AI answer denominator and most recent audit per URL', () => {
    const answer = { engine: 'chatgpt', cited: true, dataOrigin: 'live_observed' };
    const audit = { id: 'old', fetchedAt: new Date(0), url: 'https://test.example', readinessScore: 10, dataOrigin: 'live_observed' };
    const input = {
      ...meta,
      ...executiveSummary(project,
        [answer, { ...answer, cited: false }, { ...answer, engine: 'google_organic' },
          { ...answer, engine: 'bing_organic' }, { ...answer, dataOrigin: 'simulated' }],
        [{ ...audit, id: 'new', fetchedAt: new Date(50), readinessScore: 80 }, audit,
          { ...audit, url: 'https://demo.example', dataOrigin: 'demo_seed' }],
        [event, { ...event, eventType: 'enquiry' }, { ...event, dataOrigin: 'imported' }],
        [{ status: 'open' }, { status: 'closed' }]),
    };
    expect(input.kpis).toMatchObject({ citationSampleSize: 2, citationRatePct: 50, auditedPages: 1,
      avgReadinessScore: 80, openOpportunities: 1, attributedRevenueCents: 12345 });
    for (const output of [buildWhiteLabelHtmlReport(input), buildWhiteLabelPdfReport(input).toString('latin1')]) {
      expect(output).toContain('EUR 123.45');
      expect(output).toContain('live observed');
      expect(output).toContain('4.25 cents');
      expect(output).not.toContain('GBP');
    }
  });

  it('distinguishes missing evidence, measured zero, demo and single-page prospect scope', () => {
    const input = { ...meta, ...executiveSummary({ ...project, dataOrigin: 'demo_seed' }, [], [], [], []) };
    expect(reportLabels(input)).toMatchObject({ citations: 'Unavailable', readiness: 'Unavailable', revenue: 'Unavailable' });
    expect(buildWhiteLabelHtmlReport(input)).toContain('Fictional demo data');
    const zero = { ...meta, ...executiveSummary(project, [], [], [{ ...event, eventType: 'qualified_lead' }], []) };
    expect(reportLabels(zero).revenue).toBe('EUR 0.00');
    const html = buildWhiteLabelHtmlReport({ ...zero, prospect: true, evidenceOrigin: 'imported' });
    expect(html).toContain('Single URL audit | imported');
    expect(html).not.toContain('EUR 0.00');
    expect(html).not.toContain('4.25 cents');
  });
});
