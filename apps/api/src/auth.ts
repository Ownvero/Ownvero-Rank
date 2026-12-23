import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  AuthError,
  assertOwnerRemains,
  bootstrapFirstOwner,
  countUsers,
  createApiToken,
  createSession,
  createTenant,
  createUser,
  eq,
  findUserByEmail,
  getMembershipRole,
  hashToken,
  listApiTokens,
  listMemberships,
  listTenantMembers,
  removeMembership,
  resolveApiToken,
  resolveSessionUser,
  resolveTenantContext,
  revokeAllSessionsForUser,
  revokeApiToken,
  revokeSession,
  SESSION_TTL_MS,
  tenants,
  upsertMembership,
  verifyLogin,
  type AuthenticatedUser,
  type OwnveroRankDb,
} from '@ownvero-rank/db';
import { canGrantRole, canManageMember, evaluateLicense, hasPermission, isRole, type Permission, type TenantContext } from '@ownvero-rank/contracts';

export const SESSION_COOKIE = 'ownvero_rank_session';
export const CSRF_HEADER = 'x-requested-with';
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Routes reachable without a session or API token. Webhooks authenticate by signature instead. */
const PUBLIC_ROUTES = new Set([
  'GET /api/health',
  'GET /api/client/report', // authenticated by a project-specific grant inside the handler
  'GET /api/auth/status',
  'POST /api/auth/bootstrap',
  'POST /api/auth/login',
  'POST /api/webhooks/ownvero-crm/:projectId',
  'POST /api/webhooks/ownvero-leads/:projectId',
  'POST /api/webhooks/workforce-os/:projectId',
  'GET /api/cron/tick', // authenticated by CRON_SECRET inside the handler
]);

declare module 'fastify' {
  interface FastifyRequest {
    tenantCtx: TenantContext;
    authUser?: AuthenticatedUser;
    authKind?: 'session' | 'api_token';
  }
}

export interface AuthOptions {
  db: OwnveroRankDb;
  secureCookies: boolean;
  /** Required in production to stop a race to claim a freshly deployed instance. */
  bootstrapToken?: string;
  /** When true and no bootstrapToken is configured, first-owner setup is refused (fail closed). */
  requireBootstrapToken?: boolean;
  /** Called after first-owner bootstrap (e.g. grant demo workspace access in development). */
  onBootstrap?: (userId: string) => Promise<void>;
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

export function httpError(statusCode: number, message: string): Error & { statusCode: number } {
  return Object.assign(new Error(message), { statusCode });
}

export function requirePermission(req: FastifyRequest, permission: Permission): void {
  if (!req.tenantCtx || !hasPermission(req.tenantCtx.role, permission)) {
    throw httpError(403, `FORBIDDEN: your role (${req.tenantCtx?.role ?? 'none'}) lacks ${permission}`);
  }
}

function readCookie(req: FastifyRequest, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0 && part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return undefined;
}

export function sessionHash(req: FastifyRequest) {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token || req.authKind !== 'session') throw httpError(403, 'Session required');
  return hashToken(token);
}

function sessionCookie(value: string, maxAgeSeconds: number, secure: boolean): string {
  return [
    `${SESSION_COOKIE}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAgeSeconds}`,
    secure ? 'Secure' : '',
  ].filter(Boolean).join('; ');
}

function bearer(req: FastifyRequest): string | undefined {
  const h = req.headers.authorization;
  return h?.startsWith('Bearer ') ? h.slice(7).trim() : undefined;
}

function tenantSelector(req: FastifyRequest): string | undefined {
  const raw = req.headers['x-ownvero-rank-tenant'];
  return typeof raw === 'string' && raw ? raw : undefined;
}

export function assertProjectAccess(req: FastifyRequest, projectId: string | null | undefined): void {
  const allowed = req.tenantCtx?.allowedProjectIds;
  if (allowed === null || allowed === undefined) return;
  if (!projectId || !allowed.includes(projectId)) {
    throw httpError(403, 'FORBIDDEN: Your account is not authorised for this project.');
  }
}

