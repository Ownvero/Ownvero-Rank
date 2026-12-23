import crypto from 'node:crypto';
import { and, asc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { isRole, minRole, type Role, type TenantContext } from '@ownvero-rank/contracts';
import type { OwnveroRankDb } from './client.js';
import { hashPassword, verifyPassword } from './crypto.js';
import { apiTokens, memberships, projectMemberships, projects, sessions, tenants, users } from './schema.js';

/**
 * Identity, sessions, memberships and API tokens.
 *
 * Invariants:
 * - Opaque tokens are returned exactly once; only their SHA-256 is persisted.
 * - Tenant and role are ALWAYS derived from a membership row, never from the caller.
 * - API tokens are bound to one tenant and capped by the creator's *current* membership.
 */

export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14;
export const MIN_PASSWORD_LENGTH = 12;

const SESSION_PREFIX = 'sig_s_';
const API_TOKEN_PREFIX = 'sig_t_';
// Precomputed hash so unknown-email logins spend the same scrypt time as real ones.
const DUMMY_PASSWORD_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));

export class AuthError extends Error {
  constructor(
    public readonly code:
      | 'INVALID_CREDENTIALS'
      | 'WEAK_PASSWORD'
      | 'EMAIL_TAKEN'
      | 'BOOTSTRAP_CLOSED'
      | 'NOT_A_MEMBER'
      | 'FORBIDDEN'
      | 'LAST_OWNER'
      | 'INVALID_INPUT',
    message: string,
    public readonly statusCode = 400,
  ) {
    super(message);
  }
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function mintToken(prefix: string): string {
  return prefix + crypto.randomBytes(32).toString('base64url');
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function assertCredentialsInput(email: string, password: string, name?: string) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(email))) {
    throw new AuthError('INVALID_INPUT', 'A valid email address is required');
  }
  if (name !== undefined && !name.trim()) throw new AuthError('INVALID_INPUT', 'Name is required');
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new AuthError('WEAK_PASSWORD', `Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }
}

export interface MembershipSummary {
  tenantId: string;
  tenantName: string;
  role: Role;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
}

export async function countUsers(db: OwnveroRankDb): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(users);
  return Number(row?.n ?? 0);
}

export async function createUser(
  db: OwnveroRankDb,
  input: { email: string; name: string; password: string },
): Promise<AuthenticatedUser> {
  assertCredentialsInput(input.email, input.password, input.name);
  const email = normalizeEmail(input.email);
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
  if (existing) throw new AuthError('EMAIL_TAKEN', 'An account with this email already exists', 409);
  const id = newId('usr');
  await db.insert(users).values({ id, email, name: input.name.trim(), passwordHash: hashPassword(input.password) });
  return { id, email, name: input.name.trim() };
}

export async function createTenant(db: OwnveroRankDb, input: { name: string }): Promise<{ id: string; name: string }> {
  const name = input.name.trim();
  if (!name) throw new AuthError('INVALID_INPUT', 'Workspace name is required');
  const id = newId('ten');
  const slug = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'workspace'}-${id.slice(-6)}`;
  await db.insert(tenants).values({
    id,
    name,
    slug,
    licenseKey: `SIG-${crypto.randomBytes(12).toString('hex').toUpperCase()}`,
    licenseTier: 'perpetual_core',
  });
  return { id, name };
}

export async function upsertMembership(
  db: OwnveroRankDb,
  tenantId: string,
  userId: string,
  role: Role,
  options?: { projectScoped?: boolean },
): Promise<void> {
  const projectScoped = role === 'client' ? true : Boolean(options?.projectScoped);
  await db
    .insert(memberships)
    .values({ id: newId('mem'), tenantId, userId, role, projectScoped })
    .onConflictDoUpdate({
      target: [memberships.tenantId, memberships.userId],
      set: options?.projectScoped !== undefined || role === 'client' ? { role, projectScoped } : { role },
    });
}

/**
 * First-run setup: creates the first user, their workspace and owner membership.
 * Refuses once any user exists, so it cannot be used to mint a second owner.
 */
export async function bootstrapFirstOwner(
  db: OwnveroRankDb,
  input: { email: string; name: string; password: string; workspaceName: string },
): Promise<{ user: AuthenticatedUser; tenantId: string }> {
  if ((await countUsers(db)) > 0) {
    throw new AuthError('BOOTSTRAP_CLOSED', 'This deployment is already initialised. Sign in instead.', 409);
  }
  const user = await createUser(db, input);
  const tenant = await createTenant(db, { name: input.workspaceName });
  await upsertMembership(db, tenant.id, user.id, 'owner');
  return { user, tenantId: tenant.id };
}

