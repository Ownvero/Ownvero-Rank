// Both grants are live authorisations. Neither belongs in portable project snapshots.
export const accessMigration = { id: '0011_access_controls', sql: `
  CREATE TABLE deletion_approvals (
    token_hash text PRIMARY KEY,
    session_hash text NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
    membership_id text NOT NULL REFERENCES memberships(id) ON DELETE CASCADE,
    tenant_id text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    project_id text REFERENCES projects(id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
  );
  CREATE INDEX deletion_approvals_expiry ON deletion_approvals(expires_at);

  CREATE TABLE client_grants (
    id text PRIMARY KEY,
    token_hash text NOT NULL UNIQUE,
    membership_id text NOT NULL REFERENCES memberships(id) ON DELETE CASCADE,
    tenant_id text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    label text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    last_viewed_at timestamptz
  );
  CREATE INDEX client_grants_project ON client_grants(tenant_id, project_id, expires_at);
` };
