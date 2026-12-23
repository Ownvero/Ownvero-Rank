import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestDatabase, type DatabaseHandle } from '@ownvero-rank/db';
import { DurableJobQueue } from '@ownvero-rank/jobs';
import { buildApiServer } from './app.js';
import { runClaimedJob } from './job-runtime.js';

describe('V2.1 Governance: project-scoped staff & clients, emergency suspension, dual approval', () => {
  let handle: DatabaseHandle;
  let app: FastifyInstance;
  let tenantId: string;
  let ownerCookie: string;
  let adminCookie: string;
  let projectAId: string;
  let projectBId: string;
  let reportAId: string;
  let reportBId: string;
  const ownerPassword = 'Owner-Password-2026!';
  const adminPassword = 'Admin-Password-2026!';
  const staffPassword = 'Staff-Password-2026!';
  const clientPassword = 'Client-Password-2026!';
  const masterKey = crypto.randomBytes(32).toString('hex');

  const hdr = (cookie: string) => ({
    cookie,
    'x-ownvero-rank-tenant': tenantId,
    'x-requested-with': 'ownvero-rank',
  });

  beforeAll(async () => {
    handle = await createTestDatabase();
    app = await buildApiServer({ db: handle.db, masterKey });

    const boot = await app.inject({
      method: 'POST',
      url: '/api/auth/bootstrap',
      payload: {
        email: 'owner@gov.test',
        name: 'Primary Owner',
        password: ownerPassword,
        workspaceName: 'Agency Governance',
      },
    });
    expect(boot.statusCode).toBe(201);
    ownerCookie = String(boot.headers['set-cookie']).split(';')[0]!;
    tenantId = boot.json().memberships[0].tenantId;

    // Create Admin B for dual-approval tests
    const addAdmin = await app.inject({
      method: 'POST',
      url: '/api/members',
      headers: hdr(ownerCookie),
      payload: { email: 'admin@gov.test', name: 'Second Admin', role: 'admin', temporaryPassword: adminPassword },
    });
    expect(addAdmin.statusCode).toBe(201);
    const adminLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@gov.test', password: adminPassword },
    });
    adminCookie = String(adminLogin.headers['set-cookie']).split(';')[0]!;

    // Create two projects
    const pA = await app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: hdr(ownerCookie),
      payload: { name: 'Client Alpha', primaryDomain: 'alpha.example' },
    });
    expect(pA.statusCode).toBe(201);
    projectAId = pA.json().project.id;

    const pB = await app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: hdr(ownerCookie),
      payload: { name: 'Client Beta', primaryDomain: 'beta.example' },
    });
    expect(pB.statusCode).toBe(201);
    projectBId = pB.json().project.id;

    // Generate reports for both projects
    const rA = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/reports/generate`,
      headers: hdr(ownerCookie),
      payload: { format: 'html', dataset: 'executive' },
    });
    expect(rA.statusCode).toBe(201);
    reportAId = rA.json().report.id;

    const rB = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectBId}/reports/generate`,
      headers: hdr(ownerCookie),
      payload: { format: 'html', dataset: 'executive' },
    });
    expect(rB.statusCode).toBe(201);
    reportBId = rB.json().report.id;
  });

  afterAll(async () => {
    await app?.close();
    await handle?.close();
  });

  it('isolates project-scoped staff and named client accounts across API, portfolio, reports, and API tokens', async () => {
    // 1. Create a project-scoped editor assigned ONLY to Project A
    const addStaff = await app.inject({
      method: 'POST',
      url: '/api/members',
      headers: hdr(ownerCookie),
      payload: {
        email: 'editor-a@gov.test',
        name: 'Alpha Editor',
        role: 'editor',
        temporaryPassword: staffPassword,
        projectScoped: true,
        projectIds: [projectAId],
      },
    });
    expect(addStaff.statusCode).toBe(201);
    const staffUserId = addStaff.json().member.userId;

    const staffLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'editor-a@gov.test', password: staffPassword },
    });
    const staffCookie = String(staffLogin.headers['set-cookie']).split(';')[0]!;

    // Staff sees ONLY Project A in /api/projects and /api/portfolio
    const staffProjects = await app.inject({ method: 'GET', url: '/api/projects', headers: hdr(staffCookie) });
    expect(staffProjects.json().projects.map((p: { id: string }) => p.id)).toEqual([projectAId]);

    const staffPortfolio = await app.inject({ method: 'GET', url: '/api/portfolio', headers: hdr(staffCookie) });
    expect(staffPortfolio.json().projects.map((p: { projectId: string }) => p.projectId)).toEqual([projectAId]);

    // Staff can read Project A overview & download Report A
    expect((await app.inject({ method: 'GET', url: `/api/projects/${projectAId}/overview`, headers: hdr(staffCookie) })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/api/reports/${reportAId}/download`, headers: hdr(staffCookie) })).statusCode).toBe(200);

    // Staff is DENIED Project B overview, pages, and Report B download
    expect((await app.inject({ method: 'GET', url: `/api/projects/${projectBId}/overview`, headers: hdr(staffCookie) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: `/api/projects/${projectBId}/pages`, headers: hdr(staffCookie) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: `/api/reports/${reportBId}/download`, headers: hdr(staffCookie) })).statusCode).toBe(403);

    // Programmatic API token minted by project-scoped staff inherits identical isolation
    const tokRes = await app.inject({
      method: 'POST',
      url: '/api/auth/tokens',
      headers: hdr(staffCookie),
      payload: { name: 'Alpha CI Token', role: 'editor' },
    });
    expect(tokRes.statusCode).toBe(201);
    const token = tokRes.json().token as string;
    expect((await app.inject({ method: 'GET', url: `/api/projects/${projectAId}/overview`, headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/api/projects/${projectBId}/overview`, headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(403);

    // 2. Named client account bound to Project A is read-only and hides staff directory
    const addClient = await app.inject({
      method: 'POST',
      url: '/api/members',
      headers: hdr(ownerCookie),
      payload: {
        email: 'client-a@gov.test',
        name: 'Alpha Stakeholder',
        role: 'client',
        temporaryPassword: clientPassword,
        projectIds: [projectAId],
      },
    });
    expect(addClient.statusCode).toBe(201);
    const clientLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'client-a@gov.test', password: clientPassword },
    });
    const clientCookie = String(clientLogin.headers['set-cookie']).split(';')[0]!;

    expect((await app.inject({ method: 'GET', url: `/api/projects/${projectAId}/overview`, headers: hdr(clientCookie) })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/api/projects/${projectBId}/overview`, headers: hdr(clientCookie) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/api/projects/${projectAId}/keywords`, headers: hdr(clientCookie), payload: { term: 'blocked' } })).statusCode).toBe(403);

    const clientMembers = await app.inject({ method: 'GET', url: '/api/members', headers: hdr(clientCookie) });
    expect(clientMembers.json().members).toHaveLength(1);
    expect(clientMembers.json().members[0].email).toBe('client-a@gov.test');

    // 3. Revoking staff project grant takes effect immediately on the next request
    const revoke = await app.inject({
      method: 'DELETE',
      url: `/api/auth/project-memberships/${projectAId}/${staffUserId}`,
      headers: hdr(ownerCookie),
    });
    expect(revoke.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/api/projects/${projectAId}/overview`, headers: hdr(staffCookie) })).statusCode).toBe(403);
  });

  it('enforces global emergency suspension across API dispatch, schedules, and background workers', async () => {
    // Create a schedule and enqueue a job
    const sched = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/schedules`,
      headers: hdr(ownerCookie),
      payload: { type: 'report_generate', intervalMinutes: 1440, payload: {} },
    });
    expect(sched.statusCode).toBe(201);

    const queue = new DurableJobQueue(handle.db);
    const { job } = await queue.enqueue({
      tenantId,
      projectId: projectAId,
      type: 'report_generate',
      idempotencyKey: `suspend-test-${Date.now()}`,
      payload: {},
      estimatedCostCents: 0,
    });

    // Trigger emergency suspension
    const susp = await app.inject({
      method: 'POST',
      url: '/api/admin/emergency-suspend',
      headers: hdr(ownerCookie),
      payload: { reason: 'Investigating unexpected third-party provider spend', cancelQueuedJobs: false },
    });
    expect(susp.statusCode).toBe(200);
    expect(susp.json().emergencySuspended).toBe(true);
    expect(susp.json().pausedSchedules).toBeGreaterThanOrEqual(1);

    // API dispatches fail closed with HTTP 423 Locked
    const blockedCrawl = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/crawls`,
      headers: hdr(ownerCookie),
      payload: { seedUrl: 'https://alpha.example', maxPages: 5 },
    });
    expect(blockedCrawl.statusCode).toBe(423);
    expect(blockedCrawl.json().error).toContain('TENANT_SUSPENDED');

    // Worker refuses to execute claimed job for suspended tenant
    const claimed = await queue.claimById(job.id, 'worker-suspend-test', 60_000);
    expect(claimed).not.toBeNull();
    const settled = await runClaimedJob(handle.db, queue, masterKey, claimed!, 'worker-suspend-test');
    expect(settled?.status).toBe('failed');
    expect(settled?.errorMessage).toContain('TENANT_SUSPENDED');

    // Admin cannot resume (owner only)
    const adminResume = await app.inject({
      method: 'POST',
      url: '/api/admin/emergency-resume',
      headers: hdr(adminCookie),
      payload: { note: 'Attempt by admin' },
    });
    expect(adminResume.statusCode).toBe(403);

    // Owner resumes operations cleanly
    const resume = await app.inject({
      method: 'POST',
      url: '/api/admin/emergency-resume',
      headers: hdr(ownerCookie),
      payload: { note: 'Reconciled provider invoices and verified caps' },
    });
    expect(resume.statusCode).toBe(200);
    expect(resume.json().emergencySuspended).toBe(false);
  });

  it('enforces dual-approval separation of duties when requireDualApproval is enabled', async () => {
    const pTemp = await app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: hdr(ownerCookie),
      payload: { name: 'Dual Approval Project', primaryDomain: 'dual.example' },
    });
    const tempId = pTemp.json().project.id;

    // Enable dual-approval policy
    const enable = await app.inject({
      method: 'PATCH',
      url: '/api/admin/governance',
      headers: hdr(ownerCookie),
      payload: { requireDualApproval: true },
    });
    expect(enable.statusCode).toBe(200);
    expect(enable.json().requireDualApproval).toBe(true);

    // Owner requests deletion approval
    const appr = await app.inject({
      method: 'POST',
      url: '/api/admin/deletion-approvals',
      headers: hdr(ownerCookie),
      payload: { resourceType: 'project', resourceId: tempId, password: ownerPassword },
    });
    expect(appr.statusCode).toBe(201);
    const approvalToken = appr.json().approvalToken as string;

    // Executing alone fails with 409 DUAL_APPROVAL_REQUIRED without consuming token
    const solo = await app.inject({
      method: 'DELETE',
      url: `/api/projects/${tempId}`,
      headers: hdr(ownerCookie),
      payload: { approvalToken },
    });
    expect(solo.statusCode).toBe(409);
    expect(solo.json().error).toContain('DUAL_APPROVAL_REQUIRED');

    // Owner cannot self-cosign
    const selfCosign = await app.inject({
      method: 'POST',
      url: '/api/admin/deletion-approvals/cosign',
      headers: hdr(ownerCookie),
      payload: { approvalToken, password: ownerPassword },
    });
    expect(selfCosign.statusCode).toBe(409);
    expect(selfCosign.json().error).toContain('SEPARATION_OF_DUTIES');

    // Second distinct authorised admin cosigns
    const cosign = await app.inject({
      method: 'POST',
      url: '/api/admin/deletion-approvals/cosign',
      headers: hdr(adminCookie),
      payload: { approvalToken, password: adminPassword },
    });
    expect(cosign.statusCode).toBe(200);
    expect(cosign.json().cosigned).toBe(true);

    // Now Owner executes deletion cleanly
    const del = await app.inject({
      method: 'DELETE',
      url: `/api/projects/${tempId}`,
      headers: hdr(ownerCookie),
      payload: { approvalToken },
    });
    expect(del.statusCode).toBe(200);
    expect(del.json().deleted).toBe(true);
  });
});