export async function verifyLogin(db: OwnveroRankDb, email: string, password: string): Promise<AuthenticatedUser> {
  const [row] = await db.select().from(users).where(eq(users.email, normalizeEmail(email)));
  const ok = verifyPassword(password, row?.passwordHash ?? DUMMY_PASSWORD_HASH);
  if (!row || !ok || row.disabledAt) {
    throw new AuthError('INVALID_CREDENTIALS', 'Email or password is incorrect', 401);
  }
  return { id: row.id, email: row.email, name: row.name };
}

export async function createSession(
  db: OwnveroRankDb,
  userId: string,
  meta?: { userAgent?: string },
): Promise<{ token: string; expiresAt: Date }> {
  const token = mintToken(SESSION_PREFIX);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.insert(sessions).values({
    tokenHash: hashToken(token),
    userId,
    expiresAt,
    userAgent: meta?.userAgent?.slice(0, 256) ?? null,
  });
  return { token, expiresAt };
}

export async function revokeSession(db: OwnveroRankDb, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
}

export async function revokeAllSessionsForUser(db: OwnveroRankDb, userId: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.userId, userId));
}

export async function resolveSessionUser(db: OwnveroRankDb, token: string): Promise<AuthenticatedUser | null> {
  if (!token.startsWith(SESSION_PREFIX)) return null;
  const tokenHash = hashToken(token);
  const [row] = await db
    .select({ id: users.id, email: users.email, name: users.name, disabledAt: users.disabledAt, expiresAt: sessions.expiresAt, lastSeenAt: sessions.lastSeenAt })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date())));
  if (!row || row.disabledAt) return null;
  // Touch at most once a minute to avoid a write per request.
  if (Date.now() - new Date(row.lastSeenAt).getTime() > 60_000) {
    await db.update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.tokenHash, tokenHash));
  }
  return { id: row.id, email: row.email, name: row.name };
}

export async function listMemberships(db: OwnveroRankDb, userId: string): Promise<Array<MembershipSummary & { projectScoped: boolean }>> {
  const rows = await db
    .select({
      tenantId: memberships.tenantId,
      tenantName: tenants.name,
      role: memberships.role,
      projectScoped: memberships.projectScoped,
    })
    .from(memberships)
    .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
    .where(eq(memberships.userId, userId))
    .orderBy(asc(memberships.createdAt));
  return rows.filter((r) => isRole(r.role)).map((r) => ({ ...r, role: r.role as Role }));
}

async function resolveProjectScope(
  db: OwnveroRankDb,
  tenantId: string,
  userId: string,
  role: Role,
  projectScoped: boolean,
): Promise<{ allowedProjectIds: string[] | null; projectRoles?: Record<string, Role> }> {
  if (!projectScoped && role !== 'client') {
    return { allowedProjectIds: null };
  }
  const grants = await db
    .select({ projectId: projectMemberships.projectId, role: projectMemberships.role })
    .from(projectMemberships)
    .where(and(eq(projectMemberships.tenantId, tenantId), eq(projectMemberships.userId, userId)));
  const projectRoles: Record<string, Role> = {};
  const allowedProjectIds: string[] = [];
  for (const g of grants) {
    if (!isRole(g.role)) continue;
    allowedProjectIds.push(g.projectId);
    projectRoles[g.projectId] = minRole(g.role, role);
  }
  return { allowedProjectIds, projectRoles };
}

/**
 * Resolves the tenant context for a session user. `requestedTenantId` is only a selector:
 * it must match an existing membership, and the role always comes from that membership.
 */
export async function resolveTenantContext(
  db: OwnveroRankDb,
  userId: string,
  requestedTenantId?: string,
): Promise<TenantContext | null> {
  const all = await listMemberships(db, userId);
  const chosen = requestedTenantId ? all.find((m) => m.tenantId === requestedTenantId) : all[0];
  if (!chosen) return null;
  const [tenant] = await db.select({ licenseTier: tenants.licenseTier }).from(tenants).where(eq(tenants.id, chosen.tenantId));
  const scope = await resolveProjectScope(db, chosen.tenantId, userId, chosen.role, chosen.projectScoped);
  return {
    tenantId: chosen.tenantId,
    userId,
    role: chosen.role,
    licenseTier: (tenant?.licenseTier ?? 'perpetual_core') as TenantContext['licenseTier'],
    allowedProjectIds: scope.allowedProjectIds,
    ...(scope.projectRoles ? { projectRoles: scope.projectRoles } : {}),
  };
}

