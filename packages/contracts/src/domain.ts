import { z } from 'zod';

/**
 * Every metric, observation, or prediction in Ownvero Rank MUST carry an explicit DataOrigin
 * so users and agents never confuse demo seeds or simulated forecasts with live observations.
 */
export const DataOriginSchema = z.enum([
  'live_observed', // collected directly by Ownvero Rank from a live source or API
  'provider_estimate', // third-party provider estimate / SERP proxy metric, distinct from direct first-party measurement
  'imported', // supplied by a user or file; not independently observed by Ownvero Rank
  'derived', // generated deterministically by Ownvero Rank from cited evidence (e.g. seed keywords); carries no metrics
  'simulated', // modelled, never an observation
  'demo_seed', // fictional demonstration fixture
]);
export type DataOrigin = z.infer<typeof DataOriginSchema>;

export const EngineIdSchema = z.enum([
  'chatgpt',
  'gemini',
  'claude',
  'perplexity',
  'grok',
  'copilot',
  'google_ai_overviews',
  'google_ai_mode',
  'google_organic',
  'bing_organic',
]);
export type EngineId = z.infer<typeof EngineIdSchema>;

export const RoleSchema = z.enum(['owner', 'admin', 'editor', 'analyst', 'viewer', 'client']);
export type Role = z.infer<typeof RoleSchema>;

export const ProjectSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1),
  slug: z.string().min(1),
  name: z.string().min(1),
  primaryDomain: z.string().min(1),
  additionalDomains: z.array(z.string()).default([]),
  brandAliases: z.array(z.string()).default([]),
  market: z.string().default('UK'),
  language: z.string().default('en-GB'),
  currency: z.enum(['GBP', 'USD', 'EUR']).default('GBP'),
  monthlyBudgetCents: z.number().int().nonnegative().default(50000),
  monthlySpendCents: z.number().int().nonnegative().default(0),
  benchmarkOptIn: z.boolean().default(false),
  dataOrigin: DataOriginSchema.default('live_observed'),
  createdAt: z.string(),
});
export type Project = z.infer<typeof ProjectSchema>;

export const TenantContextSchema = z.object({
  tenantId: z.string().min(1),
  userId: z.string().min(1),
  role: RoleSchema,
  licenseTier: z.enum(['perpetual_core', 'perpetual_agency', 'hosted_pro']).default('perpetual_agency'),
  allowedProjectIds: z.array(z.string()).nullable().optional(),
  projectRoles: z.record(z.string(), RoleSchema).optional(),
});
export type TenantContext = z.infer<typeof TenantContextSchema>;

export const TechnicalDefectSeveritySchema = z.enum(['critical', 'high', 'medium', 'low', 'info']);
export type TechnicalDefectSeverity = z.infer<typeof TechnicalDefectSeveritySchema>;

export const TechnicalDefectSchema = z.object({
  code: z.string(),
  category: z.enum([
    'indexability',
    'metadata',
    'headings',
    'links',
    'canonical',
    'structured_data',
    'accessibility',
    'performance',
    'content_readiness',
    'agent_commerce',
  ]),
  severity: TechnicalDefectSeveritySchema,
  url: z.string(),
  message: z.string(),
  evidence: z.string(),
  recommendation: z.string(),
});
export type TechnicalDefect = z.infer<typeof TechnicalDefectSchema>;

export const PageAuditResultSchema = z.object({
  url: z.string(),
  finalUrl: z.string(),
  statusCode: z.number().int(),
  contentHash: z.string(),
  fetchedAt: z.string(),
  responseTimeMs: z.number().nonnegative(),
  dataOrigin: DataOriginSchema,
  title: z.string().nullable(),
  metaDescription: z.string().nullable(),
  canonicalUrl: z.string().nullable(),
  metaRobots: z.string().nullable(),
  h1s: z.array(z.string()),
  wordCount: z.number().int().nonnegative(),
  internalLinksCount: z.number().int().nonnegative(),
  externalLinksCount: z.number().int().nonnegative(),
  imagesWithoutAlt: z.number().int().nonnegative(),
  structuredDataTypes: z.array(z.string()),
  defects: z.array(TechnicalDefectSchema),
  readinessScore: z.number().min(0).max(100),
});
export type PageAuditResult = z.infer<typeof PageAuditResultSchema>;

