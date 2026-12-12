import * as cheerio from 'cheerio';
import { assertSafeOutboundUrl } from '@signal/contracts';
import { evaluateFactualFidelity, type FactualFidelityReport } from '@signal/intelligence';

/**
 * Content Studio brief generator, line-diff engine, CMS publisher adapter,
 * OVELIO CRM revenue attribution adapter, and Agent Commerce readiness auditor.
 */

export interface ContentDiffLine {
  type: 'unchanged' | 'added' | 'removed';
  text: string;
}

export function computeLineDiff(beforeText: string, afterText: string): ContentDiffLine[] {
  const before = beforeText.split(/\r?\n/);
  const after = afterText.split(/\r?\n/);
  const beforeSet = new Set(before);
  const afterSet = new Set(after);
  const lines: ContentDiffLine[] = [];

  for (const line of before) {
    if (!afterSet.has(line)) {
      lines.push({ type: 'removed', text: line });
    }
  }
  for (const line of after) {
    if (beforeSet.has(line)) {
      lines.push({ type: 'unchanged', text: line });
    } else {
      lines.push({ type: 'added', text: line });
    }
  }
  return lines;
}

export interface EvidenceLedBrief {
  targetQuery: string;
  targetUrl: string;
  intent: string;
  /** @deprecated Legacy display hint retained for V1 clients. Never score or gate on length. */
  recommendedWordRange: [number, number];
  requiredSections: string[];
  requiredEntities: string[];
  requiredSchemaTypes: string[];
  competitorsToBeat: string[];
  evidenceRules: string[];
}

export function generateEvidenceLedBrief(params: {
  targetQuery: string;
  targetUrl: string;
  intent: string;
  brandName: string;
  competitorDomains: readonly string[];
}): EvidenceLedBrief {
  const isCommercial = params.intent === 'commercial' || params.intent === 'transactional';
  return {
    targetQuery: params.targetQuery,
    targetUrl: params.targetUrl,
    intent: params.intent,
    recommendedWordRange: isCommercial ? [800, 1400] : [1100, 1900],
    requiredSections: isCommercial
      ? [
          'Answer the buyer’s question directly and cite the source for any unit range',
          'Transparent pricing & scope comparison table',
          'Deliverables, standards, and accreditation proof',
          'Quotation process, turnaround time, and exclusions',
          'Verified customer/case evidence and FAQs',
        ]
      : [
          'Concise executive definition and direct answer',
          'Step-by-step diagnostic / methodology breakdown',
          'Primary-source standards and dated benchmarks',
          'Common edge cases and decision matrix',
        ],
    requiredEntities: [params.brandName, params.targetQuery],
    requiredSchemaTypes: isCommercial ? ['Service', 'Offer', 'FAQPage'] : ['Article', 'FAQPage'],
    competitorsToBeat: [...params.competitorDomains],
    evidenceRules: [
      'Every numeric range or statistic MUST be grounded in verified first-party or cited primary sources.',
      'Structured JSON-LD MUST strictly mirror visible DOM text.',
      'Do not claim speculative tactics (e.g., llms.txt) as proven ranking factors.',
    ],
  };
}

export interface AgentCommerceAudit {
  url: string;
  score: number;
  checks: Array<{
    code: string;
    label: string;
    passed: boolean;
    evidence: string;
    recommendation: string;
  }>;
}

/**
 * Audits a page's Agent Commerce readiness: accessible product/service offers,
 * machine-readable pricing/availability, quotation endpoints, and emerging WebMCP/UCP hooks.
 */
export function auditAgentCommerceReadiness(url: string, html: string): AgentCommerceAudit {
  const $ = cheerio.load(html);
  const rawJsonLd = $('script[type="application/ld+json"]')
    .map((_, el) => $(el).text())
    .get()
    .join('\n');

  const hasOfferSchema = /"@type"\s*:\s*"(Offer|AggregateOffer|Product|Service)"/i.test(rawJsonLd);
  const hasVisiblePricing = /(£|\$|€)\s?\d[\d,.]*/.test($('body').text());
  const hasQuoteAction =
    $('form[action], a[href*="quote"], a[href*="book"], a[href*="contact"], button').filter((_, el) =>
      /(quote|book|enquir|pricing|request|buy|cart)/i.test($(el).text()),
    ).length > 0;
  const hasWebMcpOrUcp =
    $('link[rel="mcp"], link[rel="ucp"], meta[name="webmcp"], script[type="application/ucp+json"]').length > 0 ||
    /\.well-known\/(ucp|mcp|agent)/i.test(html);
  const hasCanonicalContact =
    /telephone|email|address|areaServed/i.test(rawJsonLd) || $('a[href^="tel:"], a[href^="mailto:"]').length > 0;

  const checks = [
    {
      code: 'STRUCTURED_OFFER_CATALOGUE',
      label: 'Schema.org Product/Service & Offer JSON-LD',
      passed: hasOfferSchema,
      evidence: hasOfferSchema ? 'Detected Product/Service/Offer schema' : 'No Product/Service/Offer JSON-LD found',
      recommendation: 'Publish Schema.org Service/Product + Offer markup with currency, priceRange, and availability.',
    },
    {
      code: 'VISIBLE_UNIT_PRICING',
      label: 'Machine-readable visible pricing or quotation bands',
      passed: hasVisiblePricing,
      evidence: hasVisiblePricing ? 'Currency-formatted pricing found in visible DOM' : 'No visible currency pricing bands found',
      recommendation: 'Display transparent base pricing or clearly bounded estimate ranges in HTML tables.',
    },
    {
      code: 'QUOTATION_WORKFLOW',
      label: 'Accessible quotation / booking entry point',
      passed: hasQuoteAction,
      evidence: hasQuoteAction ? 'Quotation or booking form/link detected' : 'No clear quotation/booking workflow detected',
      recommendation: 'Expose a clean semantic quotation form with explicit inputs and predictable URL.',
    },
    {
      code: 'WEBMCP_UCP_DISCOVERY',
      label: 'Emerging WebMCP / UCP discovery hooks (optional)',
      passed: hasWebMcpOrUcp,
      evidence: hasWebMcpOrUcp
        ? 'WebMCP / UCP link or well-known manifest reference found'
        : 'No WebMCP or UCP discovery hook detected (emerging standard)',
      recommendation: 'Expose /.well-known/ucp.json or <link rel="mcp"> where supported for agentic quotation workflows.',
    },
    {
      code: 'ENTITY_CONTACT_GROUNDING',
      label: 'Verifiable business contact & service-area grounding',
      passed: hasCanonicalContact,
      evidence: hasCanonicalContact ? 'Phone/email or areaServed structured grounding found' : 'Missing contact/areaServed grounding',
      recommendation: 'Add consistent telephone, email, and areaServed fields in visible HTML and JSON-LD.',
    },
  ];

  const passedCount = checks.filter((c) => c.passed).length;
  return {
    url,
    score: Math.round((passedCount / checks.length) * 100),
    checks,
  };
}

