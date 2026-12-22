/**
 * White-Label Reporting Engine (CSV exports, Print-ready HTML/PDF executive reports,
 * and Prospect Audit reports) with strict data-origin transparency.
 */

function escapeCsvCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : '';
  const raw = String(val);
  // A quoted CSV cell can still be evaluated by a spreadsheet. Protect text
  // including headers and whitespace-prefixed operators, preserving numeric fields.
  const s = /^[\s\u0000-\u001f]*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(raw) ? "'" + raw : raw;
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildCsvExport(headers: readonly string[], rows: ReadonlyArray<readonly unknown[]>): string {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const r of rows) {
    lines.push(r.map(escapeCsvCell).join(','));
  }
  return lines.join('\n') + '\n';
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch);
}

export interface WhiteLabelBrandConfig {
  brandName?: string;
  accentHex?: string;
  reportFooter?: string;
}

export interface ExecutiveReportInput {
  brand?: WhiteLabelBrandConfig | null;
  projectName: string;
  primaryDomain: string;
  market: string;
  generatedAt?: string;
  currency?: string;
  evidenceOrigin?: string;
  revenueEvents?: number;
  prospect?: boolean;
  crawlOrigin?: string;
  kpis: {
    citationRatePct: number;
    citationSampleSize: number;
    avgReadinessScore: number;
    auditedPages: number;
    openOpportunities: number;
    attributedRevenueCents: number;
    monthlySpendCents: number;
  };
  topOpportunities: ReadonlyArray<{
    title: string;
    priorityScore: number;
    category: string;
    proposedSolution?: string | null;
    successCriteria?: string | null;
    dataOrigin: string;
  }>;
  groupedIssues: ReadonlyArray<{
    code: string;
    severity: string;
    affectedCount: number;
    recommendation: string;
  }>;
}

// The three executive report entry points share one all-time cohort.
// Opportunity and crawl origins are displayed separately from the KPIs.
export function executiveSummary(
  project: { dataOrigin: string; currency: string; monthlySpendCents: number },
  observations: readonly { engine: string; cited: boolean; dataOrigin: string }[],
  audits: readonly { id: string; url: string; fetchedAt: Date; readinessScore: number; dataOrigin: string }[],
  events: readonly { eventType: string; valueCents: number; dataOrigin: string }[],
  opportunities: readonly { status: string }[],
  selected?: 'live_observed' | 'imported' | 'demo_seed',
) {
  // Onboarding can use a pasted profile. That describes the profile, not the
  // evidence cohort for later reports. Match the portfolio's default scope.
  const origin = selected ?? (project.dataOrigin === 'demo_seed' ? 'demo_seed' : 'live_observed');
  const answers = observations.filter(o => o.dataOrigin === origin && o.engine !== 'google_organic' && o.engine !== 'bing_organic');
  const latest = new Map<string, typeof audits[number]>();
  for (const audit of audits) {
    if (audit.dataOrigin !== origin) continue;
    const prior = latest.get(audit.url);
    if (!prior || audit.fetchedAt > prior.fetchedAt ||
      (+audit.fetchedAt === +prior.fetchedAt && audit.id > prior.id)) latest.set(audit.url, audit);
  }
  const revenue = events.filter(row => row.dataOrigin === origin);
  return {
    currency: project.currency, evidenceOrigin: origin, revenueEvents: revenue.length,
    kpis: {
      citationSampleSize: answers.length,
      citationRatePct: answers.length ? Math.round(1000 * answers.filter(o => o.cited).length / answers.length) / 10 : 0,
      auditedPages: latest.size,
      avgReadinessScore: latest.size ? Math.round([...latest.values()].reduce((sum, a) => sum + a.readinessScore, 0) / latest.size) : 0,
      openOpportunities: opportunities.filter(o => o.status === 'open').length,
      attributedRevenueCents: revenue.reduce((sum, r) => sum + (r.eventType === 'conversion' ? r.valueCents : 0), 0),
      monthlySpendCents: project.monthlySpendCents,
    },
  };
}

