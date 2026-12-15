import crypto from 'node:crypto';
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
} from '@signal/db';
import { signHmacSha256Hex } from '@signal/content-execution';
import { buildApiServer } from './app.js';

describe('SIGNAL V2.1 final workflows, Ownvero sibling contracts, OAuth lifecycle & exhaustive isolation', () => {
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

  const hdr = (cookie: string) => ({
    cookie,
    'x-signal-tenant': tenantId,
    'x-requested-with': 'signal',
  });

  beforeAll(async () => {
    process.env.SIGNAL_ALLOW_LOOPBACK_INTEGRATIONS_FOR_TESTS = '1';
    process.env.SIGNAL_ALLOW_LOOPBACK_RENDER_FOR_TESTS = '1';

    // Controlled loopback contract server standing in for Shopify, WooCommerce, OVELIO, PROSPECTRA, Workforce OS, and OAuth 2.0 IdP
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
    delete process.env.SIGNAL_ALLOW_LOOPBACK_INTEGRATIONS_FOR_TESTS;
    delete process.env.SIGNAL_ALLOW_LOOPBACK_RENDER_FOR_TESTS;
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
      rel: 'dofollow',
      domainAuthority: 58,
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

  it('verifies OVELIO (matching Ownvero/OVELIO hooks & multi-touch attribution), PROSPECTRA, and AI Workforce OS contracts', async () => {
    // Seed multi-touch revenue journey for OVELIO attribution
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
        currency: 'GBP',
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
        currency: 'GBP',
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
        currency: 'GBP',
        externalRef: 'deal_900_conv',
        occurredAt: new Date(now - 3600_000),
      },
    ]);

    const attr = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectAId}/integrations/ovelio/attribution?model=u_shaped`,
      headers: hdr(ownerCookie),
    });
    expect(attr.statusCode).toBe(200);
    const totalCredited = (attr.json().rows as Array<{ creditedCents: number }>).reduce((s, r) => s + r.creditedCents, 0);
    expect(totalCredited).toBe(100001);

    // OVELIO outbound signed hook matching Ownvero/OVELIO `X-OVELIO-Signature: sha256=<hex>`
    const ovelioSecretRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/integrations/ovelio/webhook-secret`,
      headers: hdr(ownerCookie),
    });
    expect(ovelioSecretRes.statusCode).toBe(201);
    const ovelioSecret = ovelioSecretRes.json().signingSecret as string;

    const syncOut = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/integrations/ovelio/sync-outbound`,
      headers: hdr(ownerCookie),
      payload: {
        hookUrl: `${contractBaseUrl}/api/public/hooks/test-hook`,
        contact: { email: 'lead@client.example', firstName: 'Jane', amount: 1000, currency: 'GBP' },
      },
    });
    expect(syncOut.statusCode).toBe(201);
    const ovDelivery = receivedDeliveries.find((d) => d.path === '/api/public/hooks/test-hook');
    expect(ovDelivery).toBeDefined();
    const expectedOvSig = `sha256=${signHmacSha256Hex(JSON.stringify(ovDelivery!.body), ovelioSecret)}`;
    expect(ovDelivery!.headers['x-ovelio-signature']).toBe(expectedOvSig);

    // PROSPECTRA: rejects unapproved prospect, delivers approved prospect, honors signed suppression callback
    const prosSecret = (
      await app.inject({
        method: 'POST',
        url: `/api/projects/${projectAId}/integrations/prospectra/signing-secret`,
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
      url: `/api/projects/${projectAId}/integrations/prospectra/handoff`,
      headers: hdr(ownerCookie),
      payload: { prospectId, endpointUrl: `${contractBaseUrl}/prospectra/handoff` },
    });
    expect(unapproved.statusCode).toBe(409);

    // Approve prospect then handoff
    await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectAId}/authority/prospects/${prospectId}`,
      headers: hdr(ownerCookie),
      payload: { status: 'approved' },
    });
    const handedOff = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/integrations/prospectra/handoff`,
      headers: hdr(ownerCookie),
      payload: { prospectId, endpointUrl: `${contractBaseUrl}/prospectra/handoff` },
    });
    expect(handedOff.statusCode).toBe(201);

    // Signed inbound suppression webhook from PROSPECTRA
    const ts = String(Math.floor(Date.now() / 1000));
    const suppressBody = JSON.stringify({ prospectId, outcome: 'suppressed', note: 'Domain opted out' });
    const badCb = await app.inject({
      method: 'POST',
      url: `/api/webhooks/prospectra/${projectAId}`,
      headers: { 'content-type': 'application/json', 'x-signal-timestamp': ts, 'x-signal-signature': 'sha256=bad' },
      payload: suppressBody,
    });
    expect(badCb.statusCode).toBe(401);

    const goodCb = await app.inject({
      method: 'POST',
      url: `/api/webhooks/prospectra/${projectAId}`,
      headers: {
        'content-type': 'application/json',
        'x-signal-timestamp': ts,
        'x-signal-signature': `sha256=${signHmacSha256Hex(`${ts}.${suppressBody}`, prosSecret)}`,
      },
      payload: suppressBody,
    });
    expect(goodCb.statusCode).toBe(200);
    expect(goodCb.json().status).toBe('dismissed');

    // AI Workforce OS: scoped delegation + signed completion callback
    const wfSecret = (
      await app.inject({
        method: 'POST',
        url: `/api/projects/${projectAId}/integrations/workforce-os/signing-secret`,
        headers: hdr(ownerCookie),
      })
    ).json().secret as string;

    const delRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/integrations/workforce-os/delegate`,
      headers: hdr(ownerCookie),
      payload: {
        endpointUrl: `${contractBaseUrl}/workforce-os/tasks`,
        objective: 'Draft schema patch for Jetting service',
        allowedCapabilities: ['read_project_evidence'],
        budgetCeilingCents: 250,
      },
    });
    expect(delRes.statusCode).toBe(201);
    const taskId = delRes.json().taskId as string;

    const wfBody = JSON.stringify({ taskId, status: 'completed', costCents: 12, summary: 'Schema draft ready' });
    const wfCb = await app.inject({
      method: 'POST',
      url: `/api/webhooks/workforce-os/${projectAId}`,
      headers: {
        'content-type': 'application/json',
        'x-signal-timestamp': ts,
        'x-signal-signature': `sha256=${signHmacSha256Hex(`${ts}.${wfBody}`, wfSecret)}`,
      },
      payload: wfBody,
    });
    expect(wfCb.statusCode).toBe(200);
    expect(wfCb.json().status).toBe('completed');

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
      [`/api/projects/${projectAId}/integrations/ovelio/sync-outbound`, { hookUrl: `${contractBaseUrl}/h`, contact: { email: 'a@b.c' } }],
      [`/api/projects/${projectAId}/integrations/prospectra/handoff`, { prospectId: 'p1', endpointUrl: `${contractBaseUrl}/p` }],
      [`/api/projects/${projectAId}/integrations/workforce-os/delegate`, { endpointUrl: `${contractBaseUrl}/w`, objective: 'test' }],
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
