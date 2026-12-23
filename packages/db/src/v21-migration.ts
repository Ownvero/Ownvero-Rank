/**
 * Ownvero Rank V2.1 additive migrations:
 * - 0015_v21_scale_and_governance:
 *   - Statement-triggered page evidence epochs and tenant-scoped page inventory snapshots
 *     for sub-second 100,000-URL listing, filtering and exact single-page lookups.
 *   - Project-scoped staff & named client access controls (`project_memberships`, `client` role).
 *   - Global tenant emergency suspension kill-switch and optional dual-approval controls.
 * - 0016_v21_seo_platform_capabilities:
 *   - Multi-dimensional rank snapshots (device, language, location, SERP features, observed URL).
 *   - Durable first-party daily metrics (GA4 landing pages & GBP daily series).
 *   - OAuth token lifecycle metadata (`expires_at`, `metadata`) on `encrypted_secrets`.
 *   - Technical SEO depth on `page_audits` (crawl depth, 64-bit SimHash, hreflang, custom extractions, rendered DOM diff).
 *   - Structured AI visibility fan-outs, shopping surface states and approved-fact conflicts.
 *   - Revision-bound editorial comments and approved calendar auto-dispatch binding.
 *   - Backlink reclamation / link-intersect / unlinked-mention prospect pipeline.
 *   - Local SEO NAP consistency listings and approval-gated review inbox.
 *   - Configurable agency report templates and archive vs delivery receipts.
 */