export function reportLabels(input: ExecutiveReportInput) {
  const k = input.kpis;
  const currency = input.currency?.toUpperCase();
  const value = currency && /^[A-Z]{3}$/.test(currency)
    ? currency + ' ' + (k.attributedRevenueCents / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : k.attributedRevenueCents + ' minor units';
  const origin = input.evidenceOrigin === 'demo_seed' ? 'Fictional demo data' : input.evidenceOrigin?.replaceAll('_', ' ') || 'Origin unspecified';
  return {
    scope: input.prospect ? 'Single URL audit | ' + origin
      : (input.evidenceOrigin ? 'All-time answers, audits and conversions | ' : '') + origin,
    citations: k.citationSampleSize ? k.citationRatePct + '%' : 'Unavailable',
    readiness: k.auditedPages ? k.avgReadinessScore + '/100' : 'Unavailable',
    revenue: input.prospect || input.revenueEvents === 0 ? 'Unavailable' : value,
    // The provider meter records fractional cents without a per-charge currency or FX conversion.
    spend: input.prospect ? 'Unavailable' : k.monthlySpendCents.toLocaleString('en-GB', { maximumFractionDigits: 6 }) + ' cents',
    issues: input.crawlOrigin ? 'Latest crawl | ' + input.crawlOrigin.replaceAll('_', ' ') : 'Grouped issues',
  };
}

export function buildWhiteLabelHtmlReport(input: ExecutiveReportInput): string {
  const labels = reportLabels(input);
  const brandName = input.brand?.brandName || 'Ownvero Rank Search Intelligence';
  const accent = /^#[0-9a-fA-F]{6}$/.test(input.brand?.accentHex ?? '') ? input.brand!.accentHex! : '#9a672e';
  const footer = input.brand?.reportFooter || `Prepared by ${brandName} · Evidence-led Search Intelligence`;
  const ts = input.generatedAt ?? new Date().toISOString().slice(0, 10);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(input.projectName)} — Executive Search Intelligence Report</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #1c1917; background: #fafaf9; margin: 0; padding: 32px; line-height: 1.5; }
    .sheet { max-width: 960px; margin: 0 auto; background: #ffffff; border: 1px solid #e7e5e4; border-radius: 10px; padding: 36px; }
    header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid ${accent}; padding-bottom: 16px; margin-bottom: 24px; }
    h1 { font-size: 22px; font-weight: 600; margin: 0 0 4px 0; }
    h2 { font-size: 15px; font-weight: 600; margin: 28px 0 12px 0; border-bottom: 1px solid #e7e5e4; padding-bottom: 6px; }
    .meta { font-size: 12px; color: #57534e; font-family: ui-monospace, monospace; }
    .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 20px; }
    .kpi { border: 1px solid #e7e5e4; border-radius: 8px; padding: 14px; }
    .kpi-label { font-size: 11px; color: #57534e; }
    .kpi-val { font-size: 22px; font-weight: 600; font-variant-numeric: tabular-nums; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #e7e5e4; vertical-align: top; }
    th { color: #57534e; font-weight: 500; }
    .tag { display: inline-block; padding: 2px 6px; border-radius: 4px; background: #f5f5f4; font-family: ui-monospace, monospace; font-size: 11px; }
    footer { margin-top: 32px; padding-top: 12px; border-top: 1px solid #e7e5e4; font-size: 11px; color: #78716c; display: flex; justify-content: space-between; }
    @media print { body { background: #fff; padding: 0; } .sheet { border: none; padding: 0; } }
  </style>
</head>
<body>
  <div class="sheet">
    <header>
      <div>
        <div class="meta">${escapeHtml(brandName)}</div>
        <h1>${escapeHtml(input.projectName)} — Search &amp; AI Visibility Report</h1>
        <div class="meta">${escapeHtml(input.primaryDomain)} · Market ${escapeHtml(input.market)} · Generated ${escapeHtml(ts)}</div>
      </div>
      <div class="tag">Print / Save as PDF</div>
    </header>

    <p class="meta">${escapeHtml(labels.scope)}</p>
    <div class="grid">
      <div class="kpi"><div class="kpi-label">AI citation rate (n=${input.kpis.citationSampleSize})</div><div class="kpi-val">${escapeHtml(labels.citations)}</div></div>
      <div class="kpi"><div class="kpi-label">Technical readiness (${input.kpis.auditedPages} pages)</div><div class="kpi-val">${escapeHtml(labels.readiness)}</div></div>
      <div class="kpi"><div class="kpi-label">Conversion value</div><div class="kpi-val">${escapeHtml(labels.revenue)}</div></div>
      <div class="kpi"><div class="kpi-label">Monthly project meter</div><div class="kpi-val">${escapeHtml(labels.spend)}</div></div>
    </div>

    <h2>Prioritised Opportunities (${input.topOpportunities.length})</h2>
    <table>
      <thead><tr><th>Priority</th><th>Opportunity</th><th>Proposed Solution &amp; Success Criteria</th><th>Origin</th></tr></thead>
      <tbody>
        ${input.topOpportunities
          .map(
            (o) => `<tr>
          <td><span class="tag">${o.priorityScore}</span></td>
          <td><strong>${escapeHtml(o.title)}</strong><div class="meta">${escapeHtml(o.category)}</div></td>
          <td>${escapeHtml(o.proposedSolution || '')}${o.successCriteria ? `<div class="meta">Target: ${escapeHtml(o.successCriteria)}</div>` : ''}</td>
          <td><span class="tag">${escapeHtml(o.dataOrigin)}</span></td>
        </tr>`,
          )
          .join('') || '<tr><td colspan="4">No open opportunities recorded yet.</td></tr>'}
      </tbody>
    </table>

    <h2>${escapeHtml(labels.issues)}</h2>
    <table>
      <thead><tr><th>Issue</th><th>Severity</th><th>Pages</th><th>Remediation</th></tr></thead>
      <tbody>
        ${input.groupedIssues
          .map(
            (i) => `<tr>
          <td class="meta">${escapeHtml(i.code)}</td>
          <td><span class="tag">${escapeHtml(i.severity)}</span></td>
          <td>${i.affectedCount}</td>
          <td>${escapeHtml(i.recommendation)}</td>
        </tr>`,
          )
          .join('') || '<tr><td colspan="4">No grouped issues available.</td></tr>'}
      </tbody>
    </table>

    <footer>
      <span>${escapeHtml(footer)}</span>
      <span>${input.prospect ? 'Findings cover the supplied page only.' : 'Conversion value excludes leads and enquiries. Provider charges are tracked separately.'}</span>
    </footer>
  </div>
</body>
</html>`;
}
