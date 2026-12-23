import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestDatabase, type DatabaseHandle } from '@ownvero-rank/db';
import { publishViaConnector, rollbackViaConnector } from '@ownvero-rank/content-execution';
import { buildApiServer } from './app.js';

describe('V2.1 Platform Depth: Ghost/Webflow/Shopify connectors, editorial comments/coverage, link intersect, NAP, review inbox & commerce reconciliation', () => {
  let handle: DatabaseHandle;
  let app: FastifyInstance;
  let cookie: string;
  let tenantId: string;
  let projectId: string;
  const masterKey = crypto.randomBytes(32).toString('hex');
  const hdr = () => ({ cookie, 'x-ownvero-rank-tenant': tenantId, 'x-requested-with': 'ownvero-rank' });

  beforeAll(async () => {
    handle = await createTestDatabase();
    app = await buildApiServer({ db: handle.db, masterKey });
    const boot = await app.inject({
      method: 'POST',
      url: '/api/auth/bootstrap',
      payload: { email: 'lead@depth.test', name: 'Platform Lead', password: 'Strong-Password-2026!', workspaceName: 'Depth Suite' },
    });
    cookie = String(boot.headers['set-cookie']).split(';')[0]!;
    tenantId = boot.json().memberships[0].tenantId;
    const proj = await app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: hdr(),
      payload: { name: 'Harbourline', primaryDomain: 'harbourline.example' },
    });
    projectId = proj.json().project.id;
  });

  afterAll(async () => {
    await app?.close();
    await handle?.close();
  });

  it('publishes and rolls back via Ghost, Webflow, and Shopify connectors under version-bound factual gates', async () => {
    const common = {
      title: 'Drain Relining Overview',
      markdownBody: 'Harbourline provides no-dig drain relining across Bristol.',
      sourceEvidenceText: 'Harbourline provides no-dig drain relining across Bristol.',
      brandName: 'Harbourline',
      documentVersion: 1,
      approvedContentVersion: 1,
      approvalStatus: 'approved',
    };

    // Ghost
    const ghostPub = await publishViaConnector({
      ...common,
      connector: { kind: 'ghost', siteUrl: 'https://blog.harbourline.example' },
      credential: '64a1b2c3d4e5f60708090a0b:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      fetchImpl: (async () =>
        new Response(JSON.stringify({ posts: [{ id: '64f1234567890abcdef12345', url: 'https://blog.harbourline.example/drain-relining/', status: 'published', updated_at: '2026-12-15T00:00:00.000Z' }] }), { status: 201 })) as typeof fetch,
    });
    expect(ghostPub.confirmation).toBe('ghost_published');
    expect(ghostPub.verified).toBe(true);
    const ghostRb = await rollbackViaConnector({
      connectorKind: 'ghost',
      credential: '64a1b2c3d4e5f60708090a0b:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      rollbackMetadata: ghostPub.rollbackMetadata,
      previousMarkdown: 'Previous body',
      fetchImpl: (async () => new Response(JSON.stringify({ posts: [{ id: ghostPub.externalId, status: 'draft' }] }), { status: 200 })) as typeof fetch,
    });
    expect(ghostRb.rolledBack).toBe(true);

    // Webflow
    const wfPub = await publishViaConnector({
      ...common,
      connector: { kind: 'webflow', siteUrl: 'https://harbourline.example', collectionId: 'col_12345678' },
      credential: 'wf_token_secret',
      fetchImpl: (async () =>
        new Response(JSON.stringify({ id: 'item_999', fieldData: { slug: 'drain-relining-overview' } }), { status: 200 })) as typeof fetch,
    });
    expect(wfPub.confirmation).toBe('webflow_item_created');
    const wfRb = await rollbackViaConnector({
      connectorKind: 'webflow',
      credential: 'wf_token_secret',
      rollbackMetadata: wfPub.rollbackMetadata,
      previousMarkdown: 'Previous body',
      fetchImpl: (async () => new Response(JSON.stringify({ id: 'item_999', isDraft: true }), { status: 200 })) as typeof fetch,
    });
    expect(wfRb.rolledBack).toBe(true);

    // Shopify
    const shPub = await publishViaConnector({
      ...common,
      connector: { kind: 'shopify', shopDomain: 'https://harbourline.myshopify.com', blogId: 8421902 },
      credential: 'shpat_secret_token',
      fetchImpl: (async () =>
        new Response(JSON.stringify({ article: { id: 551122, handle: 'drain-relining', published_at: '2026-12-15T00:00:00Z' } }), { status: 201 })) as typeof fetch,
    });
    expect(shPub.confirmation).toBe('shopify_published');
    const shRb = await rollbackViaConnector({
      connectorKind: 'shopify',
      credential: 'shpat_secret_token',
      rollbackMetadata: shPub.rollbackMetadata,
      previousMarkdown: 'Previous body',
      fetchImpl: (async () => new Response(JSON.stringify({ article: { id: 551122, published_at: null } }), { status: 200 })) as typeof fetch,
    });
    expect(shRb.rolledBack).toBe(true);
  });

  it('supports revision-bound editorial comments and dynamic competitor coverage unaffected by keyword stuffing', async () => {
    const docRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/content`,
      headers: hdr(),
      payload: { title: 'Relining Guide', targetUrl: 'https://harbourline.example/guide', targetQuery: 'drain relining', bodyMarkdown: 'CCTV inspection before resin curing.' },
    });
    expect(docRes.statusCode).toBe(201);
    const docId = docRes.json().document.id;

    const cmt = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/content/${docId}/comments`,
      headers: hdr(),
      payload: { body: 'Verify 50-year resin warranty wording before approval.' },
    });
    expect(cmt.statusCode).toBe(201);
    const commentId = cmt.json().comment.id;

    const resolved = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectId}/content/${docId}/comments/${commentId}`,
      headers: hdr(),
      payload: { resolved: true },
    });
    expect(resolved.statusCode).toBe(200);
    expect(resolved.json().comment.resolvedAt).not.toBeNull();

    // Dynamic competitor coverage: deselecting comp2 removes its unique topic, and repeating a keyword does not inflate score
    const covBoth = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/content/competitor-coverage`,
      headers: hdr(),
      payload: {
        draftMarkdown: 'CCTV inspection '.repeat(20),
        competitors: [
          { url: 'https://rival1.example/a', selected: true, topics: ['CCTV inspection', 'Root cutting'] },
          { url: 'https://rival2.example/b', selected: true, topics: ['CCTV inspection', 'Excavation permits'] },
        ],
      },
    });
    expect(covBoth.json().coveredCount).toBe(1);
    expect(covBoth.json().totalTopics).toBe(3);

    const covOne = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/content/competitor-coverage`,
      headers: hdr(),
      payload: {
        draftMarkdown: 'CCTV inspection',
        competitors: [
          { url: 'https://rival1.example/a', selected: true, topics: ['CCTV inspection', 'Root cutting'] },
          { url: 'https://rival2.example/b', selected: false, topics: ['CCTV inspection', 'Excavation permits'] },
        ],
      },
    });
    expect(covOne.json().totalTopics).toBe(2);
    expect(covOne.json().missingTopics.map((m: { topic: string }) => m.topic)).toEqual(['Root cutting']);
  });

  it('computes Link Intersect and gates outreach prospects behind explicit human approval', async () => {
    const intersect = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/authority/link-intersect`,
      headers: hdr(),
      payload: {
        minCompetitors: 2,
        competitorBacklinks: [
          { competitorDomain: 'rival1.example', referringDomains: [{ domain: 'trade-press.example', domainRank: 72 }, { domain: 'only-one.example', domainRank: 50 }] },
          { competitorDomain: 'rival2.example', referringDomains: [{ domain: 'trade-press.example', domainRank: 72 }] },
        ],
      },
    });
    expect(intersect.statusCode).toBe(200);
    expect(intersect.json().domains.map((d: { referringDomain: string }) => d.referringDomain)).toEqual(['trade-press.example']);

    const pRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/authority/prospects`,
      headers: hdr(),
      payload: {
        kind: 'link_intersect',
        targetUrl: 'https://harbourline.example/guide',
        referringDomain: 'trade-press.example',
        draftPitch: 'Hi editor, sharing our updated UK drainage engineering reference.',
      },
    });
    expect(pRes.statusCode).toBe(201);
    const prospectId = pRes.json().prospect.id;

    // Cannot mark sent_manual before approval
    const blocked = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectId}/authority/prospects/${prospectId}`,
      headers: hdr(),
      payload: { status: 'sent_manual' },
    });
    expect(blocked.statusCode).toBe(409);

    // Approve first, then mark sent_manual
    expect((await app.inject({ method: 'PATCH', url: `/api/projects/${projectId}/authority/prospects/${prospectId}`, headers: hdr(), payload: { status: 'approved' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'PATCH', url: `/api/projects/${projectId}/authority/prospects/${prospectId}`, headers: hdr(), payload: { status: 'sent_manual' } })).statusCode).toBe(200);
  });

  it('checks NAP consistency, blocks stale review replies after review edits, and reconciles Schema.org Product offers', async () => {
    // 1. NAP check
    const nap = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/local/nap`,
      headers: hdr(),
      payload: {
        canonical: { name: 'Harbourline Drainage', address: '14 Dock Road, Bristol BS1 4AA', phone: '+44 117 496 0100', website: 'https://harbourline.example' },
        listings: [
          { directory: 'Google Business Profile', observedName: 'Harbourline Drainage', observedAddress: '14 Dock Road, Bristol BS1 4AA', observedPhone: '+441174960100', observedWebsite: 'https://www.harbourline.example/' },
          { directory: 'Yell', observedName: 'Harbourline Drainage', observedAddress: '14 Dock Road, Bristol BS1 4AA', observedPhone: '+44 117 999 0000', observedWebsite: 'https://harbourline.example' },
        ],
      },
    });
    expect(nap.statusCode).toBe(201);
    expect(nap.json().consistent).toBe(1);
    expect(nap.json().mismatched).toBe(1);

    // 2. Review inbox stale-response guard
    const revIn = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/local/reviews`,
      headers: hdr(),
      payload: {
        reviews: [{
          locationId: 'loc_bristol',
          locationName: 'Bristol Depot',
          externalReviewId: 'gbp_rev_1',
          reviewerName: 'Sam Patel',
          rating: 5,
          reviewText: 'Prompt CCTV survey and clear report.',
          publishedAt: '2026-12-10T10:00:00Z',
        }],
      },
    });
    const reviewId = revIn.json().reviews[0].id;
    await app.inject({ method: 'PATCH', url: `/api/projects/${projectId}/local/reviews/${reviewId}/draft`, headers: hdr(), payload: { draftReply: 'Thank you Sam!' } });
    await app.inject({ method: 'POST', url: `/api/projects/${projectId}/local/reviews/${reviewId}/approve`, headers: hdr() });

    // Customer edits review -> status becomes stale and mark-posted is blocked (409)!
    await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/local/reviews`,
      headers: hdr(),
      payload: {
        reviews: [{
          locationId: 'loc_bristol',
          locationName: 'Bristol Depot',
          externalReviewId: 'gbp_rev_1',
          reviewerName: 'Sam Patel',
          rating: 3,
          reviewText: 'Survey was prompt but invoice arrived late.',
          publishedAt: '2026-12-10T10:00:00Z',
        }],
      },
    });
    const blockedPost = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/local/reviews/${reviewId}/mark-posted`, headers: hdr(), payload: {} });
    expect(blockedPost.statusCode).toBe(409);

    // 3. Ecommerce Schema.org Product/Offer reconciliation
    const ecom = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/ecommerce/reconcile-catalogue`,
      headers: hdr(),
      payload: {
        items: [
          {
            sku: 'CAM-100',
            landingUrl: 'https://harbourline.example/shop/cam-100',
            feedPrice: 299,
            feedCurrency: 'GBP',
            feedAvailability: 'in_stock',
            pageHtml: `<html><head><script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","sku":"CAM-100","name":"Pipe Camera","offers":{"@type":"Offer","price":"299.00","priceCurrency":"GBP","availability":"https://schema.org/InStock"}}</script></head><body></body></html>`,
          },
          {
            sku: 'CAM-200',
            landingUrl: 'https://harbourline.example/shop/cam-200',
            feedPrice: 399,
            feedCurrency: 'GBP',
            feedAvailability: 'in_stock',
            pageHtml: `<html><head><script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","sku":"CAM-200","name":"Pro Camera","offers":{"@type":"Offer","price":"449.00","priceCurrency":"EUR","availability":"https://schema.org/OutOfStock"}}</script></head><body></body></html>`,
          },
        ],
      },
    });
    expect(ecom.statusCode).toBe(200);
    expect(ecom.json().aligned).toBe(1);
    expect(ecom.json().conflicts).toBe(1);
    expect(ecom.json().comparisons[1].issues).toContain('CURRENCY_MISMATCH:GBP_VS_EUR');
    expect(ecom.json().comparisons[1].issues).toContain('AVAILABILITY_MISMATCH:in_stock_VS_out_of_stock');
  });
});