export const v21ScaleAndGovernanceMigration = {
  id: '0015_v21_scale_and_governance',
  sql: `
    -- 1. Single-page citation & opportunity lookup indexes (avoids full scans on GET /pages/:key)
    CREATE OR REPLACE FUNCTION ownvero_rank_brand_citation_keys(jsonb) RETURNS text[]
      LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $fn$
        SELECT COALESCE(
          ARRAY(
            SELECT DISTINCT ownvero_rank_page_key(c->>'url')
            FROM jsonb_array_elements($1) AS c
            WHERE c->>'belongsToBrand' = 'true' AND c->>'url' IS NOT NULL
          ),
          ARRAY[]::text[]
        )
      $fn$;

    CREATE INDEX IF NOT EXISTS page_lookup_citation_gin
      ON visibility_observations USING gin (ownvero_rank_brand_citation_keys(citations));

    CREATE INDEX IF NOT EXISTS page_lookup_opportunity
      ON opportunities(tenant_id, project_id, ownvero_rank_page_key(target_url))
      WHERE target_url IS NOT NULL;

    CREATE INDEX IF NOT EXISTS page_audits_scope_key_idx
      ON page_audits(tenant_id, project_id, data_origin, ownvero_rank_page_key(url), fetched_at DESC, id DESC);

    CREATE INDEX IF NOT EXISTS search_perf_scope_day_idx
      ON search_performance(tenant_id, project_id, source, day DESC);

    -- 2. Tenant-scoped incremental page inventory snapshot with statement-level trigger invalidation
    CREATE TABLE IF NOT EXISTS page_evidence_epochs (
      tenant_id TEXT PRIMARY KEY,
      epoch BIGINT NOT NULL DEFAULT 0
    );

    CREATE OR REPLACE FUNCTION ownvero_rank_bump_page_epoch_new() RETURNS trigger
      LANGUAGE plpgsql AS $trg$
      BEGIN
        INSERT INTO page_evidence_epochs (tenant_id, epoch)
        SELECT DISTINCT tenant_id, 1 FROM nt WHERE tenant_id IS NOT NULL
        ON CONFLICT (tenant_id) DO UPDATE SET epoch = page_evidence_epochs.epoch + 1;
        RETURN NULL;
      END;
      $trg$;

    CREATE OR REPLACE FUNCTION ownvero_rank_bump_page_epoch_old() RETURNS trigger
      LANGUAGE plpgsql AS $trg$
      BEGIN
        INSERT INTO page_evidence_epochs (tenant_id, epoch)
        SELECT DISTINCT tenant_id, 1 FROM ot WHERE tenant_id IS NOT NULL
        ON CONFLICT (tenant_id) DO UPDATE SET epoch = page_evidence_epochs.epoch + 1;
        RETURN NULL;
      END;
      $trg$;

    CREATE OR REPLACE FUNCTION ownvero_rank_bump_page_epoch_all() RETURNS trigger
      LANGUAGE plpgsql AS $trg$
      BEGIN
        UPDATE page_evidence_epochs SET epoch = epoch + 1;
        RETURN NULL;
      END;
      $trg$;

    -- Attach statement-level triggers to all seven page-intelligence source tables
    CREATE TRIGGER page_audits_epoch_ins AFTER INSERT ON page_audits REFERENCING NEW TABLE AS nt FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_new();
    CREATE TRIGGER page_audits_epoch_upd AFTER UPDATE ON page_audits REFERENCING NEW TABLE AS nt FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_new();
    CREATE TRIGGER page_audits_epoch_del AFTER DELETE ON page_audits REFERENCING OLD TABLE AS ot FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_old();
    CREATE TRIGGER page_audits_epoch_trn AFTER TRUNCATE ON page_audits FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_all();

    CREATE TRIGGER keywords_epoch_ins AFTER INSERT ON keywords REFERENCING NEW TABLE AS nt FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_new();
    CREATE TRIGGER keywords_epoch_upd AFTER UPDATE ON keywords REFERENCING NEW TABLE AS nt FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_new();
    CREATE TRIGGER keywords_epoch_del AFTER DELETE ON keywords REFERENCING OLD TABLE AS ot FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_old();
    CREATE TRIGGER keywords_epoch_trn AFTER TRUNCATE ON keywords FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_all();

    CREATE TRIGGER search_perf_epoch_ins AFTER INSERT ON search_performance REFERENCING NEW TABLE AS nt FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_new();
    CREATE TRIGGER search_perf_epoch_upd AFTER UPDATE ON search_performance REFERENCING NEW TABLE AS nt FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_new();
    CREATE TRIGGER search_perf_epoch_del AFTER DELETE ON search_performance REFERENCING OLD TABLE AS ot FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_old();
    CREATE TRIGGER search_perf_epoch_trn AFTER TRUNCATE ON search_performance FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_all();

    CREATE TRIGGER vis_obs_epoch_ins AFTER INSERT ON visibility_observations REFERENCING NEW TABLE AS nt FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_new();
    CREATE TRIGGER vis_obs_epoch_upd AFTER UPDATE ON visibility_observations REFERENCING NEW TABLE AS nt FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_new();
    CREATE TRIGGER vis_obs_epoch_del AFTER DELETE ON visibility_observations REFERENCING OLD TABLE AS ot FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_old();
    CREATE TRIGGER vis_obs_epoch_trn AFTER TRUNCATE ON visibility_observations FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_all();

    CREATE TRIGGER backlinks_epoch_ins AFTER INSERT ON backlinks REFERENCING NEW TABLE AS nt FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_new();
    CREATE TRIGGER backlinks_epoch_upd AFTER UPDATE ON backlinks REFERENCING NEW TABLE AS nt FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_new();
    CREATE TRIGGER backlinks_epoch_del AFTER DELETE ON backlinks REFERENCING OLD TABLE AS ot FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_old();
    CREATE TRIGGER backlinks_epoch_trn AFTER TRUNCATE ON backlinks FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_all();

    CREATE TRIGGER revenue_epoch_ins AFTER INSERT ON revenue_events REFERENCING NEW TABLE AS nt FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_new();
    CREATE TRIGGER revenue_epoch_upd AFTER UPDATE ON revenue_events REFERENCING NEW TABLE AS nt FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_new();
    CREATE TRIGGER revenue_epoch_del AFTER DELETE ON revenue_events REFERENCING OLD TABLE AS ot FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_old();
    CREATE TRIGGER revenue_epoch_trn AFTER TRUNCATE ON revenue_events FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_all();

    CREATE TRIGGER opportunities_epoch_ins AFTER INSERT ON opportunities REFERENCING NEW TABLE AS nt FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_new();
    CREATE TRIGGER opportunities_epoch_upd AFTER UPDATE ON opportunities REFERENCING NEW TABLE AS nt FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_new();
    CREATE TRIGGER opportunities_epoch_del AFTER DELETE ON opportunities REFERENCING OLD TABLE AS ot FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_old();
    CREATE TRIGGER opportunities_epoch_trn AFTER TRUNCATE ON opportunities FOR EACH STATEMENT EXECUTE FUNCTION ownvero_rank_bump_page_epoch_all();

    CREATE TABLE IF NOT EXISTS page_inventory_snapshots (
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source TEXT NOT NULL,
      range_key TEXT NOT NULL,
      epoch BIGINT NOT NULL,
      anchor_day DATE,
      built_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      next_expiry_at TIMESTAMPTZ,
      counts JSONB NOT NULL,
      PRIMARY KEY (tenant_id, project_id, source, range_key)
    );

    CREATE TABLE IF NOT EXISTS page_inventory_rows (
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source TEXT NOT NULL,
      range_key TEXT NOT NULL,
      url_key TEXT NOT NULL,
      url TEXT NOT NULL,
      title TEXT,
      audit_id TEXT,
      audited TIMESTAMPTZ,
      readiness INTEGER,
      status INTEGER,
      issues INTEGER,
      terms INTEGER NOT NULL DEFAULT 0,
      best_rank INTEGER,
      near INTEGER NOT NULL DEFAULT 0,
      losing INTEGER NOT NULL DEFAULT 0,
      citations INTEGER NOT NULL DEFAULT 0,
      domains INTEGER NOT NULL DEFAULT 0,
      conversions INTEGER NOT NULL DEFAULT 0,
      revenue DOUBLE PRECISION,
      clicks DOUBLE PRECISION,
      impressions DOUBLE PRECISION,
      task TEXT,
      PRIMARY KEY (tenant_id, project_id, source, range_key, url_key)
    );

    CREATE INDEX IF NOT EXISTS page_inv_rows_attention_idx
      ON page_inventory_rows (
        tenant_id, project_id, source, range_key,
        ((COALESCE(issues, 0) > 0 AND (conversions > 0 OR citations > 0 OR near > 0 OR losing > 0))) DESC,
        losing DESC, near DESC, issues DESC NULLS LAST, clicks DESC NULLS LAST, url_key
      );

    CREATE INDEX IF NOT EXISTS page_inv_rows_clicks_idx
      ON page_inventory_rows (tenant_id, project_id, source, range_key, clicks DESC NULLS LAST, url_key);

    -- 3. Global emergency suspension & dual-approval governance on tenants
    ALTER TABLE tenants ADD COLUMN IF NOT EXISTS emergency_suspended_at TIMESTAMPTZ;
    ALTER TABLE tenants ADD COLUMN IF NOT EXISTS emergency_suspend_reason TEXT;
    ALTER TABLE tenants ADD COLUMN IF NOT EXISTS emergency_suspended_by TEXT;
    ALTER TABLE tenants ADD COLUMN IF NOT EXISTS require_dual_approval BOOLEAN NOT NULL DEFAULT FALSE;

    -- 4. Project-scoped staff roles & identity-verified client accounts
    ALTER TABLE memberships ADD COLUMN IF NOT EXISTS project_scoped BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE memberships DROP CONSTRAINT IF EXISTS memberships_role_check;
    ALTER TABLE memberships ADD CONSTRAINT memberships_role_check
      CHECK (role IN ('owner','admin','editor','analyst','viewer','client'));

    ALTER TABLE api_tokens DROP CONSTRAINT IF EXISTS api_tokens_role_check;
    ALTER TABLE api_tokens ADD CONSTRAINT api_tokens_role_check
      CHECK (role IN ('owner','admin','editor','analyst','viewer','client'));

    CREATE TABLE IF NOT EXISTS project_memberships (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('owner','admin','editor','analyst','viewer','client')),
      granted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(tenant_id, project_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS project_memberships_user_idx ON project_memberships(tenant_id, user_id);
    CREATE INDEX IF NOT EXISTS project_memberships_project_idx ON project_memberships(tenant_id, project_id);

    -- 5. Separation-of-duties second approver columns on deletion_approvals
    ALTER TABLE deletion_approvals ADD COLUMN IF NOT EXISTS second_approver_id TEXT REFERENCES users(id) ON DELETE SET NULL;
    ALTER TABLE deletion_approvals ADD COLUMN IF NOT EXISTS second_approved_at TIMESTAMPTZ;
  `,
};