/**
 * Documented OVELIO CRM Adapter (integrates with OVELIO via webhook/REST rather than rebuilding CRM).
 */
export interface OvelioWebhookEvent {
  externalRef: string;
  eventType: 'referral' | 'enquiry' | 'qualified_lead' | 'conversion';
  sourceUrl?: string;
  referrer?: string;
  landingUrl: string;
  valuePence: number;
  occurredAt?: string;
}

export function normalizeOvelioEvent(payload: OvelioWebhookEvent): {
  sourceChannel: string;
  crmAdapter: 'ovelio';
  externalRef: string;
  landingUrl: string;
  eventType: OvelioWebhookEvent['eventType'];
  valueCents: number;
  occurredAt: Date;
} {
  const ref = (payload.referrer ?? '').toLowerCase();
  let sourceChannel = 'direct';
  if (/chatgpt\.com|openai\.com/.test(ref)) sourceChannel = 'ai_chatgpt';
  else if (/perplexity\.ai/.test(ref)) sourceChannel = 'ai_perplexity';
  else if (/gemini\.google\.com/.test(ref)) sourceChannel = 'ai_gemini';
  else if (/claude\.ai/.test(ref)) sourceChannel = 'ai_claude';
  else if (/google\./.test(ref)) sourceChannel = 'organic_google';
  else if (/bing\.com/.test(ref)) sourceChannel = 'organic_bing';

  return {
    sourceChannel,
    crmAdapter: 'ovelio',
    externalRef: payload.externalRef,
    landingUrl: payload.landingUrl,
    eventType: payload.eventType,
    valueCents: Math.max(0, Math.round(payload.valuePence)),
    occurredAt: payload.occurredAt ? new Date(payload.occurredAt) : new Date(),
  };
}

export interface PublishResult {
  /** True only once an external system confirmed the change. Never inferred. */
  published: boolean;
  executionStatus: 'awaiting_connector' | 'published_verified' | 'failed';
  cmsTarget: string;
  commitOrPostRef: string | null;
  factualGate: FactualFidelityReport;
  rollbackAvailable: boolean;
  message: string;
}

/**
 * Controlled execution gateway: enforces approval, factual fidelity against *independent* evidence,
 * and SSRF protection. No CMS connector is implemented yet, so it validates and reports
 * `awaiting_connector` instead of claiming a publication that never happened.
 */
export async function executeControlledPublish(params: {
  cmsTarget: 'git_pr' | 'wordpress' | 'webhook';
  webhookUrl?: string;
  brandName: string;
  candidateMarkdown: string;
  sourceEvidenceText: string;
  approvalStatus: string;
}): Promise<PublishResult> {
  if (!params.sourceEvidenceText.trim() || params.sourceEvidenceText.trim() === params.candidateMarkdown.trim()) {
    throw new Error('EVIDENCE_REQUIRED: Candidate content must be validated against independent source evidence');
  }
  if (params.approvalStatus !== 'approved') {
    throw new Error('APPROVAL_REQUIRED: Content cannot be published without an approved gate state');
  }

  const factualGate = evaluateFactualFidelity({
    candidateText: params.candidateMarkdown,
    sourceEvidenceText: params.sourceEvidenceText,
    brandName: params.brandName,
  });

  if (!factualGate.passed) {
    throw new Error(
      `FACTUAL_GATE_BLOCKED: ${factualGate.issues.map((i) => i.code).join(', ')}`,
    );
  }

  if (params.cmsTarget === 'webhook' && params.webhookUrl) {
    assertSafeOutboundUrl(params.webhookUrl);
  }

  return {
    published: false,
    executionStatus: 'awaiting_connector',
    cmsTarget: params.cmsTarget,
    commitOrPostRef: null,
    factualGate,
    rollbackAvailable: false,
    message: `Validated and approved. No ${params.cmsTarget} connector is configured, so nothing was published.`,
  };
}