export const CitationRecordSchema = z.object({
  url: z.string(),
  normalizedDomain: z.string(),
  anchorText: z.string().optional(),
  position: z.number().int().nonnegative(),
  belongsToBrand: z.boolean(),
  belongsToCompetitor: z.string().nullable(),
  domainCategory: z.enum([
    'brand_owned',
    'competitor',
    'editorial_media',
    'ugc_forum',
    'documentation',
    'directory_review',
    'government_edu',
    'other',
  ]),
});
export type CitationRecord = z.infer<typeof CitationRecordSchema>;

export const BrandDetectionResultSchema = z.object({
  mentioned: z.boolean(),
  recommended: z.boolean(),
  matchedAliases: z.array(z.string()),
  sentiment: z.enum(['positive', 'neutral', 'negative', 'mixed']),
  sentimentScore: z.number().min(-1).max(1),
  positionRank: z.number().int().positive().nullable(),
  confidence: z.number().min(0).max(1),
  evidenceSpans: z.array(z.string()),
});
export type BrandDetectionResult = z.infer<typeof BrandDetectionResultSchema>;

export const VisibilityObservationSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  query: z.string(),
  engine: EngineIdSchema,
  collectionMethod: z.enum(['api_grounded', 'consumer_provider', 'serp_snapshot', 'manual_import', 'simulation']),
  providerVersion: z.string(),
  market: z.string(),
  language: z.string(),
  dataOrigin: DataOriginSchema,
  observedAt: z.string(),
  rawResponseText: z.string(),
  brandDetection: BrandDetectionResultSchema,
  citations: z.array(CitationRecordSchema),
  costCents: z.number().nonnegative(),
  tokensIn: z.number().int().nonnegative(),
  tokensOut: z.number().int().nonnegative(),
});
export type VisibilityObservation = z.infer<typeof VisibilityObservationSchema>;

export const DiagnosisStageSchema = z.enum([
  'discovery_blocked',
  'crawl_index_defect',
  'retrieval_gap',
  'relevance_structure_gap',
  'authority_corroboration_gap',
  'competitor_displacement',
  'healthy',
]);
export type DiagnosisStage = z.infer<typeof DiagnosisStageSchema>;

export const CitationFailureDiagnosisSchema = z.object({
  query: z.string(),
  engine: EngineIdSchema,
  primaryStage: DiagnosisStageSchema,
  secondaryStages: z.array(DiagnosisStageSchema),
  confidence: z.number().min(0).max(1),
  observableEvidence: z.array(z.string()),
  displacingDomains: z.array(z.string()),
  recommendedStrategyKeys: z.array(z.string()),
  caveat: z.string(),
});
export type CitationFailureDiagnosis = z.infer<typeof CitationFailureDiagnosisSchema>;

export const OpportunitySchema = z.object({
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
  summary: z.string(),
  category: z.enum(['technical_seo', 'ai_visibility', 'content_refresh', 'citation_pr', 'agent_commerce', 'experiment']),
  priorityScore: z.number().min(0).max(100),
  estimatedMonthlyValueCents: z.number().nonnegative(),
  evidenceStrength: z.number().min(0).max(1),
  confidence: z.number().min(0).max(1),
  estimatedCostCents: z.number().nonnegative(),
  effortLevel: z.enum(['low', 'medium', 'high']),
  riskLevel: z.enum(['low', 'medium', 'high']),
  targetUrl: z.string().nullable(),
  targetQuery: z.string().nullable(),
  linkedDiagnosisStage: DiagnosisStageSchema.nullable(),
  status: z.enum(['open', 'in_progress', 'awaiting_approval', 'executed', 'verified', 'dismissed']),
  dataOrigin: DataOriginSchema,
});
export type Opportunity = z.infer<typeof OpportunitySchema>;

export const OptimisationStageSchema = z.enum([
  'observe',
  'diagnose',
  'select',
  'generate',
  'simulate',
  'validate',
  'approve',
  'execute',
  'measure',
  'learn',
]);
export type OptimisationStage = z.infer<typeof OptimisationStageSchema>;

export const ApprovalStatusSchema = z.enum([
  'draft',
  'pending_approval',
  'approved',
  'rejected',
  'executed',
  'rolled_back',
]);
export type ApprovalStatus = z.infer<typeof ApprovalStatusSchema>;
