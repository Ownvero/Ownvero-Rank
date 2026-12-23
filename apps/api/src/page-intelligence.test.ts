import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestDatabase, createUser, DEMO_TENANT_ID, seedDemoWorkspace, sql, upsertMembership, type DatabaseHandle } from '@ownvero-rank/db';
import type { PageInventory } from '@ownvero-rank/contracts';
import { buildApiServer } from './app.js';

describe('Page intelligence', () => {
  let handle: DatabaseHandle;
  let app: FastifyInstance;
  let viewer: string;
  let owner: string;
  let other: string;
  const id='proj_demo_drainage';
  const prefix='/api/projects/'+id+'/pages';
  const headers = (cookie=owner,tenant=DEMO_TENANT_ID) => ({cookie,'x-ownvero-rank-tenant':tenant,'x-requested-with':'ownvero-rank'});
  const get = (suffix='', tenant=DEMO_TENANT_ID) => app.inject({method:'GET',url:prefix+suffix,headers:headers(owner,tenant)});
  const post = (key:string,cookie=owner) => app.inject({method:'POST',url:prefix+'/'+key+'/review',headers:headers(cookie)});
  const target='https://harbourline.example/services/no-dig-drain-relining';
  beforeAll(async()=>{
    handle = await createTestDatabase();
    const { db } = handle;
    await seedDemoWorkspace(db);
    app = await buildApiServer({ db, masterKey: crypto.randomBytes(32).toString('hex'),
      onBootstrap: user => upsertMembership(db, DEMO_TENANT_ID, user, 'owner') });
    const password = crypto.randomBytes(18).toString('hex');
    const boot = await app.inject({method:'POST',url:'/api/auth/bootstrap',payload:{name:'Owner',email:'owner@pages.test',password,workspaceName:'Isolated'}});
    owner=String(boot.headers['set-cookie']).split(';')[0]!;
    other=boot.json().memberships.find((m: {tenantId:string})=>m.tenantId!==DEMO_TENANT_ID).tenantId;
    const user=await createUser(db,{email:'viewer@pages.test',name:'Viewer',password});
    await upsertMembership(db,DEMO_TENANT_ID,user.id,'viewer');
    const login=await app.inject({method:'POST',url:'/api/auth/login',payload:{email:user.email,password}});
    viewer=String(login.headers['set-cookie']).split(';')[0]!;
    await db.execute(sql`update visibility_observations set citations=citations || citations where project_id=${id}`);
    await db.execute(sql`insert into search_performance (tenant_id,project_id,source,day,pair_key,query,page,clicks,impressions,position)
      values (${DEMO_TENANT_ID},${id},'gsc_csv','2026-01-01','old','first',${target},1,2,2),
             (${DEMO_TENANT_ID},${id},'gsc_csv','2026-03-01','new','second',${target},4,5,1)`);
  });
  afterAll(async()=>{await app?.close();await handle?.close();});
  it('counts each citing answer and conversion once across a many-to-many join',async()=>{
    const response=await get('?segment=cited');
    expect(response.statusCode, response.body.slice(0,300)).toBe(200);
    const data=response.json<PageInventory>();
    expect(data.total).toBe(2);
    const page=data.rows.find(p=>p.url===target)!;
    expect(page).toMatchObject({url:target,terms:2,near:1,citations:2,conversions:1,revenue:185000,clicks:null});
    const detail=await get('/'+page.key);
    expect(detail.json().answers).toHaveLength(2);
    expect(detail.json().events).toHaveLength(1);
    expect(detail.json().terms).toHaveLength(2);
    expect(detail.json().page).toEqual(page);
  });
  it('separates missing coverage from actual issues on converting pages and respects the selected scope',async()=>{
    const missing=(await get('?segment=coverage')).json<PageInventory>();
    expect(missing.counts).toMatchObject({converting:2,coverage:1,attention:0});
    expect(missing.rows[0]).toMatchObject({auditId:null,issues:null,revenue:240000});
    expect((await get('?segment=coverage&source=imported')).json().total).toBe(0);
    expect((await get('?q=relining&segment=coverage')).json().total).toBe(0);
    await handle.db.execute(sql`update page_audits set defects='[{"code":"title"}]'::jsonb where project_id=${id} and url=${target}`);
    try {
      const attention=(await get('?segment=attention')).json<PageInventory>();
      expect(attention.total).toBe(1);
      expect(attention.rows[0]).toMatchObject({url:target,issues:1,revenue:185000});
    } finally {
      await handle.db.execute(sql`update page_audits set defects='[]'::jsonb where project_id=${id} and url=${target}`);
    }
  });
  it('uses a distinct import anchor, no demo leakage and literal filtering',async()=>{
    const data=(await get('?source=imported&range=30d')).json<PageInventory>();
    expect(data.latestImport).toBe('2026-03-01');
    expect((await get('/'+data.rows[0]!.key+'?source=imported&range=30d')).json().latestImport).toBe(data.latestImport);
    expect(data.rows[0]).toMatchObject({url:target,clicks:4,impressions:5,terms:0,citations:0,readiness:null,revenue:null});
    expect((await get('?source=imported&range=all')).json().rows[0].clicks).toBe(5);
    expect((await get('?q=%25')).json().total).toBe(0);
    expect((await get('?page=20')).json().rows).toEqual([]);
  });
  it('rejects out-of-scope projects, malformed filters and writes by a viewer',async()=>{
    const key=(await get()).json().rows[0].key;
    expect((await get('',other)).statusCode).toBe(404);
    expect((await get('/'+key,other)).statusCode).toBe(404);
    expect((await get('?sort=constructor')).statusCode).toBe(400);
    expect((await get('/bad')).statusCode).toBe(400);
    expect((await post(key,viewer)).statusCode).toBe(403);
  });
  it('starts one auditable review under concurrent requests and reuses open work',async()=>{
    const key=(await get('?segment=cited')).json().rows[0].key;
    const requests=await Promise.all([post(key),post(key)]);
    expect(requests.map(r=>r.statusCode).sort()).toEqual([200,201]);
    const review=requests[0]!.json().id;
    expect(requests[1]!.json().id).toBe(review);
    expect((await get('/'+key)).json().page.task).toBe(review);
    expect((await handle.db.execute(sql`select * from audit_logs where resource_id=${review}`)).rows).toHaveLength(1);
  });
  it('requires a fresh comparable audit after implementation before verifying a page repair', async () => {
    const url = 'https://harbourline.example/repair-check';
    const audit = async (html: string) => {
      const result = await app.inject({ method: 'POST', url: '/api/projects/' + id + '/audits', headers: headers(), payload: { url, html } });
      expect(result.statusCode).toBe(201);
      return result.json().audit;
    };
    const original = await audit('<html><body>Missing metadata.</body></html>');
    const overview = await app.inject({ url: '/api/projects/' + id + '/overview', headers: headers() });
    const generated = overview.json().opportunities.find((row: { targetUrl: string; category: string }) =>
      row.category === 'technical_seo' && row.targetUrl === url);
    expect(generated.evidenceRefs).toContainEqual(expect.objectContaining({ type: 'audit_baseline', ref: original.id }));
    const page = (await get('?source=imported&q=repair-check')).json<PageInventory>().rows[0]!;
    const review = await app.inject({ method: 'POST', url: prefix + '/' + page.key + '/review?source=imported', headers: headers() });
    const change = (status: string, taskId = review.json().id) => app.inject({
      method: 'PATCH', url: '/api/projects/' + id + '/opportunities/' + taskId, headers: headers(),
      payload: { status, outcomeNote: 'Metadata updated.' },
    });
    expect((await change('verified')).statusCode).toBe(409);
    expect((await change('implemented')).statusCode).toBe(200);
    expect((await change('implemented', generated.id)).statusCode).toBe(200);
    expect((await get('/' + page.key + '?source=imported')).json().page.task).toBe(review.json().id);
    expect((await change('verified')).statusCode).toBe(409);
    await audit('<html><body><h1>Metadata still missing.</h1></body></html>');
    expect((await change('verified')).statusCode).toBe(409);
    const fixed = await audit(`<html lang="en"><head><title>Pipe inspection checklist</title>
      <meta name="description" content="How to inspect drain linings"><meta name="viewport" content="width=device-width">
      <link rel="canonical" href="${url}"><script type="application/ld+json">{"@context":"https://schema.org","@type":"Article"}</script>
      </head><body><main><h1>Inspection checklist</h1><p>Check each joint for leaks.</p></main></body></html>`);
    expect(fixed.defects).toEqual([]);
    const autoResult = await change('verified', generated.id);
    expect(autoResult.statusCode, autoResult.body).toBe(200);
    const verified = await change('verified');
    expect(verified.statusCode, verified.body).toBe(200);
    const item = verified.json().opportunity;
    expect(item.status).toBe('verified');
    expect(item.evidenceRefs).toContainEqual(expect.objectContaining({
      type: 'verification', ref: fixed.id, detail: expect.stringContaining(original.id),
    }));
    expect((await get('/' + page.key + '?source=imported')).json().page.task).toBeNull();
  });
});
