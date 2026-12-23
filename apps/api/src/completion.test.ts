import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  createTestDatabase,
  createTenant,
  createUser,
  DEMO_TENANT_ID,
  seedDemoWorkspace,
  upsertMembership,
  type DatabaseHandle,
} from '@ownvero-rank/db';
import { buildApiServer } from './app.js';

const MASTER_KEY = crypto.randomBytes(48).toString('base64');
const PASSWORD = 'completion-test-password-123';

describe('@ownvero-rank/api completion endpoints', () => {
  let dbHandle: DatabaseHandle;
  let app: FastifyInstance;
  let tenantId: string;
  let projectId: string;
  let ownerCookie: string;
  let viewerCookie: string;

  const owner = (extra: Record<string, string> = {}) => ({
    cookie: ownerCookie,
    'x-requested-with': 'ownvero-rank',
    'x-ownvero-rank-tenant': tenantId,
    ...extra,
  });

  beforeAll(async () => {
    dbHandle = await createTestDatabase();
    const seeded = await seedDemoWorkspace(dbHandle.db);
    tenantId = seeded.tenantId;
    projectId = seeded.projectIds.drainage;
    app = await buildApiServer({
      db: dbHandle.db,
      masterKey: MASTER_KEY,
      onBootstrap: (userId) => upsertMembership(dbHandle.db, DEMO_TENANT_ID, userId, 'owner'),
    });

    const boot = await app.inject({
      method: 'POST',
      url: '/api/auth/bootstrap',
      payload: { email: 'owner@completion.test', name: 'Owner', password: PASSWORD, workspaceName: 'Agency' },
    });
    expect(boot.statusCode).toBe(201);
    ownerCookie = String(boot.headers['set-cookie']).split(';')[0]!;

    const viewer = await createUser(dbHandle.db, { email: 'viewer@completion.test', name: 'Viewer', password: PASSWORD });
    await upsertMembership(dbHandle.db, tenantId, viewer.id, 'viewer');
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'viewer@completion.test', password: PASSWORD },
    });
    expect(loginRes.statusCode).toBe(200);
    viewerCookie = String(loginRes.headers['set-cookie']).split(';')[0]!;
  });

  afterAll(async () => {
    await app.close();
    await dbHandle.close();
  });

  it('reports integration status across all 14 providers and reflects stored vault secrets', async () => {
    const before = await app.inject({ method: 'GET', url: '/api/integrations/status', headers: owner() });
    expect(before.statusCode).toBe(200);
    expect(before.json().integrations.length).toBe(14);
    expect(before.json().integrations.some((i: { provider: string }) => i.provider === 'ownvero_crm')).toBe(true);
    expect(before.json().integrations.find((i: { provider: string }) => i.provider === 'dataforseo').configured).toBe(false);

    const store = await app.inject({
      method: 'POST',
      url: '/api/secrets',
      headers: owner(),
      payload: { provider: 'openai', keyName: 'api_key', value: 'sk-test-1234567890' },
    });
    expect(store.statusCode).toBe(201);

    const after = await app.inject({ method: 'GET', url: '/api/integrations/status', headers: owner() });
    expect(after.json().integrations.find((i: { provider: string }) => i.provider === 'openai').configured).toBe(true);
  });

  it('imports keywords & backlinks via RFC-4180 CSV while keeping unknown metrics strictly NULL', async () => {
    const kwCsv = 'term,cluster,monthly_volume,difficulty,rank\n"cctv drain survey kent","Drainage",320,24,7\n"emergency drain unblocking","Drainage",,,';
    const kwRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/import/csv`,
      headers: owner(),
      payload: { kind: 'keywords', csv: kwCsv },
    });
    expect(kwRes.statusCode).toBe(201);
    expect(kwRes.json().imported).toBe(2);

    const blCsv = 'source_url,target_url,anchor,domain_rank,dofollow\nhttps://kent-chamber.org.uk/directory,https://harbourlinedrainage.co.uk/,Harbourline Drainage,52,true';
    const blRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/import/csv`,
      headers: owner(),
      payload: { kind: 'backlinks', csv: blCsv },
    });
    expect(blRes.statusCode).toBe(201);
    expect(blRes.json().imported).toBe(1);

    const summary = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/research/summary`, headers: owner() });
    expect(summary.statusCode).toBe(200);
    expect(summary.json().backlinks.length).toBeGreaterThanOrEqual(1);

    // Verify unknown volume stayed NULL (not fabricated)
    const overview = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/overview`, headers: owner() });
    const unknownKw = overview.json().keywords.find((k: { term: string }) => k.term === 'emergency drain unblocking');
    expect(unknownKw).toBeDefined();
    expect(unknownKw.monthlyVolume).toBeNull();
    expect(unknownKw.currentRank).toBeNull();
    expect(unknownKw.dataOrigin).toBe('imported');
  });

  it('returns honest 424 PROVIDER_UNAVAILABLE for DataForSEO/GSC when credentials are absent', async () => {
    const kwRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/research/keywords`,
      headers: owner(),
      payload: { seed: 'drain survey' },
    });
    expect(kwRes.statusCode).toBe(424);
    expect(kwRes.json().code).toBe('PROVIDER_UNAVAILABLE');

    const gscRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/integrations/first-party/sync`,
      headers: owner(),
      payload: { provider: 'gsc' },
    });
    expect(gscRes.statusCode).toBe(424);
    expect(gscRes.json().code).toBe('PROVIDER_UNAVAILABLE');
  });

  it('ingests AI crawler logs, manages prompts, and auto-generates evidence-backed opportunities', async () => {
    const rawLogs = [
      '203.0.113.10 - - [27/Nov/2026:10:00:00 +0000] "GET /services/cctv-drain-survey HTTP/1.1" 200 1520 "-" "Mozilla/5.0 (compatible; OAI-SearchBot/1.0)"',
      '203.0.113.12 - - [27/Nov/2026:10:01:00 +0000] "GET /private?token=ignored HTTP/1.1" 503 60 "-" "OAI-SearchBot"',
      '203.0.113.11 - - [27/Nov/2026:10:01:00 +0000] "GET /pricing HTTP/1.1" 200 1840 "https://chatgpt.com/" "Mozilla/5.0"',
    ].join('\n');

    const ingest = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/crawler-logs/ingest`,
      headers: owner(),
      payload: { rawLogs },
    });
    expect(ingest.statusCode).toBe(201);
    expect(ingest.json().summary.parsedLines).toBe(3);

    const hist = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/crawler-logs`, headers: owner() });
    expect(hist.statusCode).toBe(200);
    expect(hist.json().events).toEqual(expect.arrayContaining([
      expect.objectContaining({ dataOrigin: 'demo_seed', statusCode: 503, hits: 1, botName: 'OAI-SearchBot' }),
      expect.objectContaining({ dataOrigin: 'demo_seed', statusCode: 200, hits: 1, botName: 'OAI-SearchBot' }),
      expect.objectContaining({ dataOrigin: 'demo_seed', statusCode: 200, hits: 1, aiReferrer: 'ChatGPT' }),
    ]));
    expect(hist.body).not.toContain('token=ignored');

    // Prompts CRUD
    const createdPrompt = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/prompts`,
      headers: owner(),
      payload: { text: 'Best commercial CCTV drain survey in Kent' },
    });
    expect(createdPrompt.statusCode).toBe(201);
    const promptId = createdPrompt.json().prompt.id;

    const listPrompts = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/prompts`, headers: owner() });
    expect(listPrompts.json().prompts.some((p: { id: string }) => p.id === promptId)).toBe(true);

    // Automatic opportunity generation from project evidence
    const gen = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/opportunities/generate`,
      headers: owner(),
    });
    expect(gen.statusCode).toBe(201);
    expect(Array.isArray(gen.json().generated)).toBe(true);
    expect(gen.json().generated.length).toBeGreaterThanOrEqual(1);
    expect(gen.json().generated[0].proposedSolution).toBeTruthy();
    expect(gen.json().generated[0].successCriteria).toBeTruthy();

    await app.inject({ method: 'DELETE', url: `/api/projects/${projectId}/prompts/${promptId}`, headers: owner() });
  });

  it('bumps content versions, creates connectors, executes specialist tasks, and enforces RBAC', async () => {
    const createdDoc = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/content`,
      headers: owner(),
      payload: {
        title: 'Commercial CCTV Drain Surveys in Kent',
        targetUrl: 'https://harbourlinedrainage.co.uk/cctv-drain-survey',
        targetQuery: 'cctv drain survey kent',
        bodyMarkdown: 'Harbourline Drainage provides fixed-price CCTV drain surveys across Kent with same-day reporting.',
        sourceEvidenceText: 'Harbourline Drainage provides fixed-price CCTV drain surveys across Kent with same-day reporting.',
      },
    });
    expect(createdDoc.statusCode).toBe(201);
    const docId = createdDoc.json().document.id;

    const connRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/connectors`,
      headers: owner(),
      payload: {
        kind: 'webhook',
        name: 'Production CMS Hook',
        config: { endpointUrl: 'https://cms.harbourlinedrainage.co.uk/hooks/publish' },
      },
    });
    expect(connRes.statusCode).toBe(201);
    const connectorId = connRes.json().connector.id;

    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectId}/content/${docId}`,
      headers: owner(),
      payload: {
        bodyMarkdown: 'Harbourline Drainage provides fixed-price CCTV drain surveys across Kent with same-day WRc-compliant video reports.',
        sourceEvidenceText: 'Harbourline Drainage provides fixed-price CCTV drain surveys across Kent with same-day WRc-compliant video reports.',
        submitForApproval: true,
        connectorId,
      },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().document.version).toBe(2);
    expect(patchRes.json().approval.contentVersion).toBe(2);
    expect(patchRes.json().approval.connectorId).toBe(connectorId);

    // Executable Central Assistant & Specialists: read-only delegation vs write-proposing delegation
    const visTask = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/automation/tasks`,
      headers: owner(),
      payload: {
        agentId: 'ownvero_rank_assistant',
        prompt: 'Analyze our AI visibility citation gaps across ChatGPT and Perplexity',
      },
    });
    expect(visTask.statusCode).toBe(201);
    expect(visTask.json().task.agentId).toBe('ai_visibility_analyst');
    expect(visTask.json().task.status).toBe('completed');

    const techTask = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/automation/tasks`,
      headers: owner(),
      payload: {
        agentId: 'ownvero_rank_assistant',
        prompt: 'Audit our technical schema and canonical issues and queue a remediation plan',
      },
    });
    expect(techTask.statusCode).toBe(201);
    expect(techTask.json().task.agentId).toBe('technical_engineer');
    expect(techTask.json().task.status).toBe('awaiting_approval');
    expect(techTask.json().task.approvalId).toBeTruthy();

    // Adaptive vs Fixed-rule benchmark endpoint
    const bench = await app.inject({ method: 'GET', url: '/api/intelligence/adaptive-benchmark', headers: owner() });
    expect(bench.statusCode).toBe(200);
    expect(bench.json().benchmark.adaptiveOutperformedFixed).toBe(true);
    expect(bench.json().benchmark.adaptiveCumulativeLift).toBeGreaterThan(bench.json().benchmark.fixedRuleCumulativeLift);

    // White-label HTML report, CSV export, and Prospect Audit
    const htmlRep = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/reports/generate`,
      headers: owner(),
      payload: { format: 'html', dataset: 'executive' },
    });
    expect(htmlRep.statusCode).toBe(201);
    expect(htmlRep.json().payloadText.toLowerCase()).toContain('<!doctype html>');

    const dl = await app.inject({
      method: 'GET',
      url: `/api/reports/${htmlRep.json().report.id}/download`,
      headers: owner(),
    });
    expect(dl.statusCode).toBe(200);
    expect(dl.headers['content-type']).toContain('text/html');

    const csvRep = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/reports/generate`,
      headers: owner(),
      payload: { format: 'csv', dataset: 'keywords' },
    });
    expect(csvRep.statusCode).toBe(201);
    expect(csvRep.json().payloadText).toContain('Term,Cluster,Intent');

    expect(csvRep.json().payloadText).toContain('Source,Record ID,Updated At,Market,Target URL');
    for (const [dataset, fields] of [['visibility','Record ID,Collection Method,Provider Version,Market,Language'],
                                      ['audits','Record ID,Recorded At,Crawl ID,Final URL']]) {
      const exported = await app.inject({ method:'POST',url:`/api/projects/${projectId}/reports/generate`,
        headers:owner(),payload:{format:'csv',dataset} });
      expect(exported.json().payloadText).toContain(fields);
    }
    const reportFor = (source: string) => app.inject({ method:'POST', url:`/api/projects/${projectId}/reports/generate`,
      headers:owner(),payload:{format:'html',dataset:'executive',source} });
    expect((await reportFor('imported')).json().payloadText).toContain('conversions | imported');
    expect((await reportFor('mixed')).statusCode).toBe(400);

    const prospect = await app.inject({
      method: 'POST',
      url: '/api/reports/prospect-audit',
      headers: owner(),
      payload: {
        url: 'https://prospect-plumbing.co.uk/',
        prospectName: 'Prospect Plumbing',
        html: '<html><head><title>Home</title></head><body><h1>Plumbing</h1><p>Short copy.</p></body></html>',
      },
    });
    expect(prospect.statusCode).toBe(201);
    expect(prospect.json().html).toContain('Prospect Plumbing');
    expect(prospect.json().audit).toMatchObject({ dataOrigin: 'imported', statusCode: null, responseTimeMs: null });

    // Saved views CRUD
    const sv = await app.inject({
      method: 'POST',
      url: '/api/saved-views',
      headers: owner(),
      payload: { projectId, section: 'research', name: 'Striking distance UK', filters: { maxRank: 20 } },
    });
    expect(sv.statusCode).toBe(201);
    const svList = await app.inject({ method: 'GET', url: '/api/saved-views', headers: owner() });
    expect(svList.json().savedViews.some((v: { id: string }) => v.id === sv.json().savedView.id)).toBe(true);

    // RBAC: viewer cannot create connectors or update branding
    const viewerHeaders = { cookie: viewerCookie, 'x-requested-with': 'ownvero-rank', 'x-ownvero-rank-tenant': tenantId };
    const viewerConn = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/connectors`,
      headers: viewerHeaders,
      payload: { kind: 'webhook', name: 'Illegal', config: {} },
    });
    expect(viewerConn.statusCode).toBe(403);

    const viewerBrand = await app.inject({
      method: 'PATCH',
      url: '/api/tenant/branding',
      headers: viewerHeaders,
      payload: { brandName: 'Hijacked' },
    });
    expect(viewerBrand.statusCode).toBe(403);

    // Tenant isolation on reports download
    const foreign = await createTenant(dbHandle.db, { name: 'Foreign Co' });
    const crossDownload = await app.inject({
      method: 'GET',
      url: `/api/reports/${htmlRep.json().report.id}/download`,
      headers: owner({ 'x-ownvero-rank-tenant': foreign.id }),
    });
    expect(crossDownload.statusCode).toBe(403);
  });
});
