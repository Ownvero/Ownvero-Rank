// Worker-only staging. Never include the frontier or host clocks in workspace exports.
export const crawlMigration = { id: '0010_crawl_frontier', sql: `
  CREATE TABLE crawl_host_slots (
    host_key text PRIMARY KEY,
    next_request_at timestamptz NOT NULL
  );
  CREATE TABLE crawl_frontier (
    job_id text NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    position bigserial PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('page', 'map')),
    url text NOT NULL CHECK (length(url) <= 2048),
    in_sitemap boolean NOT NULL DEFAULT false,
    state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'checked', 'blocked', 'skipped', 'loop')),
    audit jsonb
  );
  CREATE UNIQUE INDEX crawl_frontier_url ON crawl_frontier(job_id, kind, ownvero_rank_page_key(url));
  CREATE INDEX crawl_frontier_pending ON crawl_frontier(job_id, kind, position) WHERE state = 'pending';
  CREATE INDEX page_audits_crawl_member ON page_audits(tenant_id, project_id, crawl_run_id, ownvero_rank_page_key(url))
    WHERE crawl_run_id IS NOT NULL;

  -- Covers cancellation, terminal retries and expired final leases as well as success.
  CREATE FUNCTION clear_crawl_frontier() RETURNS trigger LANGUAGE plpgsql AS $cleanup$
  BEGIN
    DELETE FROM crawl_frontier WHERE job_id = NEW.id;
    RETURN NEW;
  END
  $cleanup$;
  CREATE TRIGGER clean_finished_crawl AFTER UPDATE OF status ON jobs
    FOR EACH ROW WHEN (NEW.type = 'site_crawl' AND NEW.status IN ('completed', 'cancelled', 'failed'))
    EXECUTE FUNCTION clear_crawl_frontier();
` };
