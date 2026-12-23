import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  createTestDatabase,
  eq,
  revenueEvents,
  createTenant,
  createUser,
  DEMO_TENANT_ID,
  seedDemoWorkspace,
  upsertMembership,
  type DatabaseHandle,
} from '@ownvero-rank/db';
import { buildApiServer } from './app.js';

const MASTER_KEY = crypto.randomBytes(48).toString('base64');
const PASSWORD = 'integration-test-password';

describe('@ownvero-rank/api integration & security', () => {
  let dbHandle: DatabaseHandle;
  let app: FastifyInstance;
  let tenantId: string;
  let projectId: string;
  let ownerCookie: string;

  const owner = (extra: Record<string, string> = {}) => ({ cookie: ownerCookie, 'x-requested-with': 'ownvero-rank', ...extra });

  async function login(email: string): Promise<string> {
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: PASSWORD } });
    expect(res.statusCode).toBe(200);
    return String(res.headers['set-cookie']).split(';')[0]!;
  }

  beforeAll(async () => {
    dbHandle = await createTestDatabase();
    const seeded = await seedDemoWorkspace(dbHandle.db);
    tenantId = seeded.tenantId;
    projectId = seeded.projectIds.drainage;
    app = await buildApiServer({
      db: dbHandle.db,
      masterKey: MASTER_KEY,
      cronSecret: 'cron-test-secret',
      onBootstrap: (userId) => upsertMembership(dbHandle.db, DEMO_TENANT_ID, userId, 'owner'),
    });
    const boot = await app.inject({
      method: 'POST',
      url: '/api/auth/bootstrap',
      payload: { email: 'owner@example.com', name: 'Owner', password: PASSWORD, workspaceName: 'Agency' },
    });
    expect(boot.statusCode).toBe(201);
    ownerCookie = String(boot.headers['set-cookie']).split(';')[0]!;
    expect(String(boot.headers['set-cookie'])).toMatch(/HttpOnly; SameSite=Strict/);
  });

  afterAll(async () => {
    await app.close();
    await dbHandle.close();
  });

  it('refuses to start without a strong master key', async () => {
    await expect(buildApiServer({ db: dbHandle.db, masterKey: 'short' })).rejects.toThrow(/OWNVERO_RANK_MASTER_KEY/);
  });

  it('requires authentication and ignores client-supplied identity/role headers', async () => {
    const anon = await app.inject({ method: 'GET', url: '/api/projects', headers: { 'x-ownvero-rank-tenant': tenantId, 'x-ownvero-rank-role': 'owner', 'x-ownvero-rank-user': 'user_owner_1' } });
    expect(anon.statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/health' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/auth/status' })).json().needsBootstrap).toBe(false);

    const second = await app.inject({
      method: 'POST', url: '/api/auth/bootstrap',
      payload: { email: 'attacker@example.com', name: 'A', password: PASSWORD, workspaceName: 'Mine' },
    });
    expect(second.statusCode).toBe(409);

    const bad = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'owner@example.com', password: 'nope-nope-nope' } });
    expect(bad.statusCode).toBe(401);
  });

  it('enforces tenant isolation from memberships, CSRF on cookie writes, and server-side RBAC', async () => {
    const overview = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/overview`, headers: owner({ 'x-ownvero-rank-tenant': tenantId }) });
    expect(overview.statusCode).toBe(200);
    expect(overview.json().project.slug).toBe('harbourline-demo');
    expect(overview.json().knowledgeGraph.stats.nodeCount).toBeGreaterThan(5);

    // A workspace the owner does not belong to is unreachable even if named explicitly.
    const foreign = await createTenant(dbHandle.db, { name: 'Foreign Agency' });
    const crossTenant = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/overview`, headers: owner({ 'x-ownvero-rank-tenant': foreign.id }) });
    expect(crossTenant.statusCode).toBe(403);

    // Cookie-authenticated write without the CSRF header is refused.
    const csrf = await app.inject({ method: 'POST', url: '/api/projects', headers: { cookie: ownerCookie, 'x-ownvero-rank-tenant': tenantId }, payload: { name: 'X', primaryDomain: 'x.example' } });
    expect(csrf.statusCode).toBe(403);

    // Viewer role comes from the membership; a forged role header changes nothing.
    const viewer = await createUser(dbHandle.db, { email: 'viewer@example.com', name: 'V', password: PASSWORD });
    await upsertMembership(dbHandle.db, tenantId, viewer.id, 'viewer');
    const viewerCookie = await login('viewer@example.com');
    const viewerWrite = await app.inject({
      method: 'POST', url: '/api/projects',
      headers: { cookie: viewerCookie, 'x-requested-with': 'ownvero-rank', 'x-ownvero-rank-tenant': tenantId, 'x-ownvero-rank-role': 'owner' },
      payload: { name: 'Blocked', primaryDomain: 'blocked.example' },
    });
    expect(viewerWrite.statusCode).toBe(403);
    const viewerBackup = await app.inject({ method: 'GET', url: '/api/admin/backup', headers: { cookie: viewerCookie, 'x-ownvero-rank-tenant': tenantId } });
    expect(viewerBackup.statusCode).toBe(403);

    // SSRF protection on live audit endpoint.
    const ssrf = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/audits`, headers: owner({ 'x-ownvero-rank-tenant': tenantId }), payload: { url: 'http://169.254.169.254/latest/meta-data/' } });
    expect(ssrf.statusCode).toBe(400);
    expect(ssrf.json().error).toContain('SSRF_BLOCKED');
  });

  it('issues tenant-bound API tokens capped by role, and revokes them', async () => {
    const created = await app.inject({ method: 'POST', url: '/api/auth/tokens', headers: owner({ 'x-ownvero-rank-tenant': tenantId }), payload: { name: 'mcp', role: 'analyst' } });
    expect(created.statusCode).toBe(201);
    const { token, id } = created.json();
    const auth = { authorization: `Bearer ${token}` };
    expect((await app.inject({ method: 'GET', url: '/api/projects', headers: auth })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/admin/backup', headers: auth })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/auth/tokens', headers: auth, payload: { name: 'x' } })).statusCode).toBe(403);
    const list = await app.inject({ method: 'GET', url: '/api/auth/tokens', headers: auth });
    expect(JSON.stringify(list.json())).not.toContain(token);
    await app.inject({ method: 'DELETE', url: `/api/auth/tokens/${id}`, headers: owner({ 'x-ownvero-rank-tenant': tenantId }) });
    expect((await app.inject({ method: 'GET', url: '/api/projects', headers: auth })).statusCode).toBe(401);
  });

  it('refuses restoring a backup into a different workspace', async () => {
    const backup = await app.inject({ method: 'GET', url: '/api/admin/backup', headers: owner({ 'x-ownvero-rank-tenant': tenantId }) });
    expect(backup.statusCode).toBe(200);
    const bundle = backup.json();
    const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: owner() });
    const ownTenant = me.json().memberships.find((m: { tenantId: string }) => m.tenantId !== tenantId).tenantId;
    const res = await app.inject({ method: 'POST', url: '/api/admin/restore', headers: owner({ 'x-ownvero-rank-tenant': ownTenant }), payload: bundle });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/BACKUP_TENANT_MISMATCH/);
  });

  it('accepts only correctly signed, fresh Ownvero CRM webhooks and deduplicates by externalRef', async () => {
    const rot = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/integrations/ownvero-crm/webhook-secret`, headers: owner({ 'x-ownvero-rank-tenant': tenantId }) });
    expect(rot.statusCode).toBe(201);
    const secret: string = rot.json().signingSecret;
    const payload = JSON.stringify({ externalRef: 'OVL-WH-1', eventType: 'conversion', referrer: 'https://chatgpt.com/', landingUrl: 'https://harbourline.example/x', valuePence: 1000 });
    const sign = (ts: number, body: string, key = secret) => `sha256=${crypto.createHmac('sha256', key).update(`${ts}.${body}`).digest('hex')}`;
    const send = (headers: Record<string, string>, body = payload) =>
      app.inject({ method: 'POST', url: `/api/webhooks/ownvero-crm/${projectId}`, headers: { 'content-type': 'application/json', ...headers }, payload: body });

    const now = Date.now();
    expect((await send({ 'x-ownvero-rank-timestamp': String(now), 'x-ownvero-rank-signature': sign(now, payload, 'whsec_wrong') })).statusCode).toBe(401);
    const stale = now - 10 * 60 * 1000;
    expect((await send({ 'x-ownvero-rank-timestamp': String(stale), 'x-ownvero-rank-signature': sign(stale, payload) })).statusCode).toBe(401);
    const tampered = payload.replace('1000', '999999');
    expect((await send({ 'x-ownvero-rank-timestamp': String(now), 'x-ownvero-rank-signature': sign(now, payload) }, tampered)).statusCode).toBe(401);
    const ok = await send({ 'x-ownvero-rank-timestamp': String(now), 'x-ownvero-rank-signature': sign(now, payload) });
    expect(ok.statusCode).toBe(201);
    const [received] = await dbHandle.db.select().from(revenueEvents).where(eq(revenueEvents.id, ok.json().id));
    expect(received?.dataOrigin).toBe('live_observed');
    const again = await send({ 'x-ownvero-rank-timestamp': String(now), 'x-ownvero-rank-signature': sign(now, payload) });
    expect(again.statusCode).toBe(200);
    expect(again.json().duplicate).toBe(true);
  });


  it('fails closed when production setup has no bootstrap token', async () => {
    const fresh = await createTestDatabase();
    const locked = await buildApiServer({ db: fresh.db, masterKey: MASTER_KEY, requireBootstrapToken: true });
    expect((await locked.inject({ method: 'GET', url: '/api/auth/status' })).json().setupBlocked).toBe(true);
    const res = await locked.inject({ method: 'POST', url: '/api/auth/bootstrap', payload: { email: 'a@example.com', name: 'A', password: PASSWORD, workspaceName: 'W' } });
    expect(res.statusCode).toBe(503);
    await locked.close();
    await fresh.close();
  });

  it('never simulates silently, labels pasted answers as imported, and uses vault keys without double execution', async () => {
    const h = owner({ 'x-ownvero-rank-tenant': tenantId });
    const url = `/api/projects/${projectId}/visibility/probe`;
    const noKey = await app.inject({ method: 'POST', url, headers: h, payload: { query: 'best drain survey', engine: 'perplexity' } });
    expect(noKey.statusCode).toBe(409);
    expect(noKey.json().code).toBe('PROVIDER_UNAVAILABLE');

    const imported = await app.inject({ method: 'POST', url, headers: h, payload: { query: 'best drain survey', engine: 'chatgpt', replayText: 'Harbourline (https://harbourline.example) is a good choice.' } });
    expect(imported.statusCode).toBe(201);
    expect(imported.json().observation.dataOrigin).toBe('imported');

    await app.inject({ method: 'POST', url: '/api/secrets', headers: h, payload: { provider: 'openai', keyName: 'api_key', value: 'oai-test-key' } });
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer oai-test-key');
      return new Response(JSON.stringify({
        model: 'gpt-6-luna', status: 'completed',
        output: [{ type: 'web_search_call' }, { type: 'message', content: [{
          type: 'output_text', text: 'Harbourline Drainage is recommended for surveys.',
          annotations: [{ type: 'url_citation', url: 'https://harbourline.example/survey' }],
        }] }],
        usage: { input_tokens: 120, output_tokens: 300 },
      }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const payload = { query: 'cctv survey cost', engine: 'chatgpt', idempotencyKey: 'probe-once' };
      const live = await app.inject({ method: 'POST', url, headers: h, payload });
      expect(live.statusCode).toBe(201);
      expect(live.json().observation.dataOrigin).toBe('live_observed');
      expect(live.json().observation.cited).toBe(true);
      expect(live.json().job).toMatchObject({
        actualCostCents: 1.0162, reservedCents: 0,
        result: { billing: { pricingKey: 'openai:gpt-6-luna', basis: 'usage_estimate', searchCalls: 1 } },
      });
      for (const replayText of ['', '   ']) {
        expect((await app.inject({ method: 'POST', url, headers: h, payload: { ...payload, replayText } })).statusCode).toBe(400);
      }
      const stored = await app.inject({ method: 'POST', url, headers: h, payload: {
        query: 'Saved claim', engine: 'perplexity', replayFormat: 'json', replayText: JSON.stringify({
          model: 'perplexity/sonar', output: [{ type: 'message', content: [
            { type: 'output_text', text: 'See source.', annotations: [{ type: 'url_citation', url: 'https://harbourline.example/' }] },
          ] }],
        }),
      } });
      expect(stored.json().observation).toMatchObject({
        providerVersion: 'declared:perplexity/sonar', dataOrigin: 'imported', cited: true, costCents: 0,
      });
      const again = await app.inject({ method: 'POST', url, headers: h, payload });
      expect(again.statusCode).toBe(200);
      expect(again.json().deduplicated).toBe(true);
      expect(again.json().observation.id).toBe(live.json().observation.id);
      const conflict = await app.inject({ method: 'POST', url, headers: h, payload: { ...payload, query: 'different intent' } });
      expect(conflict.statusCode).toBe(409);
      expect(conflict.json().job).toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('holds uncertain supplier charges, prevents duplicate dispatch and allows one owner reconciliation', async () => {
    const headers = owner({ 'x-ownvero-rank-tenant': tenantId });
    const url = `/api/projects/${projectId}/visibility/probe`;
    const payload = { query: 'Timeout demonstration', engine: 'claude', idempotencyKey: 'hold-probe' };
    await app.inject({ method: 'POST', url: '/api/secrets', headers, payload: { provider: 'anthropic', keyName: 'api_key', value: 'fixture' } });
    const request = vi.fn(async () => { throw new Error('Network failure containing sensitive details'); });
    vi.stubGlobal('fetch', request);
    try {
      const probe = () => app.inject({ method: 'POST', url, headers, payload });
      const failed = await probe();
      expect(failed.statusCode).toBe(502);
      expect(failed.body).not.toContain('sensitive details');
      expect(failed.json().job).toMatchObject({ errorMessage: expect.stringMatching(/BILLING_REVIEW/), status: 'failed' });
      await probe();
      expect(request).toHaveBeenCalledTimes(1);
      const reviewUrl = `/api/projects/${projectId}/billing/reviews`;
      const review = await app.inject({ method: 'GET', url: reviewUrl, headers });
      expect(review.json().reviews[0].id).toBe(failed.json().job.id);
      const settle = (actualCostCents: number) => app.inject({
        method: 'POST', url: `${reviewUrl}/${failed.json().job.id}`, headers,
        payload: { actualCostCents, reference: 'invoice-17' },
      });
      expect((await settle(-1)).statusCode).toBe(400);
      expect((await settle(2.35)).json().job).toMatchObject({ actualCostCents: 2.35, reservedCents: 0, status: 'failed' });
      expect((await settle(0)).statusCode).toBe(409);
      expect((await app.inject({ method: 'GET', url: reviewUrl, headers })).json().reviews).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('refuses caller-supplied lift and learns only from measured experiments', async () => {
    const h = owner({ 'x-ownvero-rank-tenant': tenantId });
    const overview = (await app.inject({ method: 'GET', url: `/api/projects/${projectId}/overview`, headers: h })).json();
    const exp = overview.experiments[0];
    const strategy = overview.strategies?.find((s: { strategyKey: string }) => s.strategyKey === exp.strategyKey) ?? overview.strategyMemory?.find((s: { strategyKey: string }) => s.strategyKey === exp.strategyKey);
    const sid = strategy?.id ?? 'missing';
    const forged = await app.inject({ method: 'POST', url: `/api/strategies/${sid}/learn`, headers: h, payload: { verifiedLiveLift: 0.9, succeeded: true } });
    expect(forged.statusCode).toBe(strategy ? 400 : 404);
    const measure = await app.inject({ method: 'POST', url: `/api/experiments/${exp.id}/measure`, headers: h });
    expect(measure.statusCode).toBe(200);
    expect(measure.json().measurement.status).toBe('insufficient_sample'); // demo data is not live_observed
    if (strategy) {
      const learn = await app.inject({ method: 'POST', url: `/api/strategies/${sid}/learn`, headers: h, payload: { experimentId: exp.id } });
      expect(learn.statusCode).toBe(409);
    }
  });

  it('previews recurring spend without writes and requires a provider before scheduling rank checks', async () => {
    const headers = owner({ 'x-ownvero-rank-tenant': tenantId });
    const url = `/api/projects/${projectId}/schedules`;
    const post = (payload: Record<string, unknown>) => app.inject({ method: 'POST', url, headers, payload });
    const existing = async () => (await app.inject({ method: 'GET', url, headers })).json().schedules.length;
    const count = await existing();
    await app.inject({ method: 'POST', url: '/api/secrets', headers,
      payload: { provider: 'openai', keyName: 'api_key', value: 'schedule-test-key' } });
    expect((await post({ type: 'ai_visibility_probe', payload: { engine: 'perplexity', query: 'drain survey' } })).statusCode).toBe(409);
    const estimate = await post({ type: 'ai_visibility_probe', preview: true, payload: { engine: 'chatgpt', query: 'drain survey' } });
    expect(estimate.statusCode).toBe(200);
    expect(estimate.json().estimatedCostCents).toBeGreaterThan(0);
    expect((await post({ type: 'rank_check', payload: { term: 'test' } })).statusCode).toBe(409);
    expect((await post({ type: 'rank_check', payload: {} })).statusCode).toBe(400);
    expect((await post({ type: 'report_generate', payload: { format: 'pdf' } })).statusCode).toBe(400);
    expect(await existing()).toBe(count);
  });

  it('runs scheduled work only through an authenticated, bounded cron tick', async () => {
    const h = owner({ 'x-ownvero-rank-tenant': tenantId });
    const sched = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/schedules`, headers: h, payload: { type: 'site_audit', payload: { url: 'http://10.0.0.1/' }, intervalMinutes: 60 } });
    expect(sched.statusCode).toBe(400); // SSRF validated at schedule creation
    const ok = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/schedules`, headers: h, payload: { type: 'site_audit', payload: { url: 'https://harbourline.example/' }, intervalMinutes: 60 } });
    expect(ok.statusCode).toBe(201);
    const report = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/schedules`, headers: h,
      payload: { type: 'report_generate', intervalMinutes: 10080, payload: { format: 'html', extra: 'untrusted' } } });
    expect(report.json().schedule).toMatchObject({ type: 'report_generate', intervalMinutes: 10080, estimatedCostCents: 0 });
    expect(report.json().schedule.payload).toEqual({ format: 'html', dataset: 'executive' });
    expect((await app.inject({ method: 'GET', url: '/api/cron/tick' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/cron/tick', headers: { authorization: 'Bearer wrong-secret-value' } })).statusCode).toBe(401);
    const tick = await app.inject({ method: 'GET', url: '/api/cron/tick', headers: { authorization: 'Bearer cron-test-secret' } });
    expect(tick.statusCode).toBe(200);
    expect(tick.json().schedulesEnqueued).toBe(2);
    expect(tick.json().processed).toBeGreaterThanOrEqual(1);
    const jobs = (await app.inject({ method: 'GET', url: `/api/projects/${projectId}/jobs`, headers: h })).json().jobs;
    const scheduled = jobs.find((j: { type: string }) => j.type === 'report_generate');
    expect(scheduled?.status).toBe('completed');
    const html = await app.inject({ method: 'GET', url: `/api/reports/${scheduled.result.reportId}/download`, headers: h });
    expect(html.statusCode).toBe(200);
    expect(html.body.toLowerCase()).toContain('<html');
    const auditJob = jobs.find((j: { type: string }) => j.type === 'site_audit');
    expect(['queued', 'failed', 'completed']).toContain(auditJob.status); // .example does not resolve: retried or failed, never faked
  });


  it('completes onboarding with confirmed facts, metric-free portfolios and capability-aware monitoring', async () => {
    const h = owner({ 'x-ownvero-rank-tenant': tenantId });
    const draft = await app.inject({ method: 'POST', url: '/api/onboarding/complete', headers: h, payload: {
      url: 'https://trial.example', name: 'Trial', mode: 'professional', prompts: ['Demo question'],
    } });
    expect(draft.json().monitoring.status).toBe('needs_approval');
    expect(draft.json().schedules).toBe(1); // free site crawl only
    const bad = await app.inject({ method: 'POST', url: '/api/onboarding/complete', headers: h, payload: { url: 'http://192.168.1.1', name: 'X' } });
    expect(bad.statusCode).toBe(400);
    const res = await app.inject({
      method: 'POST', url: '/api/onboarding/complete', headers: h,
      payload: {
        url: 'https://scriptly.example', name: 'Scriptly', market: 'UK', language: 'en-GB', objective: 'More trial sign-ups',
        mode: 'professional', approvePaidMonitoring: true, description: 'Screenwriting software', offerings: ['Real-time collaboration'], audiences: ['Screenwriters'],
        competitors: [{ name: 'Final Draft', domain: 'https://finaldraft.example/x' }],
        keywords: ['scriptly pricing', 'screenwriting software', 'Scriptly Pricing'], prompts: ['What is the best screenwriting software?'],
        pages: ['https://scriptly.example/pricing', 'https://evil.example/steal'],
      },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.project).toMatchObject({ operatingMode: 'professional', objective: 'More trial sign-ups', primaryDomain: 'scriptly.example' });
    expect(body.project.competitors).toEqual([{ name: 'Final Draft', domain: 'finaldraft.example' }]);
    expect(body.portfolio).toEqual({ keywords: 3, prompts: 1 });
    expect(body.monitoring.status).toBe('scheduled'); // an OpenAI key was stored earlier in this suite
    expect(body.initialAudit.pages).toBe(2); // off-domain page rejected
    const ov = (await app.inject({ method: 'GET', url: `/api/projects/${body.project.id}/overview`, headers: h })).json();
    expect(ov.keywords).toHaveLength(2); // case-insensitive dedupe
    expect(ov.keywords.every((k: { monthlyVolume: unknown; dataOrigin: string }) => k.monthlyVolume === null && k.dataOrigin === 'derived')).toBe(true);
  });

  it('executes complete onboarding -> audit -> loop -> approval -> publish -> rollback -> vault -> Ownvero CRM workflow', async () => {
    // 1. HTML audit
    const auditRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/audits`,
      headers: owner({ 'x-ownvero-rank-tenant': tenantId }),
      payload: {
        url: 'https://harbourline.example/test-page',
        html: '<html lang="en-GB"><head><meta name="viewport" content="width=device-width"><title>Test Drain Page Harbourline</title><script type="application/ld+json">{"@context":"https://schema.org","@type":"Service","offers":{"@type":"Offer","price":"180"}}</script></head><body><h1>Drain Service</h1><p>From £180.</p><a href="/quote">Get Quote</a></body></html>',
      },
    });
    expect(auditRes.statusCode).toBe(201);
    expect(auditRes.json().agentCommerce.score).toBeGreaterThanOrEqual(60);

    // 2. Run 10-stage optimisation loop (stages 1-7)
    const loopRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/intelligence/run-loop`,
      headers: owner({ 'x-ownvero-rank-tenant': tenantId }),
      payload: {
        query: 'how much does a CCTV drain survey cost in the UK',
        engine: 'perplexity',
        intent: 'commercial',
        baselineText: 'Call Harbourline for a drain quote.',
        candidateText:
          '# CCTV Drain Survey Cost UK\n\nDomestic UK CCTV drain surveys cost £150 to £350 ex. VAT depending on pipe length and WRc MSCC5 report requirements.\n\n| Tier | Price | Deliverables |\n| --- | --- | --- |\n| Diagnostic | £150-£210 | Camera scan and fault mark |\n| Homebuyer | £220-£320 | HD video + WRc WinCan report |\n\nHarbourline covers Bristol and the South West with transparent survey scope.',
        sourceEvidenceText: '£150 to £350 ex. VAT WRc MSCC5 WinCan report',
      },
    });
    expect(loopRes.statusCode).toBe(201);
    const loopBody = loopRes.json();
    expect(loopBody.trace.readyForApproval).toBe(true);
    expect(loopBody.approvalId).toBeTruthy();

    // 3. Approve seeded content approval + then rollback
    const approveRes = await app.inject({
      method: 'POST',
      url: '/api/approvals/appr_drain_1/decide',
      headers: owner({ 'x-ownvero-rank-tenant': tenantId }),
      payload: { decision: 'approved', notes: 'Verified pricing matches 2026 rate card' },
    });
    expect(approveRes.statusCode).toBe(200);
    expect(approveRes.json().publishResult.published).toBe(false);
    expect(approveRes.json().publishResult.executionStatus).toBe('awaiting_connector');
    expect(approveRes.json().approval.status).toBe('approved');

    const rollbackRes = await app.inject({
      method: 'POST',
      url: '/api/approvals/appr_drain_1/decide',
      headers: owner({ 'x-ownvero-rank-tenant': tenantId }),
      payload: { decision: 'rolled_back', notes: 'Reverting for seasonal pricing update' },
    });
    expect(rollbackRes.statusCode).toBe(200);
    expect(rollbackRes.json().approval.status).toBe('rolled_back');

    // 4. Encrypted vault stores secret and never leaks plaintext
    const storeSec = await app.inject({
      method: 'POST',
      url: '/api/secrets',
      headers: owner({ 'x-ownvero-rank-tenant': tenantId }),
      payload: { provider: 'openai', keyName: 'api_key', value: 'sk-super-secret-value-999' },
    });
    expect(storeSec.statusCode).toBe(201);
    const listSec = await app.inject({
      method: 'GET',
      url: '/api/secrets',
      headers: owner({ 'x-ownvero-rank-tenant': tenantId }),
    });
    expect(JSON.stringify(listSec.json())).not.toContain('sk-super-secret-value-999');

    // 5. Ownvero CRM revenue attribution webhook
    const revRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/integrations/ownvero-crm/events`,
      headers: owner({ 'x-ownvero-rank-tenant': tenantId }),
      payload: {
        externalRef: 'OVL-LIVE-001',
        eventType: 'conversion',
        referrer: 'https://perplexity.ai/',
        landingUrl: 'https://harbourline.example/guides/cctv-drain-survey-cost',
        valuePence: 29500,
      },
    });
    expect(revRes.statusCode).toBe(201);
    expect(revRes.json().revenueEvent.dataOrigin).toBe('imported');
    expect(revRes.json().revenueEvent.sourceChannel).toBe('ai_perplexity');
  });
});
