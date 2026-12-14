// Keep each existing key in its recorded scope. Legacy publishing keys have no
// trusted target and need rotation before they can be sent to a destination.
export const credentialsMigration = { id: '0012_scoped_credentials', sql: `
  ALTER TABLE encrypted_secrets
    DROP CONSTRAINT encrypted_secrets_tenant_id_provider_key_name_key,
    ADD COLUMN destination TEXT,
    ADD CONSTRAINT secrets_scope_key UNIQUE NULLS NOT DISTINCT (tenant_id, provider, key_name, project_id);
` };