export async function createApiToken(
  db: OwnveroRankDb,
  ctx: TenantContext,
  input: { name: string; role?: Role; expiresInDays?: number },
): Promise<{ id: string; token: string; role: Role; expiresAt: Date | null }> {
  const name = input.name?.trim();
  if (!name) throw new AuthError('INVALID_INPUT', 'Token name is required');
  const role = minRole(input.role ?? ctx.role, ctx.role);
  const days = input.expiresInDays ?? 90;
  if (!Number.isFinite(days) || days < 1 || days > 365) {
    throw new AuthError('INVALID_INPUT', 'expiresInDays must be between 1 and 365');
  }
  const token = mintToken(API_TOKEN_PREFIX);
  const id = newId('tok');
  const expiresAt = new Date(Date.now() + days * 86_400_000);
  await db.insert(apiTokens).values({ id, tenantId: ctx.tenantId, userId: ctx.userId, name, tokenHash: hashToken(token), role, expiresAt });
  return { id, token, role, expiresAt };
}

/** Resolves an API token to a tenant context, re-capping its role by the creator's live membership. */
export async function resolveApiToken(db: OwnveroRankDb, token: string): Promise<TenantContext | null> {
  if (!token.startsWith(API_TOKEN_PREFIX)) return null;
  const [row] = await db
    .select({
      id: apiTokens.id,
      tenantId: apiTokens.tenantId,
      userId: apiTokens.userId,
      tokenRole: apiTokens.role,
      memberRole: memberships.role,
      projectScoped: memberships.projectScoped,
      disabledAt: users.disabledAt,
      licenseTier: tenants.licenseTier,
    })
    .from(apiTokens)
    .innerJoin(memberships, and(eq(memberships.tenantId, apiTokens.tenantId), eq(memberships.userId, apiTokens.userId)))
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .innerJoin(tenants, eq(tenants.id, apiTokens.tenantId))
    .where(
      and(
        eq(apiTokens.tokenHash, hashToken(token)),
        isNull(apiTokens.revokedAt),
        or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, new Date())),
      ),
    );
  if (!row || row.disabledAt || !isRole(row.tokenRole) || !isRole(row.memberRole)) return null;
  await db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, row.id));
  const effectiveRole = minRole(row.tokenRole, row.memberRole);
  const scope = await resolveProjectScope(db, row.tenantId, row.userId, effectiveRole, row.projectScoped);
  return {
    tenantId: row.tenantId,
    userId: row.userId,
    role: effectiveRole,
    licenseTier: row.licenseTier as TenantContext['licenseTier'],
    allowedProjectIds: scope.allowedProjectIds,
    ...(scope.projectRoles ? { projectRoles: scope.projectRoles } : {}),
  };
}

export async function listApiTokens(db: OwnveroRankDb, ctx: TenantContext) {
  return db
    .select({
      id: apiTokens.id,
      name: apiTokens.name,
      role: apiTokens.role,
      userId: apiTokens.userId,
      expiresAt: apiTokens.expiresAt,
      lastUsedAt: apiTokens.lastUsedAt,
      revokedAt: apiTokens.revokedAt,
      createdAt: apiTokens.createdAt,
    })
    .from(apiTokens)
    .where(eq(apiTokens.tenantId, ctx.tenantId));
}

/** Members revoke their own tokens; members:manage roles may revoke any token in the tenant. */
export async function revokeApiToken(db: OwnveroRankDb, ctx: TenantContext, tokenId: string, canManageAll: boolean): Promise<boolean> {
  const scope = canManageAll
    ? and(eq(apiTokens.id, tokenId), eq(apiTokens.tenantId, ctx.tenantId))
    : and(eq(apiTokens.id, tokenId), eq(apiTokens.tenantId, ctx.tenantId), eq(apiTokens.userId, ctx.userId));
  const [row] = await db.select({ id: apiTokens.id }).from(apiTokens).where(scope);
  if (!row) return false;
  await db.update(apiTokens).set({ revokedAt: new Date() }).where(eq(apiTokens.id, row.id));
  return true;
}