export function isProjectAllowed(req: FastifyRequest, projectId: string | null | undefined): boolean {
  const allowed = req.tenantCtx?.allowedProjectIds;
  if (allowed === null || allowed === undefined) return true;
  return Boolean(projectId && allowed.includes(projectId));
}

function applyProjectScope(req: FastifyRequest): string | null {
  const ctx = req.tenantCtx;
  if (!ctx || ctx.allowedProjectIds === null || ctx.allowedProjectIds === undefined) return null;
  const params = (req.params ?? {}) as Record<string, string | undefined>;
  const query = (req.query ?? {}) as Record<string, string | undefined>;
  const targetProjectId = params.projectId ?? query.projectId;
  if (targetProjectId) {
    if (!ctx.allowedProjectIds.includes(targetProjectId)) {
      return 'FORBIDDEN: Your account is not authorised for this project.';
    }
    const scopedRole = ctx.projectRoles?.[targetProjectId];
    if (scopedRole) {
      req.tenantCtx = { ...ctx, role: scopedRole };
    }
  }
  return null;
}

export async function registerAuth(app: FastifyInstance, options: AuthOptions): Promise<void> {
  const { db, secureCookies } = options;

  app.setErrorHandler((error, _req, reply) => {
    const err = error as Error & { statusCode?: number };
    if (err instanceof AuthError) return reply.code(err.statusCode).send({ error: err.message, code: err.code });
    const status = err.statusCode ?? 500;
    if (status >= 500) app.log.error(err);
    return reply.code(status).send({ error: status >= 500 ? 'Internal error' : err.message });
  });

  // Authentication: every non-public route needs a valid session or API token.
  // Reject unauthorised callers before a potentially large request body is parsed.
  app.addHook('onRequest', async (req: FastifyRequest, reply: FastifyReply) => {
    const routeKey = `${req.method} ${req.routeOptions.url ?? ''}`;
    if (PUBLIC_ROUTES.has(routeKey)) return;

    const token = bearer(req);
    if (token) {
      const ctx = await resolveApiToken(db, token);
      if (!ctx) return reply.code(401).send({ error: 'Invalid or expired API token' });
      const selector = tenantSelector(req);
      if (selector && selector !== ctx.tenantId) return reply.code(403).send({ error: 'Token is bound to a different workspace' });
      req.tenantCtx = ctx;
      req.authKind = 'api_token';
      const denied = applyProjectScope(req);
      if (denied) return reply.code(403).send({ error: denied });
      return;
    }

    const sessionToken = readCookie(req, SESSION_COOKIE);
    const user = sessionToken ? await resolveSessionUser(db, sessionToken) : null;
    if (!user) return reply.code(401).send({ error: 'Sign in required' });
    // Cookie auth is ambient, so unsafe requests must carry a header a cross-site form cannot set.
    if (UNSAFE_METHODS.has(req.method) && req.headers[CSRF_HEADER] !== 'ownvero-rank') {
      return reply.code(403).send({ error: 'Missing CSRF header' });
    }
    req.authUser = user;
    req.authKind = 'session';

    // /api/auth/* routes work for a signed-in user even with no workspace yet.
    const ctx = await resolveTenantContext(db, user.id, tenantSelector(req));
    if (!ctx) {
      if (routeKey.includes(' /api/auth/')) return;
      return reply.code(403).send({ error: 'You are not a member of this workspace' });
    }
    req.tenantCtx = ctx;
    const denied = applyProjectScope(req);
    if (denied) return reply.code(403).send({ error: denied });
  });

  const setupBlocked = Boolean(options.requireBootstrapToken && !options.bootstrapToken);

  app.get('/api/auth/status', async () => ({
    needsBootstrap: (await countUsers(db)) === 0,
    bootstrapTokenRequired: Boolean(options.bootstrapToken),
    setupBlocked,
  }));

  const authLimit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

  app.post('/api/auth/bootstrap', authLimit, async (req, reply) => {
    const body = (req.body ?? {}) as { email?: string; name?: string; password?: string; workspaceName?: string; bootstrapToken?: string };
    if (setupBlocked) {
      return reply.code(503).send({ error: 'Setup is locked: OWNVERO_RANK_BOOTSTRAP_TOKEN is not configured on the server', code: 'SETUP_LOCKED' });
    }
    if (options.bootstrapToken && !timingSafeStringEqual(String(body.bootstrapToken ?? ''), options.bootstrapToken)) {
      return reply.code(403).send({ error: 'A valid setup token is required to initialise this deployment' });
    }
    const { user } = await bootstrapFirstOwner(db, {
      email: String(body.email ?? ''),
      name: String(body.name ?? ''),
      password: String(body.password ?? ''),
      workspaceName: String(body.workspaceName ?? ''),
    });
    await options.onBootstrap?.(user.id);
    const session = await createSession(db, user.id, { userAgent: req.headers['user-agent'] });
    reply.header('set-cookie', sessionCookie(session.token, SESSION_TTL_MS / 1000, secureCookies));
    return reply.code(201).send({ user, memberships: await listMemberships(db, user.id) });
  });

  app.post('/api/auth/login', authLimit, async (req, reply) => {
    const body = (req.body ?? {}) as { email?: string; password?: string };
    const user = await verifyLogin(db, String(body.email ?? ''), String(body.password ?? ''));
    const session = await createSession(db, user.id, { userAgent: req.headers['user-agent'] });
    reply.header('set-cookie', sessionCookie(session.token, SESSION_TTL_MS / 1000, secureCookies));
    return { user, memberships: await listMemberships(db, user.id) };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = readCookie(req, SESSION_COOKIE);
    if (token) await revokeSession(db, token);
    reply.header('set-cookie', sessionCookie('', 0, secureCookies));
    return { signedOut: true };
  });

  app.post('/api/auth/logout-all', async (req, reply) => {
    if (!req.authUser) throw httpError(400, 'Session required');
    await revokeAllSessionsForUser(db, req.authUser.id);
    reply.header('set-cookie', sessionCookie('', 0, secureCookies));
    return { signedOut: true };
  });

  app.get('/api/auth/me', async (req) => {
    const userId = req.authUser?.id ?? req.tenantCtx.userId;
    return {
      user: req.authUser ?? { id: userId },
      authKind: req.authKind,
      memberships: req.authKind === 'session' ? await listMemberships(db, userId) : [],
      active: req.tenantCtx ?? null,
    };
  });

  app.post('/api/auth/workspaces', async (req, reply) => {
    if (!req.authUser) throw httpError(400, 'Session required');
    const body = (req.body ?? {}) as { name?: string };
    const tenant = await createTenant(db, { name: String(body.name ?? '') });
    await upsertMembership(db, tenant.id, req.authUser.id, 'owner');
    return reply.code(201).send({ tenant });
  });

  // API tokens (MCP, CI, workers)
  app.get('/api/auth/tokens', async (req) => {
    requirePermission(req, 'workspace:read');
    const tokens = await listApiTokens(db, req.tenantCtx);
    return { tokens: hasPermission(req.tenantCtx.role, 'members:manage') ? tokens : tokens.filter(t => t.userId === req.tenantCtx.userId) };
  });

  app.post('/api/auth/tokens', async (req, reply) => {
    requirePermission(req, 'workspace:read');
    if (req.authKind !== 'session') throw httpError(403, 'API tokens cannot mint further tokens');
    const body = (req.body ?? {}) as { name?: string; role?: string; expiresInDays?: number };
    const created = await createApiToken(db, req.tenantCtx, {
      name: String(body.name ?? ''),
      role: isRole(body.role) ? body.role : undefined,
      expiresInDays: body.expiresInDays,
    });
    return reply.code(201).send({ ...created, notice: 'Store this token now. It will not be shown again.' });
  });

  app.delete('/api/auth/tokens/:tokenId', async (req, reply) => {
    requirePermission(req, 'workspace:read');
    const { tokenId } = req.params as { tokenId: string };
    const ok = await revokeApiToken(db, req.tenantCtx, tokenId, hasPermission(req.tenantCtx.role, 'members:manage'));
    return ok ? { revoked: true } : reply.code(404).send({ error: 'Token not found' });
  });

  // Members & roles
  app.get('/api/members', async (req) => {
    requirePermission(req, 'workspace:read');
    const members = await listTenantMembers(db, req.tenantCtx.tenantId);
    if (req.tenantCtx.role === 'client') {
      return { members: members.filter((m) => m.userId === req.tenantCtx.userId) };
    }
    return { members: hasPermission(req.tenantCtx.role, 'members:manage') ? members : members.map(m => ({ ...m, email: '' })) };
  });

  app.post('/api/members', async (req, reply) => {
    requirePermission(req, 'members:manage');
    const body = (req.body ?? {}) as {
      email?: string;
      name?: string;
      role?: string;
      temporaryPassword?: string;
      projectScoped?: boolean;
      projectIds?: string[];
    };
    if (!isRole(body.role)) throw httpError(400, 'role must be one of owner, admin, editor, analyst, viewer, client');
    if (!canGrantRole(req.tenantCtx.role, body.role)) throw httpError(403, `Your role cannot grant ${body.role}`);
    const [tenant] = await db.select().from(tenants).where(eq(tenants.id, req.tenantCtx.tenantId));
    if (tenant) {
      const ent = evaluateLicense(tenant.licenseTier, tenant.licenseKey);
      const existing = await listTenantMembers(db, req.tenantCtx.tenantId);
      if (existing.length >= ent.maxMembers) {
        throw httpError(
          403,
          `LICENSE_LIMIT_EXCEEDED: ${ent.tier} license allows up to ${ent.maxMembers} workspace members.`,
        );
      }
    }
    let user = await findUserByEmail(db, String(body.email ?? ''));
    if (!user) {
      if (!body.temporaryPassword) throw httpError(400, 'No account exists for this email; supply temporaryPassword to create one');
      user = await createUser(db, { email: String(body.email), name: String(body.name ?? body.email), password: body.temporaryPassword });
    }
    if (await getMembershipRole(db, req.tenantCtx.tenantId, user.id)) throw httpError(409, 'Already a member of this workspace');
    const projectScoped = body.role === 'client' ? true : Boolean(body.projectScoped || (body.projectIds && body.projectIds.length > 0));
    await upsertMembership(db, req.tenantCtx.tenantId, user.id, body.role, { projectScoped });
    if (Array.isArray(body.projectIds) && body.projectIds.length > 0) {
      const { upsertProjectMembership } = await import('@ownvero-rank/db');
      for (const pid of body.projectIds) {
        await upsertProjectMembership(db, {
          tenantId: req.tenantCtx.tenantId,
          projectId: pid,
          userId: user.id,
          role: body.role,
          grantedBy: req.tenantCtx.userId,
        });
      }
    }
    return reply.code(201).send({ member: { userId: user.id, email: user.email, role: body.role, projectScoped } });
  });

  app.patch('/api/members/:userId', async (req) => {
    requirePermission(req, 'members:manage');
    const { userId } = req.params as { userId: string };
    const body = (req.body ?? {}) as { role?: string; projectScoped?: boolean };
    if (!isRole(body.role)) throw httpError(400, 'Invalid role');
    const current = await getMembershipRole(db, req.tenantCtx.tenantId, userId);
    if (!current) throw httpError(404, 'Member not found');
    if (!canGrantRole(req.tenantCtx.role, body.role) || !canManageMember(req.tenantCtx.role, current)) {
      throw httpError(403, 'You cannot change a member at or above your own role');
    }
    await assertOwnerRemains(db, req.tenantCtx.tenantId, userId, body.role);
    const projectScoped = body.role === 'client' ? true : body.projectScoped;
    await upsertMembership(db, req.tenantCtx.tenantId, userId, body.role, projectScoped !== undefined ? { projectScoped } : undefined);
    return { member: { userId, role: body.role, projectScoped: projectScoped ?? false } };
  });

  app.delete('/api/members/:userId', async (req) => {
    requirePermission(req, 'members:manage');
    const { userId } = req.params as { userId: string };
    const current = await getMembershipRole(db, req.tenantCtx.tenantId, userId);
    if (!current) throw httpError(404, 'Member not found');
    if (!canManageMember(req.tenantCtx.role, current)) {
      throw httpError(403, 'You cannot remove a member at or above your own role');
    }
    await removeMembership(db, req.tenantCtx.tenantId, userId);
    return { removed: true };
  });
}
