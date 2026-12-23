import {
  pgTable,
  date,
  primaryKey,
  text,
  integer,
  boolean,
  doublePrecision,
  timestamp,
  jsonb,
  uniqueIndex,
  unique,
  index,
} from 'drizzle-orm/pg-core';

export const tenants = pgTable('tenants', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  licenseKey: text('license_key').notNull(),
  licenseTier: text('license_tier').notNull().default('perpetual_agency'),
  whiteLabelBrand: jsonb('white_label_brand').$type<{
    brandName?: string;
    accentHex?: string;
    reportFooter?: string;
  }>(),
  emergencySuspendedAt: timestamp('emergency_suspended_at', { withTimezone: true }),
  emergencySuspendReason: text('emergency_suspend_reason'),
  emergencySuspendedBy: text('emergency_suspended_by'),
  requireDualApproval: boolean('require_dual_approval').default(false).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

/** A person. Identity only: tenant access and role live in `memberships`. */
export const users = pgTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  disabledAt: timestamp('disabled_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

/** Server-side source of truth for tenant access and role (RBAC). */
export const memberships = pgTable('memberships', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: text('role').notNull(), // owner | admin | editor | analyst | viewer | client
  projectScoped: boolean('project_scoped').default(false).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  uniqueIndex('memberships_tenant_user_uidx').on(t.tenantId, t.userId),
]);

/** Browser sessions. Only the SHA-256 of the opaque token is stored. */
export const sessions = pgTable('sessions', {
  tokenHash: text('token_hash').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
  userAgent: text('user_agent'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

/** Tenant-bound programmatic tokens (MCP, CI, workers). Role is capped by the creator's membership. */
export const apiTokens = pgTable('api_tokens', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  role: text('role').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const projects = pgTable('projects', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  primaryDomain: text('primary_domain').notNull(),
  additionalDomains: jsonb('additional_domains').$type<string[]>().default([]).notNull(),
  brandAliases: jsonb('brand_aliases').$type<string[]>().default([]).notNull(),
  competitors: jsonb('competitors').$type<Array<{ name: string; domain: string }>>().default([]).notNull(),
  market: text('market').notNull().default('UK'),
  language: text('language').notNull().default('en-GB'),
  currency: text('currency').notNull().default('GBP'),
  monthlyBudgetCents: integer('monthly_budget_cents').notNull().default(50000),
  monthlySpendCents: doublePrecision('monthly_spend_cents').notNull().default(0),
  monthlyReservedCents: doublePrecision('monthly_reserved_cents').notNull().default(0),
  benchmarkOptIn: boolean('benchmark_opt_in').notNull().default(false),
  objective: text('objective'),
  operatingMode: text('operating_mode').notNull().default('essentials'),
  businessProfile: jsonb('business_profile').$type<Record<string, unknown>>(),
  dataOrigin: text('data_origin').notNull().default('live_observed'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  uniqueIndex('projects_tenant_slug_uidx').on(t.tenantId, t.slug),
]);

export const encryptedSecrets = pgTable('encrypted_secrets', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
  provider: text('provider').notNull(),
  keyName: text('key_name').notNull(),
  destination: text('destination'),
  ciphertext: text('ciphertext').notNull(),
  iv: text('iv').notNull(),
  authTag: text('auth_tag').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  metadata: jsonb('metadata').$type<Record<string, unknown>>(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  unique('secrets_scope_key').on(t.tenantId, t.provider, t.keyName, t.projectId).nullsNotDistinct(),
]);

export const pageAudits = pgTable('page_audits', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  url: text('url').notNull(),
  finalUrl: text('final_url').notNull(),
  statusCode: integer('status_code').notNull(),
  contentHash: text('content_hash').notNull(),
  responseTimeMs: integer('response_time_ms').notNull(),
  title: text('title'),
  metaDescription: text('meta_description'),
  canonicalUrl: text('canonical_url'),
  metaRobots: text('meta_robots'),
  wordCount: integer('word_count').notNull().default(0),
  readinessScore: doublePrecision('readiness_score').notNull().default(0),
  structuredDataTypes: jsonb('structured_data_types').$type<string[]>().default([]).notNull(),
  defects: jsonb('defects').$type<Array<Record<string, unknown>>>().default([]).notNull(),
  crawlRunId: text('crawl_run_id'),
  internalLinksJson: jsonb('internal_links_json').$type<string[]>().default([]).notNull(),
  lighthouseJson: jsonb('lighthouse_json').$type<Record<string, unknown>>(),
  h1Count: integer('h1_count').notNull().default(0),
  imagesWithoutAlt: integer('images_without_alt').notNull().default(0),
  crawlDepth: integer('crawl_depth'),
  contentSimhash: text('content_simhash'),
  hreflangLinks: jsonb('hreflang_links').$type<Array<{ hreflang: string; href: string }>>().default([]).notNull(),
  customExtractions: jsonb('custom_extractions').$type<Array<{ name: string; kind: string; values: string[]; error?: string }>>().default([]).notNull(),
  renderedDiff: jsonb('rendered_diff').$type<Record<string, unknown>>(),
  dataOrigin: text('data_origin').notNull().default('live_observed'),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index('page_audits_tenant_project_idx').on(t.tenantId, t.projectId),
]);

export const visibilityObservations = pgTable('visibility_observations', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  query: text('query').notNull(),
  engine: text('engine').notNull(),
  collectionMethod: text('collection_method').notNull(),
  providerVersion: text('provider_version').notNull(),
  market: text('market').notNull(),
  language: text('language').notNull(),
  dataOrigin: text('data_origin').notNull(),
  rawResponseText: text('raw_response_text').notNull(),
  mentioned: boolean('mentioned').notNull().default(false),
  recommended: boolean('recommended').notNull().default(false),
  cited: boolean('cited').notNull().default(false),
  sentiment: text('sentiment').notNull().default('neutral'),
  sentimentScore: doublePrecision('sentiment_score').notNull().default(0),
  positionRank: integer('position_rank'),
  brandDetection: jsonb('brand_detection').$type<Record<string, unknown>>().notNull(),
  citations: jsonb('citations').$type<Array<Record<string, unknown>>>().default([]).notNull(),
  queryFanouts: jsonb('query_fanouts').$type<{ state: 'not_exposed' | 'empty' | 'populated'; queries: string[] }>(),
  shoppingResults: jsonb('shopping_results').$type<{ state: 'not_exposed' | 'empty' | 'populated'; surface?: string; items: Array<Record<string, unknown>> }>(),
  factConflicts: jsonb('fact_conflicts').$type<Array<Record<string, unknown>>>().default([]).notNull(),
  costCents: doublePrecision('cost_cents').notNull().default(0),
  tokensIn: integer('tokens_in').notNull().default(0),
  tokensOut: integer('tokens_out').notNull().default(0),
  observedAt: timestamp('observed_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index('vis_obs_tenant_project_idx').on(t.tenantId, t.projectId),
]);

export const keywords = pgTable('keywords', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  term: text('term').notNull(),
  cluster: text('cluster').notNull(),
  intent: text('intent').notNull(), // informational | commercial | transactional | navigational
  market: text('market').notNull().default('UK'),
  monthlyVolume: integer('monthly_volume'),
  difficulty: integer('difficulty'),
  currentRank: integer('current_rank'),
  previousRank: integer('previous_rank'),
  cpcPence: integer('cpc_pence'),
  source: text('source'),
  targetUrl: text('target_url'),
  aiOverviewPresent: boolean('ai_overview_present').notNull().default(false),
  dataOrigin: text('data_origin').notNull().default('live_observed'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const opportunities = pgTable('opportunities', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  summary: text('summary').notNull(),
  category: text('category').notNull(),
  priorityScore: doublePrecision('priority_score').notNull(),
  estimatedMonthlyValueCents: integer('estimated_monthly_value_cents').notNull().default(0),
  evidenceStrength: doublePrecision('evidence_strength').notNull().default(0.5),
  confidence: doublePrecision('confidence').notNull().default(0.5),
  estimatedCostCents: doublePrecision('estimated_cost_cents').notNull().default(0),
  effortLevel: text('effort_level').notNull().default('medium'),
  riskLevel: text('risk_level').notNull().default('low'),
  targetUrl: text('target_url'),
  targetQuery: text('target_query'),
  linkedDiagnosisStage: text('linked_diagnosis_stage'),
  affectedPages: jsonb('affected_pages').$type<string[]>().default([]).notNull(),
  proposedSolution: text('proposed_solution'),
  successCriteria: text('success_criteria'),
  evidenceRefs: jsonb('evidence_refs').$type<Array<{ type: string; ref: string; detail: string }>>().default([]).notNull(),
  status: text('status').notNull().default('open'),
  dataOrigin: text('data_origin').notNull().default('live_observed'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const contentDocuments = pgTable('content_documents', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  targetUrl: text('target_url').notNull(),
  targetQuery: text('target_query').notNull(),
  version: integer('version').notNull().default(1),
  status: text('status').notNull().default('draft'),
  bodyMarkdown: text('body_markdown').notNull(),
  previousBodyMarkdown: text('previous_body_markdown'),
  briefJson: jsonb('brief_json').$type<Record<string, unknown>>(),
  factualGateReport: jsonb('factual_gate_report').$type<Record<string, unknown>>(),
  cmsTarget: text('cms_target').default('git_pr'),
  autoDispatchApproved: boolean('auto_dispatch_approved').default(false).notNull(),
  scheduledApprovalId: text('scheduled_approval_id'),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const experiments = pgTable('experiments', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  hypothesis: text('hypothesis').notNull(),
  strategyKey: text('strategy_key').notNull(),
  targetEngine: text('target_engine').notNull(),
  targetUrl: text('target_url').notNull(),
  status: text('status').notNull().default('simulated'),
  controlQueries: jsonb('control_queries').$type<string[]>().default([]).notNull(),
  treatmentQueries: jsonb('treatment_queries').$type<string[]>().default([]).notNull(),
  holdoutQueries: jsonb('holdout_queries').$type<string[]>().default([]).notNull(),
  baselineMetric: doublePrecision('baseline_metric').notNull().default(0),
  simulatedMetric: doublePrecision('simulated_metric').notNull().default(0),
  observedLiveMetric: doublePrecision('observed_live_metric'),
  confidenceInterval: jsonb('confidence_interval').$type<{ low: number; high: number }>(),
  rollbackSnapshot: jsonb('rollback_snapshot').$type<Record<string, unknown>>(),
  dataOrigin: text('data_origin').notNull().default('simulated'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const strategyMemory = pgTable('strategy_memory', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  strategyKey: text('strategy_key').notNull(),
  version: integer('version').notNull().default(1),
  name: text('name').notNull(),
  description: text('description').notNull(),
  applicableEngines: jsonb('applicable_engines').$type<string[]>().default([]).notNull(),
  applicableIntents: jsonb('applicable_intents').$type<string[]>().default([]).notNull(),
  successes: integer('successes').notNull().default(0),
  failures: integer('failures').notNull().default(0),
  avgLift: doublePrecision('avg_lift').notNull().default(0),
  avgCostCents: doublePrecision('avg_cost_cents').notNull().default(0),
  confidence: doublePrecision('confidence').notNull().default(0.5),
  limitations: text('limitations').notNull().default(''),
  status: text('status').notNull().default('active'), // active | superseded | rolled_back
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const approvals = pgTable('approvals', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  entityType: text('entity_type').notNull(), // content_publish | schema_patch | experiment_launch | strategy_update
  entityId: text('entity_id').notNull(),
  title: text('title').notNull(),
  summary: text('summary').notNull(),
  beforeSnapshot: jsonb('before_snapshot').$type<Record<string, unknown>>(),
  afterSnapshot: jsonb('after_snapshot').$type<Record<string, unknown>>(),
  contentVersion: integer('content_version'),
  connectorId: text('connector_id'),
  externalVerification: jsonb('external_verification').$type<Record<string, unknown>>(),
  status: text('status').notNull().default('pending_approval'),
  requestedBy: text('requested_by').notNull(),
  decidedBy: text('decided_by'),
  decisionNotes: text('decision_notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
});

export const jobs = pgTable('jobs', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  type: text('type').notNull(),
  idempotencyKey: text('idempotency_key').notNull(),
  status: text('status').notNull().default('queued'), // queued | running | completed | failed | cancelled
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  result: jsonb('result').$type<Record<string, unknown>>(),
  errorMessage: text('error_message'),
  attempts: integer('attempts').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(3),
  estimatedCostCents: doublePrecision('estimated_cost_cents').notNull().default(0),
  actualCostCents: doublePrecision('actual_cost_cents').notNull().default(0),
  reservedCents: doublePrecision('reserved_cents').notNull().default(0),
  scheduleId: text('schedule_id'),
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  leaseOwner: text('lease_owner'),
  leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
  runAfter: timestamp('run_after', { withTimezone: true }).defaultNow().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  uniqueIndex('jobs_tenant_idempotency_uidx').on(t.tenantId, t.idempotencyKey),
  index('jobs_status_run_after_idx').on(t.status, t.runAfter),
]);

export const revenueEvents = pgTable('revenue_events', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  sourceChannel: text('source_channel').notNull(), // organic_google | ai_chatgpt | ai_perplexity | ai_gemini | direct
  crmAdapter: text('crm_adapter').notNull().default('ownvero_crm'),
  externalRef: text('external_ref'),
  landingUrl: text('landing_url').notNull(),
  eventType: text('event_type').notNull(), // referral | enquiry | qualified_lead | conversion
  valueCents: integer('value_cents').notNull().default(0),
  dataOrigin: text('data_origin').notNull().default('live_observed'),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).defaultNow().notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  actorId: text('actor_id').notNull(),
  action: text('action').notNull(),
  resourceType: text('resource_type').notNull(),
  resourceId: text('resource_id').notNull(),
  metadata: jsonb('metadata').$type<Record<string, unknown>>(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const schedules = pgTable('schedules', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  type: text('type').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  intervalMinutes: integer('interval_minutes').notNull(),
  estimatedCostCents: doublePrecision('estimated_cost_cents').notNull().default(0),
  nextRunAt: timestamp('next_run_at', { withTimezone: true }).notNull(),
  lastEnqueuedAt: timestamp('last_enqueued_at', { withTimezone: true }),
  enabled: boolean('enabled').notNull().default(true),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const prompts = pgTable('prompts', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  text: text('text').notNull(),
  source: text('source').notNull(),
  dataOrigin: text('data_origin').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const crawlRuns = pgTable('crawl_runs', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  seedUrl: text('seed_url').notNull(),
  status: text('status').notNull().default('running'),
  maxPages: integer('max_pages').notNull().default(25),
  pagesDiscovered: integer('pages_discovered').notNull().default(0),
  pagesCrawled: integer('pages_crawled').notNull().default(0),
  pagesUnchanged: integer('pages_unchanged').notNull().default(0),
  totalDefects: integer('total_defects').notNull().default(0),
  orphanUrls: jsonb('orphan_urls').$type<string[]>().default([]).notNull(),
  robotsSummary: jsonb('robots_summary').$type<Record<string, unknown>>(),
  groupedIssues: jsonb('grouped_issues').$type<Array<Record<string, unknown>>>().default([]).notNull(),
  avgReadinessScore: doublePrecision('avg_readiness_score').notNull().default(0),
  dataOrigin: text('data_origin').notNull().default('live_observed'),
  startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
});

export const rankSnapshots = pgTable('rank_snapshots', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  keywordId: text('keyword_id').references(() => keywords.id, { onDelete: 'cascade' }),
  term: text('term').notNull(),
  engine: text('engine').notNull().default('google_organic'),
  market: text('market').notNull().default('UK'),
  device: text('device').notNull().default('desktop'),
  language: text('language').notNull().default('en'),
  location: text('location'),
  rank: integer('rank'),
  rankedUrl: text('ranked_url'),
  observedUrl: text('observed_url'),
  aiOverviewPresent: boolean('ai_overview_present').notNull().default(false),
  serpFeatures: jsonb('serp_features').$type<string[]>().default([]).notNull(),
  topResults: jsonb('top_results').$type<Array<Record<string, unknown>>>().default([]).notNull(),
  dataOrigin: text('data_origin').notNull().default('live_observed'),
  observedAt: timestamp('observed_at', { withTimezone: true }).defaultNow().notNull(),
});

export const backlinks = pgTable('backlinks', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  sourceDomain: text('source_domain').notNull(),
  sourceUrl: text('source_url').notNull(),
  targetUrl: text('target_url').notNull(),
  anchorText: text('anchor_text'),
  domainRank: integer('domain_rank'),
  isDofollow: boolean('is_dofollow').notNull().default(true),
  isLost: boolean('is_lost').notNull().default(false),
  dataOrigin: text('data_origin').notNull().default('live_observed'),
  firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).defaultNow().notNull(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
});

export const crawlerLogEvents = pgTable('crawler_log_events', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  botName: text('bot_name'),
  vendor: text('vendor').notNull(),
  botClass: text('bot_class').notNull(),
  aiReferrer: text('ai_referrer'),
  path: text('path').notNull(),
  statusCode: integer('status_code').notNull(),
  hits: integer('hits').notNull().default(1),
  dataOrigin: text('data_origin').notNull().default('live_observed'),
  ingestedAt: timestamp('ingested_at', { withTimezone: true }).defaultNow().notNull(),
});

export const publishConnectors = pgTable('publish_connectors', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(), // wordpress | github_pr | webhook | ghost | webflow | shopify
  name: text('name').notNull(),
  config: jsonb('config').$type<Record<string, unknown>>().default({}).notNull(),
  enabled: boolean('enabled').notNull().default(true),
  lastVerifiedAt: timestamp('last_verified_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const automationTasks = pgTable('automation_tasks', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  agentId: text('agent_id').notNull(),
  title: text('title').notNull(),
  prompt: text('prompt').notNull(),
  status: text('status').notNull().default('queued'),
  allowedTools: jsonb('allowed_tools').$type<string[]>().default([]).notNull(),
  steps: jsonb('steps').$type<Array<Record<string, unknown>>>().default([]).notNull(),
  summary: text('summary'),
  evidence: jsonb('evidence').$type<Array<Record<string, unknown>>>().default([]).notNull(),
  approvalId: text('approval_id'),
  costCents: doublePrecision('cost_cents').notNull().default(0),
  requestedBy: text('requested_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
});

export const savedViews = pgTable('saved_views', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  section: text('section').notNull(),
  name: text('name').notNull(),
  filters: jsonb('filters').$type<Record<string, unknown>>().default({}).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const generatedReports = pgTable('generated_reports', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
  reportType: text('report_type').notNull(),
  format: text('format').notNull(), // html | csv | json | pdf | xlsx
  title: text('title').notNull(),
  targetUrl: text('target_url'),
  payloadText: text('payload_text').notNull(),
  templateId: text('template_id'),
  deliveryStatus: text('delivery_status').notNull().default('archived'),
  deliveryReceipt: jsonb('delivery_receipt').$type<Record<string, unknown>>(),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// One imported Google Search Console web row per day, query and landing page.
// Use a digest for the text pair so long URLs cannot exceed the index tuple limit.
export const searchPerformance = pgTable('search_performance', {
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  source: text('source').notNull(),
  day: date('day').notNull(),
  pairKey: text('pair_key').notNull(),
  query: text('query').notNull(),
  page: text('page').notNull(),
  clicks: integer('clicks').notNull(),
  impressions: integer('impressions').notNull(),
  position: doublePrecision('position').notNull(),
  importedAt: timestamp('imported_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [primaryKey({ columns: [t.tenantId, t.projectId, t.source, t.day, t.pairKey] })]);

/** Immutable source inventories. A cohort describes the provider filters and scope. */
export const researchSnapshots = pgTable('research_snapshots', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  source: text('source').notNull(),
  cohort: text('cohort').notNull(),
  day: date('day').notNull(),
  coverage: text('coverage').notNull(),
  records: jsonb('records').$type<Record<string,string>[]>().notNull(),
  digest: text('digest').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, t => [uniqueIndex('research_series_day').on(t.tenantId,t.projectId,t.kind,t.source,t.cohort,t.day)]);

/** Project-scoped staff & named client access grants within a tenant. */
export const projectMemberships = pgTable('project_memberships', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: text('role').notNull(), // owner | admin | editor | analyst | viewer | client
  grantedBy: text('granted_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  uniqueIndex('project_memberships_tenant_project_user_uidx').on(t.tenantId, t.projectId, t.userId),
]);

/** Durable first-party daily series for GA4 landing pages and GBP daily performance. */
export const firstPartyDailyMetrics = pgTable('first_party_daily_metrics', {
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  provider: text('provider').notNull(), // ga4 | gbp | gsc | bing
  day: date('day').notNull(),
  dimensionKey: text('dimension_key').notNull(),
  dimensionLabel: text('dimension_label').notNull(),
  metrics: jsonb('metrics').$type<Record<string, number | null>>().notNull(),
  dataOrigin: text('data_origin').notNull().default('live_observed'),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [primaryKey({ columns: [t.tenantId, t.projectId, t.provider, t.day, t.dimensionKey] })]);

/** Revision-bound editorial comments. */
export const contentComments = pgTable('content_comments', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  documentId: text('document_id').notNull().references(() => contentDocuments.id, { onDelete: 'cascade' }),
  documentVersion: integer('document_version').notNull(),
  authorId: text('author_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  body: text('body').notNull(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  resolvedBy: text('resolved_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

/** Authority & PR outreach / backlink reclamation prospects (human-reviewed). */
export const linkProspects = pgTable('link_prospects', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(), // broken_backlink | link_intersect | unlinked_mention | lost_link
  targetUrl: text('target_url').notNull(),
  referringDomain: text('referring_domain').notNull(),
  referringUrl: text('referring_url'),
  anchorText: text('anchor_text'),
  contactHint: text('contact_hint'),
  draftPitch: text('draft_pitch'),
  status: text('status').notNull().default('identified'),
  approvedBy: text('approved_by').references(() => users.id, { onDelete: 'set null' }),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  notes: text('notes'),
  evidence: jsonb('evidence').$type<Record<string, unknown>>().default({}).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/** Local SEO approval-gated review inbox. */
export const localReviews = pgTable('local_reviews', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  locationId: text('location_id').notNull(),
  locationName: text('location_name').notNull(),
  provider: text('provider').notNull().default('gbp'),
  externalReviewId: text('external_review_id').notNull(),
  reviewerName: text('reviewer_name').notNull(),
  rating: integer('rating').notNull(),
  reviewText: text('review_text').notNull(),
  reviewHash: text('review_hash').notNull(),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
  draftReply: text('draft_reply'),
  replyStatus: text('reply_status').notNull().default('unanswered'),
  approvedBy: text('approved_by').references(() => users.id, { onDelete: 'set null' }),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  approvedReviewHash: text('approved_review_hash'),
  postedAt: timestamp('posted_at', { withTimezone: true }),
  receipt: jsonb('receipt').$type<Record<string, unknown>>(),
  dataOrigin: text('data_origin').notNull().default('imported'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/** Local SEO NAP citation consistency listings. */
export const napListings = pgTable('nap_listings', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  directory: text('directory').notNull(),
  listingUrl: text('listing_url'),
  observedName: text('observed_name'),
  observedAddress: text('observed_address'),
  observedPhone: text('observed_phone'),
  observedWebsite: text('observed_website'),
  observedHours: text('observed_hours'),
  status: text('status').notNull().default('consistent'),
  mismatches: jsonb('mismatches').$type<Array<{ field: string; expected: string; observed: string | null }>>().default([]).notNull(),
  checkedAt: timestamp('checked_at', { withTimezone: true }).defaultNow().notNull(),
  dataOrigin: text('data_origin').notNull().default('imported'),
});

/** Configurable agency report templates & cross-domain KPI builders. */
export const reportTemplates = pgTable('report_templates', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description'),
  sections: jsonb('sections').$type<string[]>().default([]).notNull(),
  kpiMetrics: jsonb('kpi_metrics').$type<string[]>().default([]).notNull(),
  customNote: text('custom_note'),
  scheduleCron: text('schedule_cron'),
  deliveryWebhookUrl: text('delivery_webhook_url'),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/** Executive KPI Builder dashboards & timeline annotations. */
export const kpiDashboards = pgTable('kpi_dashboards', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description'),
  widgets: jsonb('widgets').$type<Array<Record<string, unknown>>>().default([]).notNull(),
  annotations: jsonb('annotations').$type<Array<Record<string, unknown>>>().default([]).notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/** Persisted Strategy Knowledge Graph nodes. */
export const knowledgeGraphNodes = pgTable('knowledge_graph_nodes', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  nodeType: text('node_type').notNull(),
  nodeKey: text('node_key').notNull(),
  label: text('label').notNull(),
  authorityScore: doublePrecision('authority_score').notNull().default(0),
  metrics: jsonb('metrics').$type<Record<string, unknown>>().default({}).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/** Persisted Strategy Knowledge Graph directed edges. */
export const knowledgeGraphEdges = pgTable('knowledge_graph_edges', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  sourceNodeId: text('source_node_id').notNull().references(() => knowledgeGraphNodes.id, { onDelete: 'cascade' }),
  targetNodeId: text('target_node_id').notNull().references(() => knowledgeGraphNodes.id, { onDelete: 'cascade' }),
  edgeType: text('edge_type').notNull(),
  weight: doublePrecision('weight').notNull().default(1),
  evidence: jsonb('evidence').$type<Record<string, unknown>>().default({}).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/** Agency client retainer & hourly cost profile per project. */
export const agencyBillingProfiles = pgTable('agency_billing_profiles', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  monthlyRetainerCents: integer('monthly_retainer_cents').notNull().default(0),
  hourlyCostCents: integer('hourly_cost_cents').notNull().default(0),
  currency: text('currency').notNull().default('GBP'),
  targetMarginPct: doublePrecision('target_margin_pct').notNull().default(50),
  notes: text('notes'),
  updatedBy: text('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/** Agency billable/delivery time and direct cost ledger. */
export const agencyWorkLogs = pgTable('agency_work_logs', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  minutes: integer('minutes').notNull(),
  category: text('category').notNull().default('seo_execution'),
  note: text('note'),
  directCostCents: integer('direct_cost_cents').notNull().default(0),
  loggedDay: date('logged_day').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

/** Synced Shopify & WooCommerce product catalogue records. */
export const ecommerceProducts = pgTable('ecommerce_products', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  platform: text('platform').notNull(),
  externalProductId: text('external_product_id').notNull(),
  sku: text('sku').notNull(),
  variant: text('variant').notNull().default('default'),
  title: text('title').notNull(),
  productUrl: text('product_url').notNull(),
  priceAmount: doublePrecision('price_amount').notNull(),
  currency: text('currency').notNull(),
  availability: text('availability').notNull(),
  inventoryQuantity: integer('inventory_quantity'),
  dataOrigin: text('data_origin').notNull().default('live_observed'),
  syncedAt: timestamp('synced_at', { withTimezone: true }).defaultNow().notNull(),
});

/** OAuth 2.0 PKCE / CSRF state records. */
export const oauthStates = pgTable('oauth_states', {
  state: text('state').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  provider: text('provider').notNull(),
  codeVerifier: text('code_verifier').notNull(),
  redirectUri: text('redirect_uri').notNull(),
  scopes: jsonb('scopes').$type<string[]>().default([]).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

/** Signed bidirectional integration delivery receipts (Ownvero CRM, Ownvero Leads, Ownvero Automate). */
export const externalIntegrationReceipts = pgTable('external_integration_receipts', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  provider: text('provider').notNull(),
  direction: text('direction').notNull(),
  deliveryKey: text('delivery_key').notNull(),
  endpoint: text('endpoint').notNull(),
  status: text('status').notNull(),
  httpStatus: integer('http_status'),
  payload: jsonb('payload').$type<Record<string, unknown>>().default({}).notNull(),
  response: jsonb('response').$type<Record<string, unknown>>(),
  createdBy: text('created_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

