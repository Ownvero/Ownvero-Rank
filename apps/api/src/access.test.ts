import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, DEMO_TENANT_ID as tenantId, seedDemoWorkspace, upsertMembership, type DatabaseHandle } from '@signal/db';
import { buildApiServer } from './app.js';

describe('Administrative controls and client access', () => {
  let db: DatabaseHandle;
  let app: FastifyInstance;
  let cookie: string;
  const password = crypto.randomBytes(24).toString('hex');
  const masterKey = crypto.randomBytes(32).toString('hex');
  const email = 'owner@access.example';
  const request = (method: 'POST' | 'DELETE' | 'GET', url: string, payload?: Record<string, unknown>, session = cookie, tenant = tenantId) =>
    app.inject({ method, url, payload, headers: { cookie: session, 'x-signal-tenant': tenant, 'x-requested-with': 'signal' } });
  const login = async (address: string) => {
    const res = await request('POST', '/api/auth/login', { email: address, password });
    expect(res.statusCode).toBe(200);
    return String(res.headers['set-cookie']).split(';')[0]!;
  };

  beforeAll(async () => {
    db = await createTestDatabase();
    await seedDemoWorkspace(db.db);
    app = await buildApiServer({ db: db.db, masterKey, onBootstrap: id => upsertMembership(db.db, tenantId, id, 'owner') });
    const res = await app.inject({ method: 'POST', url: '/api/auth/bootstrap', payload: {
      name: 'Owner', email, password, workspaceName: 'Internal testing',
    } });
    cookie = String(res.headers['set-cookie']).split(';')[0]!;
  });
  afterAll(async () => { await app.close(); await db.close(); });

  it('requires an exact, session-bound deletion approval and permits only one concurrent execution', async () => {
    const project = await request('POST', '/api/projects', { name: 'Disposable', primaryDomain: 'disposable.example' });
    expect(project.statusCode).toBe(201);
    const resourceId: string = project.json().project.id;
    const url = '/api/projects/' + resourceId;
    const approve = '/api/admin/deletion-approvals';
    const target = { resourceType: 'project', resourceId };
    expect((await request('DELETE', url)).statusCode).toBe(403);
    expect((await request('POST', approve, { ...target, password: 'incorrect' })).statusCode).toBe(401);
    const confirmed = await request('POST', approve, { ...target, password });
    expect(confirmed.statusCode).toBe(201);
    const { approvalToken } = confirmed.json();
    expect((await request('DELETE', '/api/projects/proj_demo_crm', { approvalToken })).statusCode).toBe(403);
    expect((await request('DELETE', url, { approvalToken }, await login(email))).statusCode).toBe(403);
    const attempts = await Promise.all([request('DELETE', url, { approvalToken }), request('DELETE', url, { approvalToken })]);
    expect(attempts.filter(r => r.statusCode === 200)).toHaveLength(1);
    expect((await request('GET', url + '/overview')).statusCode).toBe(404);
    const audit = await request('GET', '/api/audit-logs');
    expect(audit.body).toContain('deletion.approved');
    expect(audit.body).toContain('project.deleted');
    expect(audit.body).not.toContain(approvalToken);
  });

  it('requires both the matching tenant ID and a fresh approval even for owners', async () => {
    const tenant = (await request('POST', '/api/auth/workspaces', { name: 'Disposable' })).json().tenant.id;
    const body = { resourceId: tenant, resourceType: 'tenant', password };
    const approve = async () => (await request('POST', '/api/admin/deletion-approvals', body, cookie, tenant)).json().approvalToken;
    const erase = (token: string, confirmTenantId = tenant) => request('DELETE', '/api/admin/tenant', {
      confirmTenantId, approvalToken: token,
    }, cookie, tenant);
    const expired = await approve();
    await db.execRaw("UPDATE deletion_approvals SET expires_at = now() - interval '1 minute'");
    expect((await erase(expired)).statusCode).toBe(403);
    const fresh = await approve();
    expect((await erase(fresh, tenantId)).statusCode).toBe(400);
    expect((await erase(fresh)).statusCode).toBe(200);
    expect((await request('GET', '/api/projects', undefined, cookie, tenant)).statusCode).toBe(403);
  });
});
