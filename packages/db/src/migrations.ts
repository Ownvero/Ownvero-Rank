import crypto from 'node:crypto';
import { crawlMigration } from './crawl-migration.js';
import { accessMigration } from './access-migration.js';
import { credentialsMigration } from './credentials-migration.js';
import { researchMigration } from './research-migration.js';
import { v21CapabilitiesMigration, v21FinalWorkflowsMigration, v21ScaleAndGovernanceMigration } from './v21-migration.js';

/**
 * Versioned, forward-only, non-destructive migrations.
 *
 * - Applied ids and checksums are recorded in `schema_migrations`; editing an applied
 *   migration is detected and refused.
 * - Each migration runs in its own transaction under a Postgres advisory lock, so concurrent
 *   deploys or cold starts cannot apply the same migration twice.
 * - Run with the UNPOOLED connection (Neon: DATABASE_URL_UNPOOLED): advisory locks and
 *   multi-statement DDL are not safe through a transaction-mode pooler.
 *
 * Never edit or reorder an entry once merged. Add a new one.
 */
export interface Migration {
  id: string;
  sql: string;
}

const BASELINE_SQL = `
CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  license_key TEXT NOT NULL,
  license_tier TEXT NOT NULL DEFAULT 'perpetual_agency',
  white_label_brand JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  disabled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- v1.1 migration: identity no longer carries tenant/role (moved to memberships).
ALTER TABLE users DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE users DROP COLUMN IF EXISTS role;
ALTER TABLE users DROP COLUMN IF EXISTS api_token_hash;
ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS memberships (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','admin','editor','analyst','viewer')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id, user_id)
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);

CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('owner','admin','editor','analyst','viewer')),
  expires_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  primary_domain TEXT NOT NULL,
  additional_domains JSONB NOT NULL DEFAULT '[]'::jsonb,
  brand_aliases JSONB NOT NULL DEFAULT '[]'::jsonb,
  competitors JSONB NOT NULL DEFAULT '[]'::jsonb,
  market TEXT NOT NULL DEFAULT 'UK',
  language TEXT NOT NULL DEFAULT 'en-GB',
  currency TEXT NOT NULL DEFAULT 'GBP',
  monthly_budget_cents INTEGER NOT NULL DEFAULT 50000,
  monthly_spend_cents DOUBLE PRECISION NOT NULL DEFAULT 0,
  benchmark_opt_in BOOLEAN NOT NULL DEFAULT FALSE,
  data_origin TEXT NOT NULL DEFAULT 'live_observed',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id, slug)
);

CREATE TABLE IF NOT EXISTS encrypted_secrets (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  key_name TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  iv TEXT NOT NULL,
  auth_tag TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id, provider, key_name)
);

CREATE TABLE IF NOT EXISTS page_audits (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  final_url TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  content_hash TEXT NOT NULL,
  response_time_ms INTEGER NOT NULL,
  title TEXT,
  meta_description TEXT,
  canonical_url TEXT,
  meta_robots TEXT,
  word_count INTEGER NOT NULL DEFAULT 0,
  readiness_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  structured_data_types JSONB NOT NULL DEFAULT '[]'::jsonb,
  defects JSONB NOT NULL DEFAULT '[]'::jsonb,
  data_origin TEXT NOT NULL DEFAULT 'live_observed',
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS page_audits_tenant_project_idx ON page_audits(tenant_id, project_id);

CREATE TABLE IF NOT EXISTS visibility_observations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  query TEXT NOT NULL,
  engine TEXT NOT NULL,
  collection_method TEXT NOT NULL,
  provider_version TEXT NOT NULL,
  market TEXT NOT NULL,
  language TEXT NOT NULL,
  data_origin TEXT NOT NULL,
  raw_response_text TEXT NOT NULL,
  mentioned BOOLEAN NOT NULL DEFAULT FALSE,
  recommended BOOLEAN NOT NULL DEFAULT FALSE,
  cited BOOLEAN NOT NULL DEFAULT FALSE,
  sentiment TEXT NOT NULL DEFAULT 'neutral',
  sentiment_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  position_rank INTEGER,
  brand_detection JSONB NOT NULL,
  citations JSONB NOT NULL DEFAULT '[]'::jsonb,
  cost_cents DOUBLE PRECISION NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS vis_obs_tenant_project_idx ON visibility_observations(tenant_id, project_id);

CREATE TABLE IF NOT EXISTS keywords (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  term TEXT NOT NULL,
  cluster TEXT NOT NULL,
  intent TEXT NOT NULL,
  market TEXT NOT NULL DEFAULT 'UK',
  monthly_volume INTEGER NOT NULL DEFAULT 0,
  difficulty INTEGER NOT NULL DEFAULT 50,
  current_rank INTEGER,
  previous_rank INTEGER,
  cpc_pence INTEGER NOT NULL DEFAULT 0,
  target_url TEXT,
  ai_overview_present BOOLEAN NOT NULL DEFAULT FALSE,
  data_origin TEXT NOT NULL DEFAULT 'live_observed',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS opportunities (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  category TEXT NOT NULL,
  priority_score DOUBLE PRECISION NOT NULL,
  estimated_monthly_value_cents INTEGER NOT NULL DEFAULT 0,
  evidence_strength DOUBLE PRECISION NOT NULL DEFAULT 0.5,
  confidence DOUBLE PRECISION NOT NULL DEFAULT 0.5,
  estimated_cost_cents DOUBLE PRECISION NOT NULL DEFAULT 0,
  effort_level TEXT NOT NULL DEFAULT 'medium',
  risk_level TEXT NOT NULL DEFAULT 'low',
  target_url TEXT,
  target_query TEXT,
  linked_diagnosis_stage TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  data_origin TEXT NOT NULL DEFAULT 'live_observed',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS content_documents (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  target_url TEXT NOT NULL,
  target_query TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'draft',
  body_markdown TEXT NOT NULL,
  previous_body_markdown TEXT,
  brief_json JSONB,
  factual_gate_report JSONB,
  cms_target TEXT DEFAULT 'git_pr',
  published_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS experiments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  hypothesis TEXT NOT NULL,
  strategy_key TEXT NOT NULL,
  target_engine TEXT NOT NULL,
  target_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'simulated',
  control_queries JSONB NOT NULL DEFAULT '[]'::jsonb,
  treatment_queries JSONB NOT NULL DEFAULT '[]'::jsonb,
  holdout_queries JSONB NOT NULL DEFAULT '[]'::jsonb,
  baseline_metric DOUBLE PRECISION NOT NULL DEFAULT 0,
  simulated_metric DOUBLE PRECISION NOT NULL DEFAULT 0,
  observed_live_metric DOUBLE PRECISION,
  confidence_interval JSONB,
  rollback_snapshot JSONB,
  data_origin TEXT NOT NULL DEFAULT 'simulated',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS strategy_memory (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  strategy_key TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  applicable_engines JSONB NOT NULL DEFAULT '[]'::jsonb,
  applicable_intents JSONB NOT NULL DEFAULT '[]'::jsonb,
  successes INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0,
  avg_lift DOUBLE PRECISION NOT NULL DEFAULT 0,
  avg_cost_cents DOUBLE PRECISION NOT NULL DEFAULT 0,
  confidence DOUBLE PRECISION NOT NULL DEFAULT 0.5,
  limitations TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  expires_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  before_snapshot JSONB,
  after_snapshot JSONB,
  status TEXT NOT NULL DEFAULT 'pending_approval',
  requested_by TEXT NOT NULL,
  decided_by TEXT,
  decision_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  payload JSONB NOT NULL,
  result JSONB,
  error_message TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  estimated_cost_cents DOUBLE PRECISION NOT NULL DEFAULT 0,
  actual_cost_cents DOUBLE PRECISION NOT NULL DEFAULT 0,
  lease_owner TEXT,
  lease_expires_at TIMESTAMPTZ,
  run_after TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS jobs_status_run_after_idx ON jobs(status, run_after);

CREATE TABLE IF NOT EXISTS revenue_events (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source_channel TEXT NOT NULL,
  crm_adapter TEXT NOT NULL DEFAULT 'ownvero_crm',
  external_ref TEXT,
  landing_url TEXT NOT NULL,
  event_type TEXT NOT NULL,
  value_cents INTEGER NOT NULL DEFAULT 0,
  data_origin TEXT NOT NULL DEFAULT 'live_observed',
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;

const BUDGETS_SCHEDULES_SQL = `
-- Atomic budget reservations: spend + reserved can never exceed the monthly budget.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS monthly_reserved_cents DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS reserved_cents DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS schedule_id TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS finished_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS jobs_tenant_project_created_idx ON jobs(tenant_id, project_id, created_at DESC);

