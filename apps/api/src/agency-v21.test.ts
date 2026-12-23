import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestDatabase, type DatabaseHandle } from '@ownvero-rank/db';
import { buildApiServer } from './app.js';

describe('V2.1 Agency Reporting Templates & Cross-Project Workload Dashboard', () => {
  let handle: DatabaseHandle;
  let app: FastifyInstance;
  let ownerCookie: string;
  let tenantId: string;
  let projectAId: string;
  let projectBId: string;
  const masterKey = crypto.randomBytes(32).toString('hex');
  const hdr = (cookie = ownerCookie) => ({ cookie, 'x-ownvero-rank-tenant': tenantId, 'x-requested-with': 'ownvero-rank' });

  beforeAll(async () => {
    handle = await createTestDatabase();
    app = await buildApiServer({ db: handle.db, masterKey });
    const boot = await app.inject({
      method: 'POST',
      url: '/api/auth/bootstrap',
      payload: { email: 'agency@v21.test', name: 'Agency Owner', password: 'Strong-Password-2026!', workspaceName: 'Ownvero Agency' },
    });
    ownerCookie = String(boot.headers['set-cookie']).split(';')[0]!;
    tenantId = boot.json().memberships[0].tenantId;

    const pA = await app.inject({ method: 'POST', url: '/api/projects', headers: hdr(), payload: { name: 'Alpha', primaryDomain: 'alpha.example' } });
    const pB = await app.inject({ method: 'POST', url: '/api/projects', headers: hdr(), payload: { name: 'Beta', primaryDomain: 'beta.example' } });
    projectAId = pA.json().project.id;
    projectBId = pB.json().project.id;
  });

  afterAll(async () => {
    await app?.close();
    await handle?.close();
  });

  it('creates reusable report templates, generates branded HTML/PDF archives with custom commentary, and respects delivery status distinction', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/report-templates',
      headers: hdr(),
      payload: {
        name: 'Monthly Executive Brief',
        description: 'Core executive KPIs and commentary',
        sections: ['executive_kpis', 'top_opportunities', 'custom_note'],
        kpiMetrics: ['citation_rate', 'readiness_score', 'open_opportunities'],
        customNote: 'Focus Q1 engineering sprint on canonical fixes and AI citation clarity.',
      },
    });
    expect(created.statusCode).toBe(201);
    const templateId = created.json().template.id;

    // Generate HTML from template
    const genHtml = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/reports/generate-from-template`,
      headers: hdr(),
      payload: { templateId, format: 'html' },
    });
    expect(genHtml.statusCode).toBe(201);
    expect(genHtml.json().report.deliveryStatus).toBe('archived');
    const htmlDl = await app.inject({ method: 'GET', url: genHtml.json().downloadUrl, headers: hdr() });
    expect(htmlDl.statusCode).toBe(200);
    expect(htmlDl.body).toContain('Executive Commentary');
    expect(htmlDl.body).toContain('Focus Q1 engineering sprint');

    // Generate binary PDF from the same template
    const genPdf = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/reports/generate-from-template`,
      headers: hdr(),
      payload: { templateId, format: 'pdf' },
    });
    expect(genPdf.statusCode).toBe(201);
    const pdfDl = await app.inject({ method: 'GET', url: genPdf.json().downloadUrl, headers: hdr() });
    expect(pdfDl.statusCode).toBe(200);
    expect(pdfDl.rawPayload.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('returns cross-project agency workload filtered strictly by project-scoped membership', async () => {
    // Owner sees both Alpha and Beta
    const ownerWorkload = await app.inject({ method: 'GET', url: '/api/agency/workload', headers: hdr() });
    expect(ownerWorkload.statusCode).toBe(200);
    expect(ownerWorkload.json().projectCount).toBe(2);

    // Project-scoped analyst assigned ONLY to Alpha sees ONLY Alpha in /api/agency/workload
    const add = await app.inject({
      method: 'POST',
      url: '/api/members',
      headers: hdr(),
      payload: {
        email: 'scoped@v21.test',
        name: 'Scoped Analyst',
        role: 'analyst',
        temporaryPassword: 'Scoped-Password-2026!',
        projectScoped: true,
        projectIds: [projectAId],
      },
    });
    expect(add.statusCode).toBe(201);
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'scoped@v21.test', password: 'Scoped-Password-2026!' } });
    const scopedCookie = String(login.headers['set-cookie']).split(';')[0]!;

    const scopedWorkload = await app.inject({ method: 'GET', url: '/api/agency/workload', headers: hdr(scopedCookie) });
    expect(scopedWorkload.statusCode).toBe(200);
    expect(scopedWorkload.json().projectCount).toBe(1);
    expect(scopedWorkload.json().projects[0].projectId).toBe(projectAId);
    expect(scopedWorkload.json().projects.some((p: { projectId: string }) => p.projectId === projectBId)).toBe(false);
  });
});
