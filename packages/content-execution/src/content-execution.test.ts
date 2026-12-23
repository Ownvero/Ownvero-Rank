import { describe, expect, it } from 'vitest';
import {
  auditAgentCommerceReadiness,
  computeLineDiff,
  executeControlledPublish,
  generateEvidenceLedBrief,
  normalizeOwnveroCrmEvent,
} from './index.js';

describe('@ownvero-rank/content-execution', () => {
  it('enforces approval and factual gates before publishing and rejects SSRF webhooks', async () => {
    const validDraft =
      'A domestic CCTV drain survey in the UK typically costs £150 to £350 depending on access and report requirements. SWDR includes HD video footage, WRc MSCC5 defect coding, and clear quotation deliverables for Bristol and South West homeowners.';

    await expect(
      executeControlledPublish({
        cmsTarget: 'git_pr',
        brandName: 'SWDR',
        candidateMarkdown: validDraft,
        sourceEvidenceText: '£150 to £350 WRc MSCC5',
        approvalStatus: 'pending_approval',
      }),
    ).rejects.toThrow(/APPROVAL_REQUIRED/);

    await expect(
      executeControlledPublish({
        cmsTarget: 'webhook',
        webhookUrl: 'http://127.0.0.1:9000/hook',
        brandName: 'SWDR',
        candidateMarkdown: validDraft,
        sourceEvidenceText: '£150 to £350 WRc MSCC5',
        approvalStatus: 'approved',
      }),
    ).rejects.toThrow(/SSRF_BLOCKED/);

    const ok = await executeControlledPublish({
      cmsTarget: 'git_pr',
      brandName: 'SWDR',
      candidateMarkdown: validDraft,
      sourceEvidenceText: '£150 to £350 WRc MSCC5',
      approvalStatus: 'approved',
    });
    expect(ok.published).toBe(false);
    expect(ok.executionStatus).toBe('awaiting_connector');
    expect(ok.commitOrPostRef).toBeNull();
    await expect(
      executeControlledPublish({ cmsTarget: 'git_pr', brandName: 'B', candidateMarkdown: 'same', sourceEvidenceText: 'same', approvalStatus: 'approved' }),
    ).rejects.toThrow(/EVIDENCE_REQUIRED/);
    expect(ok.rollbackAvailable).toBe(false);
  });

  it('shows removed duplicates and moved lines in order', () => {
    expect(computeLineDiff('Guide\nSame\nSame\nEnd', 'Guide\nSame\nEnd')).toEqual([
      { type: 'unchanged', text: 'Guide' }, { type: 'unchanged', text: 'Same' },
      { type: 'removed', text: 'Same' }, { type: 'unchanged', text: 'End' },
    ]);
    const moved = computeLineDiff('Header\nScope\nPrice', 'Header\nPrice\nScope');
    expect(moved.filter(row => row.type === 'removed')).toHaveLength(1);
    expect(moved.filter(row => row.type === 'added')).toHaveLength(1);
  });

  it('audits Agent Commerce readiness, computes diffs, generates briefs, and normalizes Ownvero CRM webhooks', () => {
    const html = `<html><head><link rel="ucp" href="/.well-known/ucp.json"><script type="application/ld+json">{"@context":"https://schema.org","@type":"Service","areaServed":"Bristol","offers":{"@type":"Offer","price":"180"}}</script></head><body><p>From £180</p><a href="/quote">Request Quote</a><a href="tel:+441170000000">Call</a></body></html>`;
    const commerce = auditAgentCommerceReadiness('https://swdr.co.uk/services', html);
    expect(commerce.score).toBe(100);

    const diff = computeLineDiff('Line A\nLine B', 'Line A\nLine C');
    expect(diff.some((l) => l.type === 'removed' && l.text === 'Line B')).toBe(true);
    expect(diff.some((l) => l.type === 'added' && l.text === 'Line C')).toBe(true);

    const brief = generateEvidenceLedBrief({
      targetQuery: 'cctv drain survey cost uk',
      targetUrl: 'https://swdr.co.uk/guides/cctv-cost',
      intent: 'commercial',
      brandName: 'SWDR',
      competitorDomains: ['dyno.com'],
    });
    expect(brief.recommendedWordRange).toEqual([0, 0]); // No target for legacy clients.
    expect(brief.requiredSchemaTypes).toContain('Offer');
    expect(brief.requiredSections.join(' ')).not.toMatch(/\d+\s+words/i);

    const normalized = normalizeOwnveroCrmEvent({
      externalRef: 'OVL-99',
      eventType: 'conversion',
      referrer: 'https://chatgpt.com/',
      landingUrl: 'https://swdr.co.uk/services/no-dig',
      valuePence: 195000,
    });
    expect(normalized.sourceChannel).toBe('ai_chatgpt');
    expect(normalized.valueCents).toBe(195000);
  });
});
