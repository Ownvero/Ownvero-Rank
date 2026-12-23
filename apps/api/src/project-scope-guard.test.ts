import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { approvals, automationTasks, createTestDatabase, eq, jobs, reportTemplates, schedules, type DatabaseHandle } from '@ownvero-rank/db';
import { buildApiServer } from './app.js';

/** Resource-ID routes honour project scope for staff sessions and the API tokens they mint. */
describe('project scope on routes keyed by resource IDs', () => {
  let handle: DatabaseHandle;
  let app: FastifyInstance;
  let tenantId = '';
  let ownerCookie = '';
  let staffCookie = '';
  let staffToken = '';
  let ownerId = '';
  let projectA = '';
  let projectB = '';
  const hdr = (cookie: string) => ({ cookie, 'x-ownvero-rank-tenant': tenantId, 'x-requested-with': 'ownvero-rank' });
  const bearer = () => ({ authorization: `Bearer ${staffToken}` });
  const ids = (p: 'a' | 'b') => ({ approval: `apr_${p}`, job: `job_${p}`, schedule: `sch_${p}`, task: `tsk_${p}`, template: `tpl_${p}` });

  beforeAll(async () => {
    handle = await createTestDatabase();
    app = await buildApiServer({ db: handle.db, masterKey: crypto.randomBytes(32).toString('hex') });
    const boot = await app.inject({
      method: 'POST', url: '/api/auth/bootstrap',
      payload: { email: 'owner@scope.test', name: 'Owner', password: 'Owner-Password-2026!', workspaceName: 'Scope Agency' },
    });
    expect(boot.statusCode).toBe(201);
    ownerCookie = String(boot.headers['set-cookie']).split(';')[0]!;
    tenantId = boot.json().memberships[0].tenantId;
    ownerId = boot.json().user.id;
    for (const [name, domain] of [['Alpha', 'alpha.example'], ['Beta', 'beta.example']] as const) {
      const res = await app.inject({ method: 'POST', url: '/api/projects', headers: hdr(ownerCookie), payload: { name, primaryDomain: domain } });
      expect(res.statusCode).toBe(201);
      if (name === 'Alpha') projectA = res.json().project.id;
      else projectB = res.json().project.id;
    }
    const staff = await app.inject({
      method: 'POST', url: '/api/members', headers: hdr(ownerCookie),
      payload: { email: 'editor@scope.test', name: 'Scoped Editor', role: 'admin', temporaryPassword: 'Staff-Password-2026!', projectScoped: true, projectIds: [projectA] },
    });
    expect(staff.statusCode).toBe(201);
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'editor@scope.test', password: 'Staff-Password-2026!' } });
    staffCookie = String(login.headers['set-cookie']).split(';')[0]!;
    const tok = await app.inject({ method: 'POST', url: '/api/auth/tokens', headers: hdr(staffCookie), payload: { name: 'scoped token', role: 'editor' } });
    expect(tok.statusCode).toBe(201);
    staffToken = tok.json().token;

    for (const [p, projectId] of [['a', projectA], ['b', projectB]] as const) {
      const i = ids(p);
      await handle.db.insert(approvals).values({
        id: i.approval, tenantId, projectId, entityType: 'content_publish', entityId: `doc_${p}`, title: 'Publish', summary: 'Fixture', requestedBy: ownerId,
      });
      await handle.db.insert(jobs).values({ id: i.job, tenantId, projectId, type: 'visibility_probe', idempotencyKey: `idem_${p}`, payload: {} });
      await handle.db.insert(schedules).values({
        id: i.schedule, tenantId, projectId, type: 'visibility_probe', payload: {}, intervalMinutes: 1440, nextRunAt: new Date(Date.now() + 86400000), createdBy: ownerId,
      });
      await handle.db.insert(automationTasks).values({ id: i.task, tenantId, projectId, agentId: 'agent', title: 'Task', prompt: 'Fixture', requestedBy: ownerId });
      await handle.db.insert(reportTemplates).values({ id: i.template, tenantId, projectId, name: `Template ${p}`, createdBy: ownerId, sections: ['executive_kpis'] });
    }
    await handle.db.insert(reportTemplates).values({ id: 'tpl_workspace', tenantId, projectId: null, name: 'Workspace template', createdBy: ownerId, sections: ['executive_kpis'] });
  });

  afterAll(async () => {
    await app?.close();
    await handle?.close();
  });

  const crossProjectCalls = (p: 'a' | 'b') => {
    const i = ids(p);
    return [
      { method: 'POST' as const, url: `/api/approvals/${i.approval}/decide`, payload: { decision: 'rejected', notes: 'scope check' } },
      { method: 'POST' as const, url: `/api/jobs/${i.job}/cancel`, payload: {} },
      { method: 'PATCH' as const, url: `/api/schedules/${i.schedule}`, payload: { enabled: false } },
      { method: 'POST' as const, url: `/api/automation/tasks/${i.task}/cancel`, payload: {} },
      { method: 'DELETE' as const, url: `/api/report-templates/${i.template}` },
    ];
  };

  it('refuses another project\'s approvals, jobs, schedules, tasks and templates, and leaves them unchanged', async () => {
    for (const call of crossProjectCalls('b')) {
      const viaSession = await app.inject({ ...call, headers: hdr(staffCookie) });
      expect(viaSession.statusCode, `${call.method} ${call.url} (session)`).toBe(403);
      const viaToken = await app.inject({ ...call, headers: bearer() });
      expect(viaToken.statusCode, `${call.method} ${call.url} (token)`).toBe(403);
    }
    const [approval] = await handle.db.select().from(approvals).where(eq(approvals.id, 'apr_b'));
    expect(approval!.status).toBe('pending_approval');
    const [job] = await handle.db.select().from(jobs).where(eq(jobs.id, 'job_b'));
    expect(job!.status).not.toBe('cancelled');
    const [tpl] = await handle.db.select().from(reportTemplates).where(eq(reportTemplates.id, 'tpl_b'));
    expect(tpl).toBeDefined();
    // A workspace-wide template is outside every project scope.
    expect((await app.inject({ method: 'DELETE', url: '/api/report-templates/tpl_workspace', headers: hdr(staffCookie) })).statusCode).toBe(403);
  });

  it('still allows the same actions on the account\'s own project', async () => {
    for (const call of crossProjectCalls('a')) {
      const res = await app.inject({ ...call, headers: hdr(staffCookie) });
      expect(res.statusCode, `${call.method} ${call.url}`).not.toBe(403);
      expect(res.statusCode, `${call.method} ${call.url}`).toBeLessThan(500);
    }
  });

  it('refuses workspace-wide controls to project-scoped accounts but not to the owner', async () => {
    const tenantWide = [
      { method: 'GET' as const, url: '/api/audit-logs' },
      { method: 'GET' as const, url: '/api/secrets' },
      { method: 'POST' as const, url: '/api/projects', payload: { name: 'Gamma', primaryDomain: 'gamma.example' } },
      { method: 'POST' as const, url: '/api/members', payload: { email: 'x@scope.test', name: 'X', role: 'viewer', temporaryPassword: 'X-Password-2026!' } },
      { method: 'GET' as const, url: '/api/admin/governance' },
      { method: 'POST' as const, url: '/api/admin/emergency-suspend', payload: { reason: 'scope check' } },
      { method: 'PATCH' as const, url: '/api/tenant/branding', payload: { brandName: 'Hijack' } },
    ];
    for (const call of tenantWide) {
      const res = await app.inject({ ...call, headers: hdr(staffCookie) });
      expect(res.statusCode, `${call.method} ${call.url}`).toBe(403);
    }
    expect((await app.inject({ method: 'GET', url: '/api/audit-logs', headers: hdr(ownerCookie) })).statusCode).toBe(200);
    // Storing a credential is allowed only for the account's own project.
    const own = await app.inject({ method: 'POST', url: '/api/secrets', headers: hdr(staffCookie), payload: { provider: 'workforce_os', keyName: 'api_key', value: 'k'.repeat(40), projectId: projectA } });
    expect(own.statusCode).toBeLessThan(300);
    for (const projectId of [projectB, undefined]) {
      const other = await app.inject({ method: 'POST', url: '/api/secrets', headers: hdr(staffCookie), payload: { provider: 'workforce_os', keyName: 'api_key', value: 'k'.repeat(40), projectId } });
      expect(other.statusCode).toBe(403);
    }
  });
});
