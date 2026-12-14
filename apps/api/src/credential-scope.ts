import { encryptedSecrets, eq, isNull, or } from '@signal/db';

/** A workspace default is visible everywhere in this tenant. A project key is visible only there. */
export function credentialScope(projectId?: string) {
  const workspace = isNull(encryptedSecrets.projectId);
  return projectId ? or(workspace, eq(encryptedSecrets.projectId, projectId)) : workspace;
}
