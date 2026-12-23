import { createHmac } from 'node:crypto';
import { encryptedSecrets, eq, isNull, or } from '@ownvero-rank/db';

/** A workspace default is visible everywhere in this tenant. A project key is visible only there. */
export function credentialScope(projectId?: string) {
  const workspace = isNull(encryptedSecrets.projectId);
  return projectId ? or(workspace, eq(encryptedSecrets.projectId, projectId)) : workspace;
}

// Use a separate AEAD key for each publishing destination. Editing the database
// metadata to redirect a secret invalidates its authentication tag.
export function vaultKey(masterKey: string, scope: Pick<typeof encryptedSecrets.$inferSelect,
  'tenantId' | 'projectId' | 'provider' | 'keyName' | 'destination'>): string {
  if (!['wordpress', 'github', 'webhook'].includes(scope.provider)) return masterKey;
  if (!scope.destination || !scope.projectId) throw new Error('Rotate this credential with a project and destination.');
  return createHmac('sha256', masterKey).update('ownvero-rank:publication-key:v1\0')
    .update(JSON.stringify([scope.tenantId, scope.projectId, scope.provider, scope.keyName, scope.destination]))
    .digest('hex');
}
