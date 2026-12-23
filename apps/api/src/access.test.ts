import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, DEMO_TENANT_ID as tenantId, seedDemoWorkspace, upsertMembership, type DatabaseHandle } from '@ownvero-rank/db';
import { DurableJobQueue } from '@ownvero-rank/jobs';
import { buildApiServer } from './app.js';

describe('Administrative controls and client access', () => {
  let db: DatabaseHandle;
  let app: FastifyInstance;
  let cookie: string;
  const password = crypto.randomBytes(24).toString('hex');
  const masterKey = crypto.randomBytes(32).toString('hex');
  const email = 'owner@access.example';
  const request = (method: 'POST' | 'DELETE' | 'GET', url: string, payload?: Record<string, unknown>, session = cookie, tenant = tenantId) =>
    app.inject({ method, url, payload, headers: { cookie: session, 'x-ownvero-rank-tenant': tenant, 'x-requested-with': 'ownvero-rank' } });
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

  it('preserves a failed provider charge until owner review before project or workspace erasure', async ({ onTestFinished }) => {
    const tenant = (await request('POST', '/api/auth/workspaces', { name: 'Billing' })).json().tenant.id;
    // Keep the five-per-minute approval limit independent of the other tests.
    const server = await buildApiServer({ db: db.db, masterKey });
    onTestFinished(async () => { await server.close(); });
    const headers = { cookie, 'x-ownvero-rank-tenant': tenant, 'x-requested-with': 'ownvero-rank' };
    const post = (url: string, payload: Record<string, unknown>) => server.inject({ method: 'POST', url, headers, payload });
    const project = async (name: string) => (await post('/api/projects', {
      name, primaryDomain: name + '.example', monthlyBudgetCents: 100,
    })).json().project.id;
    const projectId = await project('pending');
    const sibling = await project('unaffected');
    const approve = async (resourceId: string) => (await post('/api/admin/deletion-approvals', {
      resourceType: resourceId === tenant ? 'tenant' : 'project', resourceId, password,
    })).json().approvalToken;
    const erase = (id: string, approvalToken: string) =>
      server.inject({ method: 'DELETE', url: id === tenant ? '/api/admin/tenant' : '/api/projects/' + id,
        headers, payload: { confirmTenantId: tenant, approvalToken } });

    const queue = new DurableJobQueue(db.db);
    const { job } = await queue.enqueue({
      tenantId: tenant, projectId, type: 'visibility_probe', payload: {}, idempotencyKey: 'review', estimatedCostCents: 10,
    });
    const claim = await queue.claimById(job.id, 'test-worker');
    expect(await queue.beginCharge(claim!)).toBe(true);
    const projectApproval = await approve(projectId);
    const tenantApproval = await approve(tenant);
    expect((await erase(projectId, projectApproval)).statusCode).toBe(409);
    await queue.fail(job.id, 'Uncertain charge', { workerId: 'test-worker' });
    expect((await erase(sibling, await approve(sibling))).statusCode).toBe(200);
    expect((await erase(projectId, projectApproval)).statusCode).toBe(409);
    expect((await erase(tenant, tenantApproval)).statusCode).toBe(409);

    const review = '/api/projects/' + projectId + '/billing/reviews';
    const holds = await server.inject({ method: 'GET', url: review, headers });
    expect(holds.json().reviews).toMatchObject([{ id: job.id, reservedCents: 10 }]);
    expect((await post(review + '/' + job.id, { actualCostCents: 2, reference: 'invoice-01' })).statusCode).toBe(200);
    expect((await erase(projectId, projectApproval)).statusCode).toBe(200);
    expect((await erase(tenant, tenantApproval)).statusCode).toBe(200);
  });

  it('authenticates JSON exports, rejects checksum-only edits and encrypted envelopes under a different key', async () => {
    const backup = '/api/admin/backup';
    const restore = '/api/admin/restore';
    const plain = (await request('GET', backup)).json();
    expect((await request('POST', restore, plain)).statusCode).toBe(200);
    plain.data.projects[0].name = 'Changed';
    plain.sha256 = crypto.createHash('sha256').update(JSON.stringify(plain.data)).digest('hex');
    expect((await request('POST', restore, plain)).statusCode).toBe(400);
    const encrypted = await request('GET', backup + '?format=encrypted');
    expect(encrypted.headers['cache-control']).toContain('no-store');
    expect(encrypted.body).not.toContain('harbourline.example');
    const sealed = encrypted.json();
    expect((await request('POST', restore, sealed)).statusCode).toBe(200);
    const wrongKey = await buildApiServer({ db: db.db, masterKey: crypto.randomBytes(32).toString('hex') });
    try {
      const response = await wrongKey.inject({
        method: 'POST', url: restore, headers: { cookie, 'x-ownvero-rank-tenant': tenantId, 'x-requested-with': 'ownvero-rank' }, payload: sealed,
      });
      expect(response.statusCode).toBe(400);
      expect(response.body).not.toContain('harbourline');
    } finally { await wrongKey.close(); }
    sealed.authTag = sealed.authTag.slice(0, 8);
    expect((await request('POST', restore, sealed)).statusCode).toBe(400);
  });

  it('supports encrypted snapshots above the global body cap and refuses non-restorable sizes', async () => {
    const addReports = async (first: number, last: number) => {
      await db.execRaw(`INSERT INTO generated_reports(id, tenant_id, report_type, format, title, created_by, payload_text)
        SELECT 'report-size-' || n, 'tenant_demo', 'executive', 'html', 'Report', 'owner', repeat('x', 262144)
        FROM generate_series(${first}, ${last}) n`);
    };
    await addReports(1, 8);
    try {
      const snapshot = await request('GET', '/api/admin/backup?format=encrypted');
      expect(snapshot.statusCode).toBe(200);
      expect(snapshot.body.length).toBeGreaterThan(2 * 1024 * 1024);
      expect((await request('POST', '/api/admin/restore', snapshot.json())).statusCode).toBe(200);
      await addReports(9, 68);
      expect((await request('GET', '/api/admin/backup')).statusCode).toBe(413);
    } finally {
      await db.execRaw("DELETE FROM generated_reports WHERE id LIKE 'report-size-%'");
    }
  });

  it('limits each client code to a single aggregate report and honours revocation and expiry', async () => {
    const url = '/api/projects/proj_demo_drainage/client-grants';
    const client = '/api/client/report';
    const issue = async (path: string) => {
      const response = await request('POST', path, { label: 'Account team', days: 7 });
      expect(response.statusCode).toBe(201);
      expect(response.headers['cache-control']).toContain('no-store');
      return response.json() as { id: string; code: string };
    };
    const first = await issue(url);
    const second = await issue('/api/projects/proj_demo_crm/client-grants');
    const read = (code: string, path = client, method: 'GET' | 'POST' = 'GET') =>
      app.inject({ method, url: path, headers: { authorization: 'Bearer ' + code } });
    const report = await read(first.code);
    expect(report.statusCode).toBe(200);
    expect(report.headers['cache-control']).toContain('no-store');
    expect(report.json()).toMatchObject({
      domain: 'harbourline.example', source: 'demo_seed',
      current: { observations: 5, mentions: 3, citations: 3, conversions: 2, pages: 2 },
    });
    expect(report.body).not.toMatch(/ledgerly|approval|monthlySpend|rawResponseText|conversionValue|projectId|revenueEvents|externalRef/i);
    expect((await read(second.code)).body).not.toContain('harbourline.example');
    for (const path of ['/api/projects', '/api/portfolio', '/api/admin/backup', '/api/projects/proj_demo_crm/overview',
      '/api/projects/proj_demo_drainage/jobs', '/api/reports/report/download', '/api/auth/me', url]) {
      expect((await read(first.code, path)).statusCode).toBe(401);
    }
    expect((await read(first.code, '/api/projects', 'POST')).statusCode).toBe(401);
    expect((await request('GET', url)).body).not.toContain(first.code);
    expect((await request('DELETE', url + '/' + second.id)).statusCode).toBe(404);
    expect((await request('DELETE', url + '/' + first.id)).statusCode).toBe(200);
    expect((await read(first.code)).statusCode).toBe(401);
    expect((await read(second.code)).statusCode).toBe(200);
    await db.execRaw("UPDATE client_grants SET expires_at = now() - interval '1 minute'");
    expect((await read(second.code)).statusCode).toBe(401);
  });

  it('restricts staff details, approval evidence, raw answers and connector config for a read-only account', async () => {
    const { createUser, publishConnectors } = await import('@ownvero-rank/db');
    const viewer = await createUser(db.db, { email: 'viewer@access.example', name: 'Staff', password });
    await upsertMembership(db.db, tenantId, viewer.id, 'viewer');
    const staff = await login(viewer.email);
    const projectId = 'proj_demo_drainage';
    const path = '/api/projects/' + projectId;
    await db.db.insert(publishConnectors).values({
      id: 'private-cms', projectId, tenantId, name: 'Publishing', kind: 'wordpress',
      config: { siteUrl: 'https://private.example' },
    });
    const token = await request('POST', '/api/auth/tokens', { name: 'Private automation' });
    const view = await request('GET', path + '/overview', undefined, staff);
    expect(view.statusCode).toBe(200);
    expect(view.json().approvals[0]).toMatchObject({ beforeSnapshot: null, afterSnapshot: null });
    expect(view.json().observations[0]).toMatchObject({ rawResponseText: '', rawResponseRestricted: true });
    expect(view.json().revenueEvents[0].externalRef).toBeNull();
    expect(view.body).not.toContain('private.example');
    const original = (await request('GET', path + '/overview')).json();
    expect(original.observations[0].rawResponseText).toBeTruthy();
    expect(original.approvals[0].afterSnapshot).toBeTruthy();
    expect((await request('GET', '/api/members', undefined, staff)).body).not.toContain(email);
    expect((await request('GET', '/api/auth/tokens', undefined, staff)).body).not.toContain('Private automation');
    expect((await request('POST', path + '/client-grants', { label: 'Private', days: 2 }, staff)).statusCode).toBe(403);
    const dataset = { format: 'csv', dataset: 'revenue' };
    const generate = path + '/reports/generate';
    const raw = (await request('POST', generate, dataset)).json();
    expect(raw.payloadText).toContain('OVL-2026-4102');
    const safe = (await request('POST', generate, dataset, staff)).json();
    expect(safe.payloadText).not.toContain('OVL-2026-4102');
    expect((await request('GET', raw.downloadUrl, undefined, staff)).statusCode).toBe(404);
    expect((await request('GET', safe.downloadUrl, undefined, staff)).statusCode).toBe(200);
    expect((await request('GET', path + '/reports', undefined, staff)).body).not.toContain(raw.report.id);
    const headers = { authorization: 'Bearer ' + token.json().token };
    expect((await app.inject({ method: 'POST', url: path + '/client-grants', headers })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/admin/deletion-approvals', headers,
      payload: { resourceType: 'project', resourceId: projectId, password } })).statusCode).toBe(403);
  });
});