export async function listTenantMembers(db: OwnveroRankDb, tenantId: string) {
  return db
    .select({
      userId: users.id,
      email: users.email,
      name: users.name,
      role: memberships.role,
      projectScoped: memberships.projectScoped,
      createdAt: memberships.createdAt,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.tenantId, tenantId))
    .orderBy(asc(memberships.createdAt));
}

export async function listProjectMemberships(db: OwnveroRankDb, tenantId: string, filterUserId?: string) {
  const cond = filterUserId
    ? and(eq(projectMemberships.tenantId, tenantId), eq(projectMemberships.userId, filterUserId))
    : eq(projectMemberships.tenantId, tenantId);
  return db
    .select({
      id: projectMemberships.id,
      projectId: projectMemberships.projectId,
      projectName: projects.name,
      userId: projectMemberships.userId,
      userEmail: users.email,
      userName: users.name,
      role: projectMemberships.role,
      grantedBy: projectMemberships.grantedBy,
      createdAt: projectMemberships.createdAt,
    })
    .from(projectMemberships)
    .innerJoin(projects, and(eq(projects.id, projectMemberships.projectId), eq(projects.tenantId, tenantId)))
    .innerJoin(users, eq(users.id, projectMemberships.userId))
    .where(cond)
    .orderBy(asc(projectMemberships.createdAt));
}

export async function upsertProjectMembership(
  db: OwnveroRankDb,
  input: { tenantId: string; projectId: string; userId: string; role: Role; grantedBy: string },
): Promise<void> {
  const [proj] = await db.select({ id: projects.id }).from(projects).where(and(eq(projects.id, input.projectId), eq(projects.tenantId, input.tenantId)));
  if (!proj) throw new AuthError('INVALID_INPUT', 'Project not found in this workspace', 404);
  const [mem] = await db.select({ role: memberships.role }).from(memberships).where(and(eq(memberships.tenantId, input.tenantId), eq(memberships.userId, input.userId)));
  if (!mem) throw new AuthError('NOT_A_MEMBER', 'User must be a member of this workspace first', 404);
  await db
    .insert(projectMemberships)
    .values({
      id: newId('pmem'),
      tenantId: input.tenantId,
      projectId: input.projectId,
      userId: input.userId,
      role: input.role,
      grantedBy: input.grantedBy,
    })
    .onConflictDoUpdate({
      target: [projectMemberships.tenantId, projectMemberships.projectId, projectMemberships.userId],
      set: { role: input.role, grantedBy: input.grantedBy },
    });
}

export async function removeProjectMembership(db: OwnveroRankDb, tenantId: string, projectId: string, userId: string): Promise<void> {
  await db.delete(projectMemberships).where(and(
    eq(projectMemberships.tenantId, tenantId),
    eq(projectMemberships.projectId, projectId),
    eq(projectMemberships.userId, userId),
  ));
}

async function countOwners(db: OwnveroRankDb, tenantId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(memberships)
    .where(and(eq(memberships.tenantId, tenantId), eq(memberships.role, 'owner')));
  return Number(row?.n ?? 0);
}

export async function getMembershipRole(db: OwnveroRankDb, tenantId: string, userId: string): Promise<Role | null> {
  const [row] = await db
    .select({ role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, userId)));
  return row && isRole(row.role) ? row.role : null;
}

/** Changing or removing a member must never leave a tenant without an owner. */
export async function assertOwnerRemains(db: OwnveroRankDb, tenantId: string, userId: string, nextRole: Role | null) {
  const current = await getMembershipRole(db, tenantId, userId);
  if (current === 'owner' && nextRole !== 'owner' && (await countOwners(db, tenantId)) <= 1) {
    throw new AuthError('LAST_OWNER', 'A workspace must keep at least one owner', 409);
  }
}

export async function removeMembership(db: OwnveroRankDb, tenantId: string, userId: string): Promise<void> {
  await assertOwnerRemains(db, tenantId, userId, null);
  await db.delete(projectMemberships).where(and(eq(projectMemberships.tenantId, tenantId), eq(projectMemberships.userId, userId)));
  await db.delete(memberships).where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, userId)));
  await db.update(apiTokens).set({ revokedAt: new Date() }).where(and(eq(apiTokens.tenantId, tenantId), eq(apiTokens.userId, userId)));
}

export async function findUserByEmail(db: OwnveroRankDb, email: string) {
  const [row] = await db.select({ id: users.id, email: users.email, name: users.name }).from(users).where(eq(users.email, normalizeEmail(email)));
  return row ?? null;
}
