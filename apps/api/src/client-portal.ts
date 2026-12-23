import crypto from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { auditLogs, hashToken, sql, type OwnveroRankDb } from '@ownvero-rank/db';
import type { PeriodMetrics } from '@ownvero-rank/contracts';
import { httpError, requirePermission } from './auth.js';
import { readPortfolio } from './portfolio.js';

function manager(req: FastifyRequest) {
  requirePermission(req, 'members:manage');
  if (req.authKind !== 'session') throw httpError(403, 'Sign in to manage client access.');
  return { ...req.tenantCtx, ...(req.params as { projectId: string }) };
}

// Explicit allowlist. Extending portfolio fields must never expand the scope of a shared report.
function reportPeriod(metrics: PeriodMetrics) {
  const { observations, mentions, citations, recommendations, pages, readiness, events, conversions, lastEvidence } = metrics;
  return { observations, mentions, citations, recommendations, pages, readiness, events, conversions, lastEvidence };
}

export function registerClientPortal(app: FastifyInstance, db: OwnveroRankDb) {
  const path = '/api/projects/:projectId/client-grants';
  app.post(path, { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { tenantId, projectId, userId } = manager(req);
    const { label, days } = (req.body ?? {}) as { label?: string; days?: number };
    if (typeof label !== 'string' || !label.trim() || label.length > 80 ||
        typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > 30) {
      throw httpError(400, 'Enter a label up to 80 characters and an expiry from 1 to 30 days.');
    }
    const code = 'sig_client_' + crypto.randomBytes(32).toString('base64url');
    const id = 'grant_' + crypto.randomUUID();
    const grant = await db.transaction(async tx => {
      const created = await tx.execute(sql`
        INSERT INTO client_grants(id, token_hash, membership_id, tenant_id, project_id, label, expires_at)
        SELECT ${id}, ${hashToken(code)}, m.id, p.tenant_id, p.id, ${label.trim()}, now() + ${days}::int * interval '1 day'
        FROM projects p JOIN memberships m ON m.tenant_id=p.tenant_id
        WHERE p.tenant_id=${tenantId} AND p.id=${projectId} AND m.user_id=${userId} AND m.role IN ('owner', 'admin')
        RETURNING id, label, expires_at AS "expiresAt"`);
      if (!created.rows.length) throw httpError(404, 'Project unavailable');
      await tx.insert(auditLogs).values({
        id: 'aud_' + crypto.randomUUID(), tenantId, actorId: userId, action: 'client.access_granted',
        resourceType: 'client_grant', resourceId: id, metadata: { projectId, days },
      });
      return created.rows[0];
    });
    return reply.header('cache-control', 'private, no-store').code(201).send({ ...grant, code });
  });

  app.get(path, async (req, reply) => {
    const { tenantId, projectId } = manager(req);
    const result = await db.execute(sql`
      SELECT id, label, expires_at AS "expiresAt", last_viewed_at AS "lastViewedAt"
      FROM client_grants WHERE tenant_id=${tenantId} AND project_id=${projectId}
        AND expires_at > now() AND revoked_at IS NULL ORDER BY created_at DESC`);
    return reply.header('cache-control', 'private, no-store').send({ grants: result.rows });
  });

  app.delete(path + '/:id', async req => {
    const { tenantId, projectId, userId } = manager(req);
    const { id } = req.params as { id: string };
    return db.transaction(async tx => {
      const revoked = await tx.execute(sql`
        UPDATE client_grants SET revoked_at=now() WHERE tenant_id=${tenantId}
          AND project_id=${projectId} AND id=${id} AND revoked_at IS NULL RETURNING id`);
      if (!revoked.rows.length) throw httpError(404, 'Grant unavailable');
      await tx.insert(auditLogs).values({
        id: 'aud_' + crypto.randomUUID(), tenantId, actorId: userId, action: 'client.access_revoked',
        resourceType: 'client_grant', resourceId: id, metadata: { projectId },
      });
      return { revoked: true };
    });
  });

  // No account or tenant selector. The grant is the sole authority for this read.
  app.get('/api/client/report', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    reply.header('cache-control', 'private, no-store');
    const denied = () => httpError(401, 'Client code is invalid, expired or revoked.');
    const code = /^Bearer (sig_client_[\w-]{43})$/.exec(req.headers.authorization ?? '')?.[1];
    if (!code) throw denied();
    return db.transaction(async tx => {
      const grant = await tx.execute(sql`
        UPDATE client_grants g SET last_viewed_at=now()
        FROM memberships m JOIN users u ON u.id=m.user_id
          JOIN tenants t ON t.id=m.tenant_id JOIN projects p ON p.tenant_id=t.id
        WHERE g.token_hash=${hashToken(code)} AND g.expires_at>now() AND g.revoked_at IS NULL
          AND m.id=g.membership_id AND m.tenant_id=g.tenant_id AND m.role IN ('owner', 'admin')
          AND u.disabled_at IS NULL AND p.id=g.project_id
        RETURNING g.tenant_id, g.project_id, g.expires_at AS "expiresAt", p.name, p.primary_domain AS domain,
          t.white_label_brand->>'brandName' AS brand, t.white_label_brand->>'reportFooter' AS footer`);
      const scope = grant.rows[0];
      if (!scope) throw denied();
      const portfolio = await readPortfolio(tx, String(scope.tenant_id), '30d', undefined, new Date(), String(scope.project_id));
      const project = portfolio.projects[0];
      if (!project || !project.previous || project.projectId !== scope.project_id) throw denied();
      return {
        name: scope.name, domain: scope.domain, brand: scope.brand, footer: scope.footer,
        asOf: portfolio.asOf, source: project.source, expiresAt: scope.expiresAt,
        current: reportPeriod(project.current), previous: reportPeriod(project.previous),
      };
    });
  });
}