-- Durable recurring work (audits, visibility monitoring, rank checks).
CREATE TABLE IF NOT EXISTS schedules (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  interval_minutes INTEGER NOT NULL CHECK (interval_minutes >= 15),
  estimated_cost_cents DOUBLE PRECISION NOT NULL DEFAULT 0,
  next_run_at TIMESTAMPTZ NOT NULL,
  last_enqueued_at TIMESTAMPTZ,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS schedules_due_idx ON schedules(enabled, next_run_at);
CREATE INDEX IF NOT EXISTS schedules_tenant_project_idx ON schedules(tenant_id, project_id);

-- Tenant-scoped lookup indexes for hot read paths.
CREATE INDEX IF NOT EXISTS keywords_tenant_project_idx ON keywords(tenant_id, project_id);
CREATE INDEX IF NOT EXISTS opportunities_tenant_project_idx ON opportunities(tenant_id, project_id);
CREATE INDEX IF NOT EXISTS content_docs_tenant_project_idx ON content_documents(tenant_id, project_id);
CREATE INDEX IF NOT EXISTS approvals_tenant_project_idx ON approvals(tenant_id, project_id);
CREATE INDEX IF NOT EXISTS revenue_events_tenant_project_idx ON revenue_events(tenant_id, project_id);
CREATE UNIQUE INDEX IF NOT EXISTS revenue_events_dedup_uidx ON revenue_events(tenant_id, project_id, external_ref) WHERE external_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS audit_logs_tenant_created_idx ON audit_logs(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS memberships_user_idx ON memberships(user_id);
CREATE INDEX IF NOT EXISTS sessions_expires_idx ON sessions(expires_at);
`;

const ONBOARDING_SQL = `
-- Unknown metrics stay unknown (NULL) instead of fabricated defaults.
ALTER TABLE keywords ALTER COLUMN monthly_volume DROP NOT NULL;
ALTER TABLE keywords ALTER COLUMN monthly_volume DROP DEFAULT;
ALTER TABLE keywords ALTER COLUMN difficulty DROP NOT NULL;
ALTER TABLE keywords ALTER COLUMN difficulty DROP DEFAULT;
ALTER TABLE keywords ALTER COLUMN cpc_pence DROP NOT NULL;
ALTER TABLE keywords ALTER COLUMN cpc_pence DROP DEFAULT;
ALTER TABLE keywords ADD COLUMN IF NOT EXISTS source TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS keywords_project_term_uidx ON keywords(tenant_id, project_id, lower(term));

ALTER TABLE projects ADD COLUMN IF NOT EXISTS objective TEXT;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS operating_mode TEXT NOT NULL DEFAULT 'essentials';
ALTER TABLE projects ADD COLUMN IF NOT EXISTS business_profile JSONB;

-- Prompt portfolio: buyer questions monitored across AI engines.
CREATE TABLE IF NOT EXISTS prompts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  source TEXT NOT NULL,
  data_origin TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS prompts_project_text_uidx ON prompts(tenant_id, project_id, lower(text));
`;

const PRODUCT_COMPLETION_SQL = `
-- Multi-page crawl runs, grouped issues, sitemap & robots AI crawler telemetry
CREATE TABLE IF NOT EXISTS crawl_runs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  seed_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',
  max_pages INTEGER NOT NULL DEFAULT 25,
  pages_discovered INTEGER NOT NULL DEFAULT 0,
  pages_crawled INTEGER NOT NULL DEFAULT 0,
  pages_unchanged INTEGER NOT NULL DEFAULT 0,
  total_defects INTEGER NOT NULL DEFAULT 0,
  orphan_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
  robots_summary JSONB,
  grouped_issues JSONB NOT NULL DEFAULT '[]'::jsonb,
  avg_readiness_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  data_origin TEXT NOT NULL DEFAULT 'live_observed',
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS crawl_runs_tenant_project_idx ON crawl_runs(tenant_id, project_id, started_at DESC);

ALTER TABLE page_audits ADD COLUMN IF NOT EXISTS crawl_run_id TEXT REFERENCES crawl_runs(id) ON DELETE SET NULL;
ALTER TABLE page_audits ADD COLUMN IF NOT EXISTS internal_links_json JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE page_audits ADD COLUMN IF NOT EXISTS lighthouse_json JSONB;
ALTER TABLE page_audits ADD COLUMN IF NOT EXISTS h1_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE page_audits ADD COLUMN IF NOT EXISTS images_without_alt INTEGER NOT NULL DEFAULT 0;

-- Historical keyword ranking snapshots & SERP intelligence
CREATE TABLE IF NOT EXISTS rank_snapshots (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  keyword_id TEXT REFERENCES keywords(id) ON DELETE CASCADE,
  term TEXT NOT NULL,
  engine TEXT NOT NULL DEFAULT 'google_organic',
  market TEXT NOT NULL DEFAULT 'UK',
  rank INTEGER,
  ranked_url TEXT,
  ai_overview_present BOOLEAN NOT NULL DEFAULT FALSE,
  serp_features JSONB NOT NULL DEFAULT '[]'::jsonb,
  top_results JSONB NOT NULL DEFAULT '[]'::jsonb,
  data_origin TEXT NOT NULL DEFAULT 'live_observed',
  observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS rank_snapshots_tenant_project_idx ON rank_snapshots(tenant_id, project_id, observed_at DESC);

-- Backlink & referring domain intelligence
CREATE TABLE IF NOT EXISTS backlinks (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source_domain TEXT NOT NULL,
  source_url TEXT NOT NULL,
  target_url TEXT NOT NULL,
  anchor_text TEXT,
  domain_rank INTEGER,
  is_dofollow BOOLEAN NOT NULL DEFAULT TRUE,
  is_lost BOOLEAN NOT NULL DEFAULT FALSE,
  data_origin TEXT NOT NULL DEFAULT 'live_observed',
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS backlinks_tenant_project_idx ON backlinks(tenant_id, project_id);

-- Continuous verified AI crawler & referral log ingestion
CREATE TABLE IF NOT EXISTS crawler_log_events (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  bot_name TEXT,
  vendor TEXT NOT NULL,
  bot_class TEXT NOT NULL,
  ai_referrer TEXT,
  path TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  hits INTEGER NOT NULL DEFAULT 1,
  data_origin TEXT NOT NULL DEFAULT 'live_observed',
  ingested_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS crawler_log_events_tenant_project_idx ON crawler_log_events(tenant_id, project_id, ingested_at DESC);

-- Enrich opportunities with commercial rationale, affected pages, proposed solution & success criteria
ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS affected_pages JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS proposed_solution TEXT;
ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS success_criteria TEXT;
ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS evidence_refs JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Enrich approvals with version-bound verification & connector target
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS content_version INTEGER;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS connector_id TEXT;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS external_verification JSONB;

-- Publishing connectors (WordPress, GitHub PR, Authenticated Webhook)
CREATE TABLE IF NOT EXISTS publish_connectors (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('wordpress', 'github_pr', 'webhook')),
  name TEXT NOT NULL,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS publish_connectors_tenant_project_idx ON publish_connectors(tenant_id, project_id);

-- Executable Ownvero Automate tasks & run history (Central Assistant + 6 Specialists)
CREATE TABLE IF NOT EXISTS automation_tasks (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL,
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  allowed_tools JSONB NOT NULL DEFAULT '[]'::jsonb,
  steps JSONB NOT NULL DEFAULT '[]'::jsonb,
  summary TEXT,
  evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
  approval_id TEXT,
  cost_cents DOUBLE PRECISION NOT NULL DEFAULT 0,
  requested_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS automation_tasks_tenant_project_idx ON automation_tasks(tenant_id, project_id, created_at DESC);

-- Saved UI views & date/filter presets
CREATE TABLE IF NOT EXISTS saved_views (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  section TEXT NOT NULL,
  name TEXT NOT NULL,
  filters JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS saved_views_tenant_user_idx ON saved_views(tenant_id, user_id);

-- White-label generated reports & scheduled delivery
CREATE TABLE IF NOT EXISTS generated_reports (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  report_type TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('html', 'csv', 'json')),
  title TEXT NOT NULL,
  target_url TEXT,
  payload_text TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS generated_reports_tenant_idx ON generated_reports(tenant_id, created_at DESC);
`;

const PDF_REPORTS_SQL = `
-- 0005_pdf_reports: allow downloadable binary PDF format in generated_reports
ALTER TABLE generated_reports DROP CONSTRAINT IF EXISTS generated_reports_format_check;
ALTER TABLE generated_reports ADD CONSTRAINT generated_reports_format_check CHECK (format IN ('html', 'csv', 'json', 'pdf'));
`;

export const MIGRATIONS: readonly Migration[] = [
  { id: '0001_baseline', sql: BASELINE_SQL },
  { id: '0002_budget_reservations_schedules_indexes', sql: BUDGETS_SCHEDULES_SQL },
  { id: '0003_onboarding_profile_prompts_nullable_metrics', sql: ONBOARDING_SQL },
  { id: '0004_product_completion', sql: PRODUCT_COMPLETION_SQL },
  { id: '0005_pdf_reports', sql: PDF_REPORTS_SQL },
  { id: '0006_investigation_indexes', sql: `
    CREATE INDEX IF NOT EXISTS keywords_demand_idx ON keywords(tenant_id, project_id, monthly_volume DESC NULLS LAST, id);
    CREATE INDEX IF NOT EXISTS page_audits_recent_idx ON page_audits(tenant_id, project_id, fetched_at DESC, id);
    CREATE INDEX IF NOT EXISTS portfolio_answers_idx ON visibility_observations(tenant_id, project_id, data_origin, observed_at DESC);
    CREATE INDEX IF NOT EXISTS portfolio_revenue_idx ON revenue_events(tenant_id, project_id, data_origin, occurred_at DESC);
  ` },
  { id: '0007_rank_history_lookup', sql: `
    CREATE INDEX IF NOT EXISTS rank_snapshots_term_idx
      ON rank_snapshots(tenant_id, project_id, market, lower(term), observed_at DESC);
  ` },
  { id: '0008_search_performance', sql: `
    CREATE TABLE search_performance (
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source TEXT NOT NULL CHECK (source = 'gsc_csv'),
      day DATE NOT NULL,
      pair_key TEXT NOT NULL,
      query TEXT NOT NULL,
      page TEXT NOT NULL,
      clicks INTEGER NOT NULL CHECK (clicks >= 0 AND clicks <= impressions),
      impressions INTEGER NOT NULL CHECK (impressions > 0),
      position DOUBLE PRECISION NOT NULL CHECK (position BETWEEN 1 AND 100000),
      imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (tenant_id, project_id, source, day, pair_key)
    );
  ` },
  { id: '0009_page_evidence_indexes', sql: `
    -- One fixed encoding for these exact-URL identifiers. Avoid indexing arbitrary-length URL text.
    CREATE FUNCTION ownvero_rank_page_key(text) RETURNS text
      LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $key$
        SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to($1, 'UTF8')), 'hex')
      $key$;
    CREATE INDEX page_lookup_audit ON page_audits(tenant_id, project_id, ownvero_rank_page_key(url));
    CREATE INDEX page_lookup_keyword ON keywords(tenant_id, project_id, ownvero_rank_page_key(target_url));
    CREATE INDEX page_lookup_link ON backlinks(tenant_id, project_id, ownvero_rank_page_key(target_url));
    CREATE INDEX page_lookup_event ON revenue_events(tenant_id, project_id, ownvero_rank_page_key(landing_url));
    CREATE INDEX page_lookup_import ON search_performance(tenant_id, project_id, ownvero_rank_page_key(page));
  ` },
  crawlMigration,
  accessMigration,
  credentialsMigration,
  researchMigration,
  { id: '0014_workbook_reports', sql: `
    ALTER TABLE generated_reports DROP CONSTRAINT generated_reports_format_check;
    ALTER TABLE generated_reports ADD CONSTRAINT generated_reports_format_check
      CHECK (format IN ('html', 'csv', 'json', 'pdf', 'xlsx'));
  ` },
  v21ScaleAndGovernanceMigration,
  v21CapabilitiesMigration,
  v21FinalWorkflowsMigration,
  // pg_dump restores with an empty search_path, so a function that an index
  // evaluates must qualify every object outside pg_catalog. 0015 called
  // ownvero_rank_page_key unqualified, which made dumps of 0015-0017 databases fail
  // to restore when the GIN index was rebuilt. The result is unchanged.
  { id: '0018_restore_safe_citation_keys', sql: `
    CREATE OR REPLACE FUNCTION ownvero_rank_brand_citation_keys(jsonb) RETURNS text[]
      LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $fn$
        SELECT COALESCE(
          ARRAY(
            SELECT DISTINCT public.ownvero_rank_page_key(c->>'url')
            FROM pg_catalog.jsonb_array_elements($1) AS c
            WHERE c->>'belongsToBrand' = 'true' AND c->>'url' IS NOT NULL
          ),
          ARRAY[]::text[]
        )
      $fn$;
  ` },
];

export const MIGRATION_LOCK_KEY = 7_420_118_003;

export function migrationChecksum(m: Migration): string {
  return crypto.createHash('sha256').update(m.sql).digest('hex');
}

/** Minimal executor so the runner works on node-postgres clients and PGlite alike. */
export interface MigrationExecutor {
  exec(sql: string): Promise<void>;
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}

export async function runMigrations(
  ex: MigrationExecutor,
  migrations: readonly Migration[] = MIGRATIONS,
): Promise<{ applied: string[] }> {
  // Lock first: even CREATE TABLE IF NOT EXISTS races between concurrent runners.
  await ex.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
  const applied: string[] = [];
  try {
    await ex.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    const rows = await ex.query<{ id: string; checksum: string }>('SELECT id, checksum FROM schema_migrations');
    const done = new Map(rows.map((r) => [r.id, r.checksum]));
    for (const m of migrations) {
      const sum = migrationChecksum(m);
      const prior = done.get(m.id);
      if (prior) {
        if (prior !== sum) throw new Error(`MIGRATION_TAMPERED: ${m.id} changed after it was applied`);
        continue;
      }
      await ex.exec('BEGIN');
      try {
        await ex.exec(m.sql);
        await ex.query('INSERT INTO schema_migrations (id, checksum) VALUES ($1, $2)', [m.id, sum]);
        await ex.exec('COMMIT');
      } catch (err) {
        await ex.exec('ROLLBACK');
        throw new Error(`MIGRATION_FAILED: ${m.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
      applied.push(m.id);
    }
  } finally {
    await ex.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]);
  }
  return { applied };
}