export const v21CapabilitiesMigration = {
  id: '0016_v21_seo_platform_capabilities',
  sql: `
    -- 1. Multi-dimensional rank snapshots (device, language, location, SERP features, observed URL)
    ALTER TABLE rank_snapshots ADD COLUMN IF NOT EXISTS device TEXT NOT NULL DEFAULT 'desktop';
    ALTER TABLE rank_snapshots ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT 'en';
    ALTER TABLE rank_snapshots ADD COLUMN IF NOT EXISTS location TEXT;
    ALTER TABLE rank_snapshots ADD COLUMN IF NOT EXISTS serp_features JSONB NOT NULL DEFAULT '[]'::jsonb;
    ALTER TABLE rank_snapshots ADD COLUMN IF NOT EXISTS observed_url TEXT;
    CREATE INDEX IF NOT EXISTS rank_snapshots_dim_idx
      ON rank_snapshots(tenant_id, project_id, market, device, language, lower(term), observed_at DESC);

    -- 2. Durable first-party daily series (GA4 landing pages & GBP daily performance)
    CREATE TABLE IF NOT EXISTS first_party_daily_metrics (
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      provider TEXT NOT NULL CHECK (provider IN ('ga4','gbp','gsc','bing')),
      day DATE NOT NULL,
      dimension_key TEXT NOT NULL,
      dimension_label TEXT NOT NULL,
      metrics JSONB NOT NULL,
      data_origin TEXT NOT NULL DEFAULT 'live_observed',
      recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (tenant_id, project_id, provider, day, dimension_key)
    );
    CREATE INDEX IF NOT EXISTS first_party_daily_lookup_idx
      ON first_party_daily_metrics(tenant_id, project_id, provider, day DESC);

    -- 3. OAuth token lifecycle on encrypted_secrets
    ALTER TABLE encrypted_secrets ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
    ALTER TABLE encrypted_secrets ADD COLUMN IF NOT EXISTS metadata JSONB;

    -- 4. Technical SEO crawl depth, SimHash near-duplicate fingerprint, hreflang, custom extractions & rendered diff
    ALTER TABLE page_audits ADD COLUMN IF NOT EXISTS crawl_depth INTEGER;
    ALTER TABLE page_audits ADD COLUMN IF NOT EXISTS content_simhash TEXT;
    ALTER TABLE page_audits ADD COLUMN IF NOT EXISTS hreflang_links JSONB NOT NULL DEFAULT '[]'::jsonb;
    ALTER TABLE page_audits ADD COLUMN IF NOT EXISTS custom_extractions JSONB NOT NULL DEFAULT '[]'::jsonb;
    ALTER TABLE page_audits ADD COLUMN IF NOT EXISTS rendered_diff JSONB;

    -- 5. Structured AI visibility fan-outs, shopping surface observations & approved-fact conflicts
    ALTER TABLE visibility_observations ADD COLUMN IF NOT EXISTS query_fanouts JSONB;
    ALTER TABLE visibility_observations ADD COLUMN IF NOT EXISTS shopping_results JSONB;
    ALTER TABLE visibility_observations ADD COLUMN IF NOT EXISTS fact_conflicts JSONB NOT NULL DEFAULT '[]'::jsonb;

    -- 6. Revision-bound editorial comments & approved calendar dispatch binding
    CREATE TABLE IF NOT EXISTS content_comments (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      document_id TEXT NOT NULL REFERENCES content_documents(id) ON DELETE CASCADE,
      document_version INTEGER NOT NULL,
      author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      resolved_at TIMESTAMPTZ,
      resolved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS content_comments_doc_idx
      ON content_comments(tenant_id, project_id, document_id, created_at DESC);

    ALTER TABLE content_documents ADD COLUMN IF NOT EXISTS auto_dispatch_approved BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE content_documents ADD COLUMN IF NOT EXISTS scheduled_approval_id TEXT;

    -- 7. Authority & PR outreach / backlink reclamation prospect pipeline
    CREATE TABLE IF NOT EXISTS link_prospects (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('broken_backlink','link_intersect','unlinked_mention','lost_link')),
      target_url TEXT NOT NULL,
      referring_domain TEXT NOT NULL,
      referring_url TEXT,
      anchor_text TEXT,
      contact_hint TEXT,
      draft_pitch TEXT,
      status TEXT NOT NULL DEFAULT 'identified'
        CHECK (status IN ('identified','in_review','approved','sent_manual','reclaimed','dismissed')),
      approved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      approved_at TIMESTAMPTZ,
      notes TEXT,
      evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS link_prospects_project_idx
      ON link_prospects(tenant_id, project_id, status, updated_at DESC);

    -- 8. Local SEO: approval-gated review inbox & NAP citation consistency listings
    CREATE TABLE IF NOT EXISTS local_reviews (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      location_id TEXT NOT NULL,
      location_name TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT 'gbp',
      external_review_id TEXT NOT NULL,
      reviewer_name TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      review_text TEXT NOT NULL,
      review_hash TEXT NOT NULL,
      published_at TIMESTAMPTZ NOT NULL,
      draft_reply TEXT,
      reply_status TEXT NOT NULL DEFAULT 'unanswered'
        CHECK (reply_status IN ('unanswered','draft','approved','posted','stale','dismissed')),
      approved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      approved_at TIMESTAMPTZ,
      approved_review_hash TEXT,
      posted_at TIMESTAMPTZ,
      receipt JSONB,
      data_origin TEXT NOT NULL DEFAULT 'imported',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(tenant_id, project_id, provider, external_review_id)
    );
    CREATE INDEX IF NOT EXISTS local_reviews_project_idx
      ON local_reviews(tenant_id, project_id, reply_status, published_at DESC);

    CREATE TABLE IF NOT EXISTS nap_listings (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      directory TEXT NOT NULL,
      listing_url TEXT,
      observed_name TEXT,
      observed_address TEXT,
      observed_phone TEXT,
      observed_website TEXT,
      observed_hours TEXT,
      status TEXT NOT NULL DEFAULT 'consistent'
        CHECK (status IN ('consistent','mismatch','missing')),
      mismatches JSONB NOT NULL DEFAULT '[]'::jsonb,
      checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      data_origin TEXT NOT NULL DEFAULT 'imported'
    );
    CREATE INDEX IF NOT EXISTS nap_listings_project_idx
      ON nap_listings(tenant_id, project_id, status, checked_at DESC);

    -- 9. Agency report templates & delivery receipts
    CREATE TABLE IF NOT EXISTS report_templates (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT,
      sections JSONB NOT NULL DEFAULT '[]'::jsonb,
      kpi_metrics JSONB NOT NULL DEFAULT '[]'::jsonb,
      custom_note TEXT,
      schedule_cron TEXT,
      delivery_webhook_url TEXT,
      created_by TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS report_templates_tenant_idx
      ON report_templates(tenant_id, updated_at DESC);

    ALTER TABLE generated_reports ADD COLUMN IF NOT EXISTS template_id TEXT;
    ALTER TABLE generated_reports ADD COLUMN IF NOT EXISTS delivery_status TEXT NOT NULL DEFAULT 'archived';
    ALTER TABLE generated_reports ADD COLUMN IF NOT EXISTS delivery_receipt JSONB;
  `,
};

