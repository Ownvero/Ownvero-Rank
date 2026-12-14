export const researchMigration = { id: '0013_research_snapshots', sql: `
  CREATE TABLE research_snapshots (
    id text PRIMARY KEY,
    tenant_id text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind text NOT NULL,
    source text NOT NULL,
    cohort text NOT NULL,
    day date NOT NULL,
    coverage text NOT NULL CHECK (coverage IN ('complete', 'sample')),
    records jsonb NOT NULL CHECK (jsonb_typeof(records) = 'array'),
    digest text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE UNIQUE INDEX research_series_day ON research_snapshots(tenant_id, project_id, kind, source, cohort, day);
  CREATE INDEX research_recent ON research_snapshots(tenant_id, project_id, kind, day DESC, created_at DESC);
` };
