import { describe, expect, it } from 'vitest';
import {
  AuthError,
  bootstrapFirstOwner,
  createApiToken,
  createDatabase,
  createSession,
  createTenant,
  createUser,
  removeMembership,
  resolveApiToken,
  resolveSessionUser,
  resolveTenantContext,
  revokeApiToken,
  revokeSession,
  upsertMembership,
  verifyLogin,
} from './index.js';

describe('@ownvero-rank/db auth', () => {
  it('bootstraps exactly one first owner and derives tenant/role from memberships only', async () => {
    const { db, close } = await createDatabase({ pglitePath: 'memory://' });
    const { user, tenantId } = await bootstrapFirstOwner(db, {
      email: 'Owner@Example.com', name: 'Owner', password: 'correct horse battery', workspaceName: 'Agency',
    });
    await expect(
      bootstrapFirstOwner(db, { email: 'x@example.com', name: 'X', password: 'correct horse battery', workspaceName: 'Y' }),
    ).rejects.toMatchObject({ code: 'BOOTSTRAP_CLOSED' });

    await expect(verifyLogin(db, 'owner@example.com', 'wrong password!!')).rejects.toBeInstanceOf(AuthError);
    await expect(verifyLogin(db, 'nobody@example.com', 'whatever-password')).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect((await verifyLogin(db, 'owner@example.com', 'correct horse battery')).id).toBe(user.id);

    const otherTenant = await createTenant(db, { name: 'Someone Else' });
    expect(await resolveTenantContext(db, user.id, otherTenant.id)).toBeNull();
    expect(await resolveTenantContext(db, user.id, tenantId)).toMatchObject({ tenantId, role: 'owner' });

    const { token } = await createSession(db, user.id);
    expect((await resolveSessionUser(db, token))?.id).toBe(user.id);
    expect(await resolveSessionUser(db, token + 'x')).toBeNull();
    await revokeSession(db, token);
    expect(await resolveSessionUser(db, token)).toBeNull();
    await close();
  });

  it('caps API tokens by live membership, honours revocation and protects the last owner', async () => {
    const { db, close } = await createDatabase({ pglitePath: 'memory://' });
    const { user: owner, tenantId } = await bootstrapFirstOwner(db, {
      email: 'o@example.com', name: 'O', password: 'long-enough-password', workspaceName: 'T',
    });
    const editor = await createUser(db, { email: 'e@example.com', name: 'E', password: 'long-enough-password' });
    await upsertMembership(db, tenantId, editor.id, 'editor');
    const editorCtx = (await resolveTenantContext(db, editor.id, tenantId))!;

    const t = await createApiToken(db, editorCtx, { name: 'ci', role: 'owner' });
    expect(t.role).toBe('editor'); // cannot escalate above own role
    await upsertMembership(db, tenantId, editor.id, 'viewer');
    expect((await resolveApiToken(db, t.token))?.role).toBe('viewer'); // demotion applies immediately

    expect(await revokeApiToken(db, editorCtx, t.id, false)).toBe(true);
    expect(await resolveApiToken(db, t.token)).toBeNull();

    await expect(removeMembership(db, tenantId, owner.id)).rejects.toMatchObject({ code: 'LAST_OWNER' });
    await close();
  });
});