/**
 * Migration 0017: Final V2.1 core platform workflows — Executive KPI builder,
 * persisted Strategy Knowledge Graph, Agency Profitability ledger, Ecommerce
 * catalogue sync, OAuth PKCE/state lifecycle, and sibling-product receipts.
 */
export const v21FinalWorkflowsMigration = {
  id: '0017_v21_final_workflows',
  sql: `
    -- 1. Executive KPI Builder & annotations
    CREATE TABLE IF NOT EXISTS kpi_dashboards (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT,
      widgets JSONB NOT NULL DEFAULT '[]'::jsonb,
      annotations JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_by TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS kpi_dashboards_tenant_idx
      ON kpi_dashboards(tenant_id, project_id, updated_at DESC);

    -- 2. Strategy Knowledge Graph (indexed entities & weighted edges)
    CREATE TABLE IF NOT EXISTS knowledge_graph_nodes (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      node_type TEXT NOT NULL CHECK (node_type IN ('page','keyword','topic','referring_domain','ai_engine','opportunity')),
      node_key TEXT NOT NULL,
      label TEXT NOT NULL,
      authority_score DOUBLE PRECISION NOT NULL DEFAULT 0,
      metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(tenant_id, project_id, node_type, node_key)
    );
    CREATE INDEX IF NOT EXISTS kg_nodes_project_type_idx
      ON knowledge_graph_nodes(tenant_id, project_id, node_type, authority_score DESC);

    CREATE TABLE IF NOT EXISTS knowledge_graph_edges (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source_node_id TEXT NOT NULL REFERENCES knowledge_graph_nodes(id) ON DELETE CASCADE,
      target_node_id TEXT NOT NULL REFERENCES knowledge_graph_nodes(id) ON DELETE CASCADE,
      edge_type TEXT NOT NULL CHECK (edge_type IN ('targets','links_to','cites','belongs_to_topic','recommends_action')),
      weight DOUBLE PRECISION NOT NULL DEFAULT 1,
      evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(tenant_id, project_id, source_node_id, target_node_id, edge_type)
    );
    CREATE INDEX IF NOT EXISTS kg_edges_project_source_idx
      ON knowledge_graph_edges(tenant_id, project_id, source_node_id);
    CREATE INDEX IF NOT EXISTS kg_edges_project_target_idx
      ON knowledge_graph_edges(tenant_id, project_id, target_node_id);

    -- 3. Agency Profitability (retainers, hourly rates & work logs)
    CREATE TABLE IF NOT EXISTS agency_billing_profiles (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      monthly_retainer_cents INTEGER NOT NULL DEFAULT 0 CHECK (monthly_retainer_cents >= 0),
      hourly_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (hourly_cost_cents >= 0),
      currency TEXT NOT NULL DEFAULT 'GBP',
      target_margin_pct DOUBLE PRECISION NOT NULL DEFAULT 50,
      notes TEXT,
      updated_by TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(tenant_id, project_id)
    );

    CREATE TABLE IF NOT EXISTS agency_work_logs (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      minutes INTEGER NOT NULL CHECK (minutes > 0 AND minutes <= 1440),
      category TEXT NOT NULL DEFAULT 'seo_execution',
      note TEXT,
      direct_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (direct_cost_cents >= 0),
      logged_day DATE NOT NULL DEFAULT CURRENT_DATE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS agency_work_logs_project_day_idx
      ON agency_work_logs(tenant_id, project_id, logged_day DESC);

    -- 4. Ecommerce Synced Product Catalogue (Shopify & WooCommerce)
    CREATE TABLE IF NOT EXISTS ecommerce_products (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      platform TEXT NOT NULL CHECK (platform IN ('shopify','woocommerce','feed')),
      external_product_id TEXT NOT NULL,
      sku TEXT NOT NULL,
      variant TEXT NOT NULL DEFAULT 'default',
      title TEXT NOT NULL,
      product_url TEXT NOT NULL,
      price_amount DOUBLE PRECISION NOT NULL,
      currency TEXT NOT NULL,
      availability TEXT NOT NULL CHECK (availability IN ('in_stock','out_of_stock','preorder','backorder')),
      inventory_quantity INTEGER,
      data_origin TEXT NOT NULL DEFAULT 'live_observed',
      synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(tenant_id, project_id, platform, sku, variant)
    );
    CREATE INDEX IF NOT EXISTS ecommerce_products_project_idx
      ON ecommerce_products(tenant_id, project_id, platform, synced_at DESC);

    -- 5. OAuth 2.0 PKCE / CSRF State Store
    CREATE TABLE IF NOT EXISTS oauth_states (
      state TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      code_verifier TEXT NOT NULL,
      redirect_uri TEXT NOT NULL,
      scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
      expires_at TIMESTAMPTZ NOT NULL,
      consumed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS oauth_states_expires_idx ON oauth_states(expires_at);

    -- 6. Sibling Product Integration Receipts (Ownvero CRM, Ownvero Leads, Ownvero Automate)
    CREATE TABLE IF NOT EXISTS external_integration_receipts (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      provider TEXT NOT NULL CHECK (provider IN ('ownvero_crm','ownvero_leads','workforce_os')),
      direction TEXT NOT NULL CHECK (direction IN ('outbound','inbound')),
      delivery_key TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      status TEXT NOT NULL,
      http_status INTEGER,
      payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      response JSONB,
      created_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(tenant_id, project_id, provider, direction, delivery_key)
    );
    CREATE INDEX IF NOT EXISTS ext_receipts_project_idx
      ON external_integration_receipts(tenant_id, project_id, provider, created_at DESC);

    -- 7. Derived page-inventory cache optimization (crash-safe: UNLOGGED cache auto-rebuilds from durable epoch)
    DROP INDEX IF EXISTS page_inv_clicks_idx;
    DROP INDEX IF EXISTS page_inv_issues_idx;
    ALTER TABLE page_inventory_rows SET UNLOGGED;
    ALTER TABLE page_inventory_snapshots SET UNLOGGED;
  `,
};

