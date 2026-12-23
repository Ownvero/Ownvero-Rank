import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  backlinks,
  createTestDatabase,
  encryptSecret,
  encryptedSecrets,
  keywords,
  opportunities,
  pageAudits,
  projects,
  revenueEvents,
  type DatabaseHandle,
} from '@ownvero-rank/db';
import { signHmacSha256Hex } from '@ownvero-rank/content-execution';
import { buildApiServer } from './app.js';

describe('Ownvero Rank V2.1 final workflows, Ownvero sibling contracts, OAuth lifecycle & exhaustive isolation', () => {
  let handle: DatabaseHandle;
  let app: Awaited<ReturnType<typeof buildApiServer>>;
  let contractServer: http.Server;
  let contractBaseUrl = '';
  let ownerCookie = '';
  let clientCookie = '';
  let tenantId = '';
  let projectAId = '';
  let projectBId = '';
  let clientUserId = '';
  const masterKey = crypto.randomBytes(32).toString('hex');
  const receivedDeliveries: Array<{ path: string; headers: http.IncomingHttpHeaders; body: unknown }> = [];
  let oauthTokenCounter = 0;
  // Ownvero Automate installation state for the contract emulator (Ownvero/AI-WORKFORCE-OPERATING-SYSTEM @ 6f8caf1)
  let wfosWebhookSecret = '';
  const wfosServiceToken = `svc_${crypto.randomBytes(24).toString('hex')}`;
  const wfosRunsByKey = new Map<string, string>();
  const wfosTaskStates = new Map<string, string>();
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const wfosAgentId = '7d1f6c8e-2b9a-4c43-9e3a-5a1f0b6c2d11';

  /** Port of Ownvero Automate `route()` + `verifyWebhook()` + strict `run` action schema for POST /api/webhook. */
  function emulateWorkforceOsWebhook(req: http.IncomingMessage, bytes: Buffer): { status: number; body: unknown } {
    const token = (req.headers.authorization ?? '').match(/^Bearer (\S{32,8192})$/)?.[1];
    if (!token) return { status: 403, body: { error: 'Authenticated webhook required' } };
    if (token !== wfosServiceToken) return { status: 401, body: { error: 'Authentication required' } };
    const stamp = String(req.headers['x-ov-timestamp'] ?? '');
    const sig = String(req.headers['x-ov-signature'] ?? '');
    if (!(wfosWebhookSecret.length >= 32 && /^\d{10}$/.test(stamp) && Math.abs(Date.now() / 1000 - Number(stamp)) <= 300)) {
      return { status: 403, body: { error: 'Webhook disabled or stale' } };
    }
    const expected = crypto.createHmac('sha256', wfosWebhookSecret).update(stamp + '.').update(bytes).digest();
    if (!(/^[0-9a-f]{64}$/.test(sig) && crypto.timingSafeEqual(expected, Buffer.from(sig, 'hex')))) {
      return { status: 403, body: { error: 'Signature rejected' } };
    }
    const input = JSON.parse(bytes.toString()) as Record<string, unknown>;
    const allowed = new Set(['type', 'id', 'channel', 'key', 'input', 'priority', 'dryRun']);
    const okShape =
      Object.keys(input).every((k) => allowed.has(k)) &&
      input.type === 'run' &&
      typeof input.id === 'string' && UUID_RE.test(input.id) &&
      typeof input.channel === 'string' && input.channel.trim().length >= 1 && input.channel.length <= 180 &&
      typeof input.key === 'string' && input.key.trim().length >= 1 && input.key.length <= 180 &&
      (input.dryRun === undefined || typeof input.dryRun === 'boolean');
    if (!okShape) return { status: 400, body: { error: 'Check the submitted fields' } };
    const prior = wfosRunsByKey.get(input.key as string);
    if (prior) return { status: 200, body: { ok: true, result: { id: prior, duplicate: true } } };
    const id = crypto.randomUUID();
    wfosRunsByKey.set(input.key as string, id);
    wfosTaskStates.set(id, 'running');
    return { status: 200, body: { ok: true, result: { id } } };
  }

  const hdr = (cookie: string) => ({
    cookie,
    'x-ownvero-rank-tenant': tenantId,
    'x-requested-with': 'ownvero-rank',
  });

  beforeAll(async () => {
    process.env.OWNVERO_RANK_ALLOW_LOOPBACK_INTEGRATIONS_FOR_TESTS = '1';
    process.env.OWNVERO_RANK_ALLOW_LOOPBACK_RENDER_FOR_TESTS = '1';

    // Controlled loopback contract server standing in for Shopify, WooCommerce, Ownvero CRM, Ownvero Leads, Ownvero Automate, and OAuth 2.0 IdP
    contractServer = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let parsed: unknown = raw;
        try {
          if (raw) parsed = JSON.parse(raw);
        } catch {
          // form-encoded or raw text
        }
        receivedDeliveries.push({ path: url.pathname, headers: req.headers, body: parsed });

        if (url.pathname === '/admin/api/2025-01/products.json') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              products: [
                {
                  id: 101,
                  title: 'Industrial Drain Jetter 3000',
                  handle: 'drain-jetter-3000',
                  variants: [
                    { id: 1001, sku: 'DJ-3000-PRO', title: 'Pro', price: '1299.00', currency: 'GBP', inventory_quantity: 5 },
                  ],
                },
              ],
            }),
          );
          return;
        }
        if (url.pathname === '/wp-json/wc/v3/products') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify([
              {
                id: 202,
                name: 'CCTV Inspection Camera',
                sku: 'CCTV-CAM-1',
                permalink: 'https://shop.example/products/cctv-cam',
                price: '849.50',
                stock_status: 'outofstock',
                stock_quantity: 0,
              },
            ]),
          );
          return;
        }
        if (url.pathname === '/oauth/token') {
          oauthTokenCounter++;
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              access_token: `access_tok_${oauthTokenCounter}`,
              refresh_token: `refresh_tok_${oauthTokenCounter}`,
              expires_in: 3600,
              token_type: 'Bearer',
              scope: 'webmasters.readonly',
            }),
          );
          return;
        }
        if (url.pathname === '/oauth/revoke') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ revoked: true }));
          return;
        }
        if (url.pathname === '/api/webhook' && req.method === 'POST') {
          const out = emulateWorkforceOsWebhook(req, Buffer.concat(chunks));
          res.writeHead(out.status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(out.body));
          return;
        }
        if (url.pathname.startsWith('/api/tasks/') && req.method === 'GET') {
          const token = (req.headers.authorization ?? '').match(/^Bearer (\S{32,8192})$/)?.[1];
          const id = url.pathname.slice('/api/tasks/'.length);
          const state = wfosTaskStates.get(id);
          if (token !== wfosServiceToken) {
            res.writeHead(401, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: 'Authentication required' }));
            return;
          }
          if (!state) {
            res.writeHead(404, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: 'Task unavailable' }));
            return;
          }
          const a2a: Record<string, string> = { queued: 'SUBMITTED', running: 'WORKING', review: 'AUTH_REQUIRED', completed: 'COMPLETED', dead: 'FAILED', cancelled: 'CANCELED' };
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              id,
              contextId: id,
              status: { state: 'TASK_STATE_' + (a2a[state] ?? 'UNSPECIFIED') },
              artifacts: state === 'completed' ? [{ artifactId: id, name: 'Automated private fixture', parts: [{ data: { schemaPatch: 'ok' } }] }] : [],
            }),
          );
          return;
        }
        if (url.pathname === '/render-spa') {
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
          res.end(`<!doctype html><html><head><title>Loading</title></head><body><div id="app"></div><script>document.title='Hydrated SEO Page';document.getElementById('app').innerHTML='<h1>Hydrated Headline</h1>';</script></body></html>`);
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ received: true, path: url.pathname }));
      });
    });
    await new Promise<void>((resolve) => contractServer.listen(0, '127.0.0.1', () => resolve()));
    contractBaseUrl = `http://127.0.0.1:${(contractServer.address() as AddressInfo).port}`;

    handle = await createTestDatabase();
    app = await buildApiServer({ db: handle.db, masterKey });
    await app.ready();

    const boot = await app.inject({
      method: 'POST',
      url: '/api/auth/bootstrap',
      payload: {
        email: 'owner@finalv21.test',
        name: 'V21 Owner',
        password: 'Owner-V21-Password!',
        workspaceName: 'V21 Final Agency',
      },
    });
    expect(boot.statusCode).toBe(201);
    ownerCookie = String(boot.headers['set-cookie']).split(';')[0]!;
    tenantId = boot.json().memberships[0].tenantId;

    const pA = await app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: hdr(ownerCookie),
      payload: { name: 'Client Alpha', primaryDomain: 'alpha.example', market: 'UK', language: 'en-GB', currency: 'GBP' },
    });
    const pB = await app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: hdr(ownerCookie),
      payload: { name: 'Client Beta', primaryDomain: 'beta.example', market: 'UK', language: 'en-GB', currency: 'GBP' },
    });
    projectAId = pA.json().project.id;
    projectBId = pB.json().project.id;

    // Create named client scoped ONLY to Project A
    const addClient = await app.inject({
      method: 'POST',
      url: '/api/members',
      headers: hdr(ownerCookie),
      payload: { email: 'client-a@finalv21.test', name: 'Named Client A', role: 'client', temporaryPassword: 'Client-V21-Password!' },
    });
    expect(addClient.statusCode).toBe(201);
    clientUserId = addClient.json().member.userId;

    const grant = await app.inject({
      method: 'POST',
      url: '/api/auth/project-memberships',
      headers: hdr(ownerCookie),
      payload: { userId: clientUserId, projectId: projectAId, role: 'client', enforceProjectScope: true },
    });
    expect(grant.statusCode).toBe(201);

    const loginClient = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'client-a@finalv21.test', password: 'Client-V21-Password!' },
    });
    clientCookie = String(loginClient.headers['set-cookie']).split(';')[0]!;
  });

  afterAll(async () => {
    delete process.env.OWNVERO_RANK_ALLOW_LOOPBACK_INTEGRATIONS_FOR_TESTS;
    delete process.env.OWNVERO_RANK_ALLOW_LOOPBACK_RENDER_FOR_TESTS;
    await app.close();
    await handle.close();
    await new Promise<void>((resolve) => contractServer.close(() => resolve()));
  });

  it('executes KPI builder, Strategy Knowledge Graph, Agency Profitability, Backlink Graph, Ecommerce sync, and Universal Action Closure', async () => {
    const targetUrl = 'https://alpha.example/services/jetting';
    await handle.db.insert(pageAudits).values({
      id: 'aud_fw_1',
      tenantId,
      projectId: projectAId,
      url: targetUrl,
      finalUrl: targetUrl,
      statusCode: 200,
      contentHash: 'fw1',
      responseTimeMs: 45,
      title: 'Drain Jetting Manchester',
      wordCount: 750,
      readinessScore: 91,
      structuredDataTypes: ['Service'],
      defects: [{ code: 'missing_h1', severity: 'high', category: 'content', message: 'Missing H1' }],
      dataOrigin: 'live_observed',
    });
    await handle.db.insert(keywords).values({
      id: 'kw_fw_1',
      tenantId,
      projectId: projectAId,
      term: 'high pressure drain jetting',
      cluster: 'jetting',
      intent: 'commercial',
      targetUrl,
      currentRank: 4,
      previousRank: 7,
      dataOrigin: 'live_observed',
    });
    await handle.db.insert(backlinks).values({
      id: 'bl_fw_1',
      tenantId,
      projectId: projectAId,
      sourceDomain: 'trade-press.example',
      sourceUrl: 'https://trade-press.example/drainage',
      targetUrl,
      anchorText: 'drain jetting specialists',
      isDofollow: true,
      domainRank: 58,
      dataOrigin: 'live_observed',
    });

    // 1. Executive KPI Builder + Annotations
    const createDash = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/kpi-dashboards`,
      headers: hdr(ownerCookie),
      payload: {
        name: 'Board SEO KPIs',
        widgets: [
          { label: 'Avg Readiness', metric: 'avg_readiness', targetValue: 85 },
          { label: 'Referring Domains', metric: 'referring_domains', targetValue: 1 },
          { label: 'GSC Clicks (30d)', metric: 'gsc_clicks_30d' },
        ],
      },
    });
    expect(createDash.statusCode).toBe(201);
    const dashId = createDash.json().dashboard.id;

    const addAnn = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/kpi-dashboards/${dashId}/annotations`,
      headers: hdr(ownerCookie),
      payload: { day: '2026-12-15', note: 'Launched jetting landing page', category: 'release' },
    });
    expect(addAnn.statusCode).toBe(201);

    const evalRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectAId}/kpi-dashboards/${dashId}/evaluate`,
      headers: hdr(ownerCookie),
    });
    expect(evalRes.statusCode).toBe(200);
    const widgets = evalRes.json().widgets as Array<{ metric: string; value: number | null; targetMet: boolean | null }>;
    expect(widgets.find((w) => w.metric === 'avg_readiness')?.value).toBe(91);
    expect(widgets.find((w) => w.metric === 'avg_readiness')?.targetMet).toBe(true);
    expect(widgets.find((w) => w.metric === 'referring_domains')?.value).toBe(1);
    expect(widgets.find((w) => w.metric === 'gsc_clicks_30d')?.value).toBeNull(); // honest null when no GSC rows

    // 2. Persisted Strategy Knowledge Graph
    const kgRebuild = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/intelligence/knowledge-graph/rebuild`,
      headers: hdr(ownerCookie),
    });
    expect(kgRebuild.statusCode).toBe(200);
    expect(kgRebuild.json().nodeCount).toBeGreaterThanOrEqual(4);
    expect(kgRebuild.json().edgeCount).toBeGreaterThanOrEqual(3);

    const kgRead = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectAId}/intelligence/knowledge-graph`,
      headers: hdr(ownerCookie),
    });
    expect(kgRead.statusCode).toBe(200);
    expect(kgRead.json().countsByType.page).toBe(1);
    expect(kgRead.json().countsByType.referring_domain).toBe(1);

    // 3. Agency Profitability (project-scoped!)
    const setBill = await app.inject({
      method: 'PUT',
      url: `/api/projects/${projectAId}/agency/billing`,
      headers: hdr(ownerCookie),
      payload: { monthlyRetainerCents: 300000, hourlyCostCents: 10000, currency: 'GBP', targetMarginPct: 60 },
    });
    expect(setBill.statusCode).toBe(200);
    const logWork = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/agency/work-logs`,
      headers: hdr(ownerCookie),
      payload: { minutes: 180, category: 'technical_seo', note: 'Crawl and H1 remediation', directCostCents: 5000 },
    });
    expect(logWork.statusCode).toBe(201);

    const profOwner = await app.inject({ method: 'GET', url: '/api/agency/profitability', headers: hdr(ownerCookie) });
    expect(profOwner.statusCode).toBe(200);
    const profA = profOwner.json().projects.find((p: { projectId: string }) => p.projectId === projectAId);
    expect(profA.laborCostCents).toBe(30000); // 3 hrs * 10000
    expect(profA.totalCostCents).toBe(35000); // 30000 + 5000 direct
    expect(profA.grossProfitCents).toBe(265000);
    expect(profA.onTarget).toBe(true);
    // Project B has no billing profile -> honest null margin
    const profB = profOwner.json().projects.find((p: { projectId: string }) => p.projectId === projectBId);
    expect(profB.monthlyRetainerCents).toBeNull();
    expect(profB.grossMarginPct).toBeNull();

    // Named client only sees Project A in /api/agency/profitability
    const profClient = await app.inject({ method: 'GET', url: '/api/agency/profitability', headers: hdr(clientCookie) });
    expect(profClient.statusCode).toBe(200);
    expect(profClient.json().projects.map((p: { projectId: string }) => p.projectId)).toEqual([projectAId]);

    // 4. Backlink Graph
    const blGraph = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectAId}/authority/backlink-graph`,
      headers: hdr(ownerCookie),
    });
    expect(blGraph.statusCode).toBe(200);
    expect(blGraph.json().summary.referringDomains).toBe(1);
    expect(blGraph.json().summary.dofollowRatioPct).toBe(100);
    expect(blGraph.json().anchorDistribution[0].anchor).toBe('drain jetting specialists');

    // 5. Ecommerce Synchronisation (Shopify + WooCommerce via loopback contract server)
    for (const [provider, cred] of [
      ['shopify', 'shpat_test_token'],
      ['woocommerce', 'ck_test:cs_test'],
    ] as const) {
      const enc = encryptSecret(cred, masterKey);
      await handle.db.insert(encryptedSecrets).values({
        id: `sec_${provider}_1`,
        tenantId,
        projectId: projectAId,
        provider,
        keyName: 'api_key',
        ciphertext: enc.ciphertext,
        iv: enc.iv,
        authTag: enc.authTag,
      });
    }
    const syncShop = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/ecommerce/sync-catalogue`,
      headers: hdr(ownerCookie),
      payload: { platform: 'shopify', storeBaseUrl: contractBaseUrl, currency: 'GBP' },
    });
    expect(syncShop.statusCode).toBe(201);
    expect(syncShop.json().syncedCount).toBe(1);

    const syncWoo = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/ecommerce/sync-catalogue`,
      headers: hdr(ownerCookie),
      payload: { platform: 'woocommerce', storeBaseUrl: contractBaseUrl, currency: 'GBP' },
    });
    expect(syncWoo.statusCode).toBe(201);
    expect(syncWoo.json().syncedCount).toBe(1);

    const listProds = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectAId}/ecommerce/products`,
      headers: hdr(ownerCookie),
    });
    expect(listProds.json().products.length).toBe(2);

    // 6. Universal Action Closure Verification (refuses premature closure -> passes after clean re-audit)
    const oppId = 'opp_close_1';
    await handle.db.insert(opportunities).values({
      id: oppId,
      tenantId,
      projectId: projectAId,
      title: 'Add missing H1 to Jetting page',
      summary: 'Missing H1 defect detected.',
      category: 'technical_fix',
      priorityScore: 90,
      targetUrl,
      status: 'implemented',
    });

    const premature = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/opportunities/${oppId}/verify-closure`,
      headers: hdr(ownerCookie),
    });
    expect(premature.statusCode).toBe(409);

    // Record clean post-action re-audit
    await handle.db.insert(pageAudits).values({
      id: 'aud_fw_2_clean',
      tenantId,
      projectId: projectAId,
      url: targetUrl,
      finalUrl: targetUrl,
      statusCode: 200,
      contentHash: 'fw2',
      responseTimeMs: 38,
      title: 'Drain Jetting Manchester',
      wordCount: 790,
      readinessScore: 99,
      structuredDataTypes: ['Service'],
      defects: [],
      dataOrigin: 'live_observed',
      fetchedAt: new Date(Date.now() + 2000),
    });
    const verified = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/opportunities/${oppId}/verify-closure`,
      headers: hdr(ownerCookie),
    });
    expect(verified.statusCode).toBe(200);
    expect(verified.json().status).toBe('verified');
  });

  it('verifies Ownvero CRM (matching Ownvero/Ownvero-CRM hooks & multi-touch attribution), Ownvero Leads, and Ownvero Automate contracts', async () => {
    // Seed multi-touch revenue journey for Ownvero CRM attribution
    const now = Date.now();
    await handle.db.insert(revenueEvents).values([
      {
        id: 'ev_t1',
        tenantId,
        projectId: projectAId,
        eventType: 'referral',
        sourceChannel: 'ai_referral',
        landingUrl: 'https://alpha.example/guide',
        valueCents: 0,
        externalRef: 'deal_900_t1',
        occurredAt: new Date(now - 5 * 86_400_000),
      },
      {
        id: 'ev_t2',
        tenantId,
        projectId: projectAId,
        eventType: 'enquiry',
        sourceChannel: 'organic_search',
        landingUrl: 'https://alpha.example/guide',
        valueCents: 0,
        externalRef: 'deal_900_t2',
        occurredAt: new Date(now - 2 * 86_400_000),
      },
      {
        id: 'ev_conv',
        tenantId,
        projectId: projectAId,
        eventType: 'conversion',
        sourceChannel: 'direct',
        landingUrl: 'https://alpha.example/guide',
        valueCents: 100001, // odd amount tests exact largest-remainder allocation!
        externalRef: 'deal_900_conv',
        occurredAt: new Date(now - 3600_000),
      },
    ]);

    const attr = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectAId}/integrations/ownvero-crm/attribution?model=u_shaped`,
      headers: hdr(ownerCookie),
    });
    expect(attr.statusCode).toBe(200);
    const totalCredited = (attr.json().rows as Array<{ creditedCents: number }>).reduce((s, r) => s + r.creditedCents, 0);
    expect(totalCredited).toBe(100001);

    // Ownvero CRM outbound signed hook matching Ownvero/Ownvero-CRM `X-Ownvero-CRM-Signature: sha256=<hex>`
    const ownveroCrmSecretRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/integrations/ownvero-crm/webhook-secret`,
      headers: hdr(ownerCookie),
    });
    expect(ownveroCrmSecretRes.statusCode).toBe(201);
    const ownveroCrmSecret = ownveroCrmSecretRes.json().signingSecret as string;

    const syncOut = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/integrations/ownvero-crm/sync-outbound`,
      headers: hdr(ownerCookie),
      payload: {
        hookUrl: `${contractBaseUrl}/api/public/hooks/test-hook`,
        contact: { email: 'lead@client.example', firstName: 'Jane', amount: 1000, currency: 'GBP' },
      },
    });
    expect(syncOut.statusCode).toBe(201);
    const ovDelivery = receivedDeliveries.find((d) => d.path === '/api/public/hooks/test-hook');
    expect(ovDelivery).toBeDefined();
    const expectedOvSig = `sha256=${signHmacSha256Hex(JSON.stringify(ovDelivery!.body), ownveroCrmSecret)}`;
    expect(ovDelivery!.headers['x-ownvero-crm-signature']).toBe(expectedOvSig);
    const ownveroCrmDeliveriesBefore = receivedDeliveries.length;
    for (const hookUrl of ['https://192.168.1.10/api/public/hooks/x', 'http://crm.example/api/public/hooks/x']) {
      const refused = await app.inject({
        method: 'POST', url: `/api/projects/${projectAId}/integrations/ownvero-crm/sync-outbound`, headers: hdr(ownerCookie),
        payload: { hookUrl, contact: { email: 'lead@client.example' } },
      });
      expect(refused.statusCode).toBe(400);
    }
    expect(receivedDeliveries.length).toBe(ownveroCrmDeliveriesBefore);

    // Ownvero Leads: rejects unapproved prospect, delivers approved prospect, honors signed suppression callback
    const prosSecret = (
      await app.inject({
        method: 'POST',
        url: `/api/projects/${projectAId}/integrations/ownvero-leads/signing-secret`,
        headers: hdr(ownerCookie),
      })
    ).json().secret as string;

    const createProspect = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/authority/prospects`,
      headers: hdr(ownerCookie),
      payload: {
        kind: 'unlinked_mention',
        targetUrl: 'https://alpha.example/guide',
        referringDomain: 'journal.example',
        referringUrl: 'https://journal.example/post',
        draftPitch: 'Hi editor, please add a link.',
      },
    });
    expect(createProspect.statusCode).toBe(201);
    const prospectId = createProspect.json().prospect.id;

    // Must fail closed before human approval
    const unapproved = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/integrations/ownvero-leads/handoff`,
      headers: hdr(ownerCookie),
      payload: { prospectId, endpointUrl: `${contractBaseUrl}/ownvero-leads/handoff` },
    });
    expect(unapproved.statusCode).toBe(409);
    const csvBefore = await app.inject({ method: 'GET', url: `/api/projects/${projectAId}/integrations/ownvero-leads/export.csv`, headers: hdr(ownerCookie) });
    expect(csvBefore.statusCode).toBe(200);
    expect(csvBefore.body).not.toContain(prospectId); // unapproved prospects never leave Ownvero Rank

    // Approve prospect then handoff
    await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectAId}/authority/prospects/${prospectId}`,
      headers: hdr(ownerCookie),
      payload: { status: 'approved' },
    });
    const handedOff = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/integrations/ownvero-leads/handoff`,
      headers: hdr(ownerCookie),
      payload: { prospectId, endpointUrl: `${contractBaseUrl}/ownvero-leads/handoff` },
    });
    expect(handedOff.statusCode).toBe(201);

    // Ownvero Leads CSV interchange (columns accepted by Ownvero Leads contact_data.csv_rows)
    const csv = await app.inject({ method: 'GET', url: `/api/projects/${projectAId}/integrations/ownvero-leads/export.csv`, headers: hdr(ownerCookie) });
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    const csvLines = csv.body.trim().split('\r\n');
    expect(csvLines[0]).toBe('company,website,source_url,relationship_type,relationship_status,permission_status,lead_id,date_observed');
    expect(csvLines.some((l) => l.includes(prospectId) && l.includes('Handed off'))).toBe(true);
    if (process.env.OWNVERO_RANK_OWNVERO_LEADS_CSV_OUT) fs.writeFileSync(process.env.OWNVERO_RANK_OWNVERO_LEADS_CSV_OUT, csv.body);
    const csvCrossProject = await app.inject({ method: 'GET', url: `/api/projects/${projectBId}/integrations/ownvero-leads/export.csv`, headers: hdr(ownerCookie) });
    expect(csvCrossProject.body).not.toContain(prospectId);

    // Signed inbound suppression webhook from Ownvero Leads
    const ts = String(Math.floor(Date.now() / 1000));
    const suppressBody = JSON.stringify({ prospectId, outcome: 'suppressed', note: 'Domain opted out' });
    const badCb = await app.inject({
      method: 'POST',
      url: `/api/webhooks/ownvero-leads/${projectAId}`,
      headers: { 'content-type': 'application/json', 'x-ownvero-rank-timestamp': ts, 'x-ownvero-rank-signature': 'sha256=bad' },
      payload: suppressBody,
    });
    expect(badCb.statusCode).toBe(401);

    const goodCb = await app.inject({
      method: 'POST',
      url: `/api/webhooks/ownvero-leads/${projectAId}`,
      headers: {
        'content-type': 'application/json',
        'x-ownvero-rank-timestamp': ts,
        'x-ownvero-rank-signature': `sha256=${signHmacSha256Hex(`${ts}.${suppressBody}`, prosSecret)}`,
      },
      payload: suppressBody,
    });
    expect(goodCb.statusCode).toBe(200);
    expect(goodCb.json().status).toBe('dismissed');

    // Ownvero Automate: scoped delegation matching the real `POST /api/webhook` run contract, task-view sync and signed relay callback
    const delegate = (payload: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: `/api/projects/${projectAId}/integrations/workforce-os/delegate`,
        headers: hdr(ownerCookie),
        payload,
      });
    const delegatePayload = {
      endpointUrl: `${contractBaseUrl}/api/webhook`,
      agentId: wfosAgentId,
      channel: 'seo-briefs',
      objective: 'Draft schema patch for Jetting service',
      allowedCapabilities: ['read_project_evidence'],
      budgetCeilingCents: 250,
      idempotencyKey: 'jetting-schema-2026-12',
    };

    // Disconnected state: no signing secret or service key -> fail closed, nothing dispatched
    const deliveriesBefore = receivedDeliveries.filter((d) => d.path === '/api/webhook').length;
    const unconfigured = await delegate(delegatePayload);
    expect(unconfigured.statusCode).toBe(409);
    expect(unconfigured.json().error).toContain('INTEGRATION_NOT_CONFIGURED');
    expect(receivedDeliveries.filter((d) => d.path === '/api/webhook').length).toBe(deliveriesBefore);

    const wfSecretRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/integrations/workforce-os/signing-secret`,
      headers: hdr(ownerCookie),
    });
    expect(wfSecretRes.statusCode).toBe(201);
    expect(wfSecretRes.json().webhookEndpoint).toBe(`/api/webhooks/workforce-os/${projectAId}`);
    const wfSecret = wfSecretRes.json().secret as string;
    expect(wfSecret.length).toBeGreaterThanOrEqual(32);
    wfosWebhookSecret = wfSecret; // operator sets this as WEBHOOK_SECRET on the Ownvero Automate installation

    // Signing secret alone is not enough: the service bearer is also required
    expect((await delegate(delegatePayload)).statusCode).toBe(409);
    const storeKey = await app.inject({
      method: 'POST',
      url: '/api/secrets',
      headers: hdr(ownerCookie),
      payload: { provider: 'workforce_os', keyName: 'api_key', value: wfosServiceToken, projectId: projectAId },
    });
    expect(storeKey.statusCode).toBe(201);

    // Validation: wrong webhook path and non-UUID assignment are rejected before any dispatch
    expect((await delegate({ ...delegatePayload, endpointUrl: `${contractBaseUrl}/workforce-os/tasks` })).statusCode).toBe(400);
    expect((await delegate({ ...delegatePayload, agentId: 'not-a-uuid' })).statusCode).toBe(400);
    // Internal, metadata and plain-HTTP destinations are refused before any task or receipt exists.
    for (const endpointUrl of ['https://10.0.0.5/api/webhook', 'https://169.254.169.254/api/webhook', 'http://workforce.example/api/webhook']) {
      const refused = await delegate({ ...delegatePayload, endpointUrl });
      expect(refused.statusCode).toBe(400);
    }
    expect(receivedDeliveries.filter((d) => d.path === '/api/webhook').length).toBe(deliveriesBefore);

    const delRes = await delegate(delegatePayload);
    expect(delRes.statusCode).toBe(201);
    const taskId = delRes.json().taskId as string;
    const externalTaskId = delRes.json().externalTaskId as string;
    expect(taskId).toMatch(/^wft_/);
    expect(externalTaskId).toMatch(UUID_RE);

    // The delivered request is exactly what Ownvero Automate verifies (headers + strict run body)
    const wfDelivery = receivedDeliveries.filter((d) => d.path === '/api/webhook').at(-1)!;
    expect(wfDelivery.headers.authorization).toBe(`Bearer ${wfosServiceToken}`);
    expect(String(wfDelivery.headers['x-ov-timestamp'])).toMatch(/^\d{10}$/);
    expect(String(wfDelivery.headers['x-ov-signature'])).toMatch(/^[0-9a-f]{64}$/);
    expect(wfDelivery.headers['x-ownvero-rank-signature']).toBeUndefined();
    expect(wfDelivery.body).toMatchObject({ type: 'run', id: wfosAgentId, channel: 'seo-briefs', dryRun: false });
    expect(Object.keys(wfDelivery.body as object).sort()).toEqual(['channel', 'dryRun', 'id', 'input', 'key', 'type']);
    if (process.env.OWNVERO_RANK_WFOS_DELIVERY_OUT) fs.writeFileSync(process.env.OWNVERO_RANK_WFOS_DELIVERY_OUT, JSON.stringify(wfDelivery.body));

    // Idempotency: same request key returns the original delegation without a second dispatch
    const deliveriesAfterFirst = receivedDeliveries.filter((d) => d.path === '/api/webhook').length;
    const dup = await delegate(delegatePayload);
    expect(dup.statusCode).toBe(200);
    expect(dup.json()).toMatchObject({ duplicate: true, taskId, externalTaskId });
    expect(receivedDeliveries.filter((d) => d.path === '/api/webhook').length).toBe(deliveriesAfterFirst);

    // Failure handling: Ownvero Automate rejects a wrong secret -> Ownvero Rank task fails closed with a failed receipt
    wfosWebhookSecret = 'x'.repeat(40);
    const rejected = await delegate({ ...delegatePayload, idempotencyKey: 'rotated-secret-attempt' });
    expect(rejected.statusCode).toBe(502);
    expect(rejected.json().httpStatus).toBe(403);
    wfosWebhookSecret = wfSecret;

    // Task-view sync (GET /api/tasks/:id) maps A2A states and closes the Ownvero Rank task
    const sync = () =>
      app.inject({
        method: 'POST',
        url: `/api/projects/${projectAId}/integrations/workforce-os/tasks/${taskId}/sync`,
        headers: hdr(ownerCookie),
      });
    const working = await sync();
    expect(working.statusCode).toBe(200);
    expect(working.json()).toMatchObject({ status: 'running', remoteState: 'TASK_STATE_WORKING', final: false });
    wfosTaskStates.set(externalTaskId, 'review');
    expect((await sync()).json().status).toBe('awaiting_approval');
    wfosTaskStates.set(externalTaskId, 'completed');
    const done = await sync();
    expect(done.json()).toMatchObject({ status: 'completed', remoteState: 'TASK_STATE_COMPLETED', final: true });
    // Cross-project sync of the same task id is denied
    const crossSync = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectBId}/integrations/workforce-os/tasks/${taskId}/sync`,
      headers: hdr(ownerCookie),
    });
    expect(crossSync.statusCode).toBe(404);

    // Signed relay callback (Ownvero Rank-native): bad signature, replay and closed-task protections
    const second = await delegate({ ...delegatePayload, idempotencyKey: 'second-task' });
    expect(second.statusCode).toBe(201);
    const secondTaskId = second.json().taskId as string;
    const wfBody = JSON.stringify({ taskId: secondTaskId, status: 'completed', costCents: 12, summary: 'Schema draft ready' });
    const wfHeaders = (body: string, secret: string) => ({
      'content-type': 'application/json',
      'x-ownvero-rank-timestamp': ts,
      'x-ownvero-rank-signature': `sha256=${signHmacSha256Hex(`${ts}.${body}`, secret)}`,
    });
    const badSig = await app.inject({ method: 'POST', url: `/api/webhooks/workforce-os/${projectAId}`, headers: wfHeaders(wfBody, 'wrong-secret'), payload: wfBody });
    expect(badSig.statusCode).toBe(401);
    const noTs = await app.inject({
      method: 'POST',
      url: `/api/webhooks/workforce-os/${projectAId}`,
      headers: { 'content-type': 'application/json', 'x-ownvero-rank-signature': `sha256=${signHmacSha256Hex(wfBody, wfSecret)}` },
      payload: wfBody,
    });
    expect(noTs.statusCode).toBe(401);
    const crossProject = await app.inject({ method: 'POST', url: `/api/webhooks/workforce-os/${projectBId}`, headers: wfHeaders(wfBody, wfSecret), payload: wfBody });
    expect(crossProject.statusCode).toBe(401); // project B has no Ownvero Automate secret
    const wfCb = await app.inject({ method: 'POST', url: `/api/webhooks/workforce-os/${projectAId}`, headers: wfHeaders(wfBody, wfSecret), payload: wfBody });
    expect(wfCb.statusCode).toBe(200);
    expect(wfCb.json().status).toBe('completed');
    const replay = await app.inject({ method: 'POST', url: `/api/webhooks/workforce-os/${projectAId}`, headers: wfHeaders(wfBody, wfSecret), payload: wfBody });
    expect(replay.statusCode).toBe(409);
    expect(replay.json().error).toContain('REPLAY_REJECTED');
    const lateBody = JSON.stringify({ taskId: secondTaskId, status: 'failed', deliveryKey: 'late-1' });
    const late = await app.inject({ method: 'POST', url: `/api/webhooks/workforce-os/${projectAId}`, headers: wfHeaders(lateBody, wfSecret), payload: lateBody });
    expect(late.statusCode).toBe(404); // closed tasks cannot be reopened by a later callback

    const receipts = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectAId}/integrations/sibling-receipts`,
      headers: hdr(ownerCookie),
    });
    expect(receipts.json().receipts.length).toBeGreaterThanOrEqual(5);
  });

  it('verifies full OAuth 2.0 PKCE initiation, replay protection, callback exchange, renewal, revocation, render-crawl, client revocation, and emergency suspension', async () => {
    // Store client_id & client_secret for google_gsc
    for (const [keyName, val] of [
      ['client_id', 'cid_test_google_gsc'],
      ['client_secret', 'csec_test_google_gsc'],
    ] as const) {
      const enc = encryptSecret(val, masterKey);
      await handle.db.insert(encryptedSecrets).values({
        id: `sec_google_gsc_${keyName}`,
        tenantId,
        projectId: projectAId,
        provider: 'google_gsc',
        keyName,
        ciphertext: enc.ciphertext,
        iv: enc.iv,
        authTag: enc.authTag,
      });
    }

    // 1. OAuth PKCE initiate
    const init = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/integrations/google_gsc/oauth/initiate`,
      headers: hdr(ownerCookie),
      payload: { redirectUri: 'http://127.0.0.1:5173/oauth/callback' },
    });
    expect(init.statusCode).toBe(201);
    const state = init.json().state as string;
    expect(init.json().authorizationUrl).toContain('code_challenge_method=S256');
    expect(init.json().authorizationUrl).toContain(`state=${state}`);

    // 2. Callback exchange succeeds once and rejects replay!
    const cb = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/integrations/google_gsc/oauth/callback`,
      headers: hdr(ownerCookie),
      payload: { state, code: 'auth_code_123', tokenEndpoint: `${contractBaseUrl}/oauth/token` },
    });
    expect(cb.statusCode).toBe(201);
    expect(cb.json().connected).toBe(true);

    const replay = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/integrations/google_gsc/oauth/callback`,
      headers: hdr(ownerCookie),
      payload: { state, code: 'auth_code_123', tokenEndpoint: `${contractBaseUrl}/oauth/token` },
    });
    expect(replay.statusCode).toBe(409);

    // 3. Forced refresh rotates token
    const refreshed = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/integrations/google_gsc/refresh-oauth`,
      headers: hdr(ownerCookie),
      payload: { force: true, tokenEndpoint: `${contractBaseUrl}/oauth/token` },
    });
    expect(refreshed.statusCode).toBe(200);
    expect(refreshed.json().refreshed).toBe(true);

    // 4. Revocation calls remote endpoint and removes encrypted secrets
    const revoked = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/integrations/google_gsc/oauth/revoke`,
      headers: hdr(ownerCookie),
      payload: { revocationEndpoint: `${contractBaseUrl}/oauth/revoke` },
    });
    expect(revoked.statusCode).toBe(200);
    expect(revoked.json().remoteRevoked).toBe(true);
    expect(revoked.json().removedSecretCount).toBe(2);

    // 5. Isolated JS rendered crawl API persists hydrated audit
    const renderRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/audits/render-crawl`,
      headers: hdr(ownerCookie),
      payload: { url: `${contractBaseUrl}/render-spa`, settleMs: 300 },
    });
    expect(renderRes.statusCode).toBe(201);
    expect(renderRes.json().title).toBe('Hydrated SEO Page');
    expect(renderRes.json().renderedDiff.changes.some((c: { field: string }) => c.field === 'title')).toBe(true);

    // 6. Named client isolation + immediate revocation check
    const clientAOk = await app.inject({ method: 'GET', url: `/api/projects/${projectAId}/kpi-dashboards`, headers: hdr(clientCookie) });
    expect(clientAOk.statusCode).toBe(200);
    const clientBDenied = await app.inject({ method: 'GET', url: `/api/projects/${projectBId}/kpi-dashboards`, headers: hdr(clientCookie) });
    expect(clientBDenied.statusCode).toBe(403);
    const clientWriteDenied = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/audits/render-crawl`,
      headers: hdr(clientCookie),
      payload: { url: `${contractBaseUrl}/render-spa` },
    });
    expect(clientWriteDenied.statusCode).toBe(403);

    // Revoke client's access to Project A -> immediately returns 403!
    const revokeClient = await app.inject({
      method: 'DELETE',
      url: `/api/auth/project-memberships/${projectAId}/${clientUserId}`,
      headers: hdr(ownerCookie),
    });
    expect(revokeClient.statusCode).toBe(200);
    const clientAAfterRevoke = await app.inject({ method: 'GET', url: `/api/projects/${projectAId}/kpi-dashboards`, headers: hdr(clientCookie) });
    expect(clientAAfterRevoke.statusCode).toBe(403);

    // 7. Emergency suspension blocks EVERY V2.1 execution path with HTTP 423
    const suspend = await app.inject({
      method: 'POST',
      url: '/api/admin/emergency-suspend',
      headers: hdr(ownerCookie),
      payload: { reason: 'Exhaustive suspension check' },
    });
    expect(suspend.statusCode).toBe(200);

    for (const [url, payload] of [
      [`/api/projects/${projectAId}/audits/render-crawl`, { url: `${contractBaseUrl}/render-spa` }],
      [`/api/projects/${projectAId}/ecommerce/sync-catalogue`, { platform: 'shopify', storeBaseUrl: contractBaseUrl }],
      [`/api/projects/${projectAId}/integrations/google_gsc/oauth/initiate`, { redirectUri: 'http://127.0.0.1:5173/cb' }],
      [`/api/projects/${projectAId}/integrations/ownvero-crm/sync-outbound`, { hookUrl: `${contractBaseUrl}/h`, contact: { email: 'a@b.c' } }],
      [`/api/projects/${projectAId}/integrations/ownvero-leads/handoff`, { prospectId: 'p1', endpointUrl: `${contractBaseUrl}/p` }],
      [`/api/projects/${projectAId}/integrations/workforce-os/delegate`, { endpointUrl: `${contractBaseUrl}/api/webhook`, agentId: wfosAgentId, objective: 'test' }],
    ] as const) {
      const blocked = await app.inject({ method: 'POST', url, headers: hdr(ownerCookie), payload });
      expect(blocked.statusCode).toBe(423);
    }

    await app.inject({
      method: 'POST',
      url: '/api/admin/emergency-resume',
      headers: hdr(ownerCookie),
      payload: { note: 'Resumed after verification' },
    });
  }, 30_000);
});
