import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestDatabase, DEMO_TENANT_ID, seedDemoWorkspace, upsertMembership, type DatabaseHandle } from '@ownvero-rank/db';
import { buildApiServer } from './app.js';

describe('Authorised research snapshots', () => {
  let handle: DatabaseHandle;
  let app: FastifyInstance;
  let cookie: string;
  let other: string;
  const base = '/api/projects/proj_demo_drainage/research/snapshots';
  const headers = (tenant = DEMO_TENANT_ID) => ({ cookie, 'x-requested-with': 'ownvero-rank', 'x-ownvero-rank-tenant': tenant });
  const links = 'source_url,target_url,anchor,rel,http_status\n';
  const a = 'https://ref.test/a,https://target.test/a,=SUM(1),nofollow,404';
  const b = 'https://ref.test/b,https://target.test/b,B,follow,200';
  const c = 'https://new.test/c,https://target.test/c,C,sponsored,';
  const save = (day: string, csv: string, patch = {}) => app.inject({ method: 'POST', url: base, headers: headers(),
    payload: { kind: 'links', day, source: 'Authorised export', cohort: 'All UK links', coverage: 'complete', authorised: true, csv, ...patch } });
  const read = (id: string, tenant?: string) => app.inject({ method: 'GET', url: base+'/'+id, headers: headers(tenant) });
  beforeAll(async () => {
    handle = await createTestDatabase();
    await seedDemoWorkspace(handle.db);
    app = await buildApiServer({ db: handle.db, masterKey: randomUUID(), onBootstrap: id => upsertMembership(handle.db, DEMO_TENANT_ID, id, 'owner') });
    const res = await app.inject({ method: 'POST', url: '/api/auth/bootstrap', payload: {
      name: 'Tester', email: 'owner@evidence.test', password: randomUUID(), workspaceName: 'Other',
    } });
    cookie = String(res.headers['set-cookie']).split(';')[0]!;
    other = res.json().memberships.find((m: { tenantId: string }) => m.tenantId !== DEMO_TENANT_ID).tenantId;
  });
  afterAll(async () => { await app.close(); await handle.close(); });
  it('records one snapshot per day and cohort, never infers loss across partial coverage', async () => {
    const before = await save('2026-01-01', links+a+'\n'+b);
    expect(before.statusCode, before.body).toBe(201);
    expect((await save('2026-01-01', links+a+'\n'+b)).json().id).toBe(before.json().id);
    expect((await save('2026-01-01', links+b)).statusCode).toBe(409);
    expect((await read(before.json().id, other)).statusCode).toBe(404);
    const after = await save('2026-01-02', links+a.replace('404','200')+'\n'+c);
    const result = (await read(after.json().id)).json();
    expect(result.prior.day).toBe('2026-01-01');
    expect(result.rows.map((r:{state:string}) => r.state).sort()).toEqual(['Gained','Lost','Reclaimed']);
    const incomplete = await save('2026-01-03', links+b, { coverage: 'sample' });
    expect((await read(incomplete.json().id)).json().rows).toMatchObject([{ state: 'Observed' }]);
  });
  it('keeps unobserved map points outside the ranking denominator and compares the same device only', async () => {
    const header = 'location,latitude,longitude,query,device,engine,language,business,rank\n';
    const grid = Array.from({length:9},(_,i) => 'HQ,'+(50+i%3)+','+(1+Math.floor(i/3))+',shoes,mobile,maps,en,Shop,'+(i===8?'':i+1));
    const importGrid = (day:string, rows:string[]) => save(day, header+rows.join('\n'), {kind:'local'});
    const start = await importGrid('2026-01-01',grid);
    expect(start.statusCode,start.body).toBe(201);
    const result = (await read(start.json().id)).json();
    expect(result.metrics).toMatchObject({observed:8, missing:1, topThree:3});
    const next = await importGrid('2026-01-02',[grid[0]!.replace('mobile','desktop'),grid[1]!.replace('Shop,2','Shop,1'),grid[8]!]);
    expect((await read(next.json().id)).json().rows.map((r:{state:string})=>r.state)).toEqual(['Observed','Improved','No rank']);
    expect((await importGrid('2026-01-03',[grid[0]!.replace('50','91')])).statusCode).toBe(400);
  });
  it('surfaces offer conflicts per variant, uses unknown for missing page evidence and rejects malformed input', async () => {
    const feed = 'sku,variant,url,currency,feed_price,feed_availability,page_currency,page_price,page_availability\n'
      + '001,blue,https://store.test/1,GBP,14.90,in_stock,GBP,14.99,in_stock\n'
      + '001,red,https://store.test/2,GBP,14.90,in_stock,,,\n'
      + '002,red,https://store.test/3,GBP,12.50,in_stock,USD,12.50,out_of_stock';
    const result = await save('2026-01-01',feed,{kind:'products'});
    expect(result.statusCode,result.body).toBe(201);
    expect((await read(result.json().id)).json().rows.map((r:{state:string})=>r.state))
      .toEqual(['Price mismatch','Incomplete','Currency and availability mismatch']);
    for (const bad of [links+a+',extra',links+a+'\n'+a,links+a+'"',links+'https://user:pass@ref.test/,https://target.test/,a,,200']) {
      expect((await save('2026-02-01',bad)).statusCode).toBe(400);
    }
    expect((await save('2026-02-01',links+a,{authorised:false})).statusCode).toBe(400);
  });
  it('exports branded workbooks through the report archive and source snapshots through project scope', async () => {
    const submission = await save('2026-02-10', links+a);
    const url = base+'/'+submission.json().id+'/export.xlsx';
    const file = await app.inject({method:'GET',url,headers:headers()});
    expect(file.headers['content-type']).toContain('spreadsheetml.sheet');
    expect(file.rawPayload.subarray(0,4)).toEqual(Buffer.from([80,75,3,4]));
    expect((await app.inject({method:'GET',url,headers:headers(other)})).statusCode).toBe(404);
    const report = await app.inject({method:'POST',url:'/api/projects/proj_demo_drainage/reports/generate',headers:headers(),
      payload:{format:'xlsx',dataset:'keywords'}});
    expect(report.statusCode,report.body).toBe(201);
    expect(report.json().report.format).toBe('xlsx');
    const download = await app.inject({method:'GET',url:report.json().downloadUrl,headers:headers()});
    expect(download.headers['content-type']).toContain('spreadsheetml.sheet');
    expect(download.rawPayload.subarray(0,4)).toEqual(Buffer.from([80,75,3,4]));
  });
  it('binds one review to its dated evidence and requires a fresh, matching repair before verification', async () => {
    const start = await save('2026-03-01',links+a,{cohort:'Recovery'});
    const url = base+'/'+start.json().id+'/review';
    const begin = () => app.inject({method:'POST',url,headers:headers(),payload:{index:0,priorId:null}});
    const [x,y] = await Promise.all([begin(),begin()]);
    expect([x.statusCode,y.statusCode].sort()).toEqual([200,201]);
    expect(x.json().id).toBe(y.json().id);
    const verify = () => app.inject({method:'POST',url:base+'/reviews/'+x.json().id+'/verify',headers:headers(),payload:{}});
    expect((await verify()).statusCode).toBe(409);
    await save('2026-03-02',links+a.replace('404','200'),{cohort:'Another inventory'});
    await save('2026-03-02',links+a,{cohort:'Recovery'});
    expect((await verify()).statusCode).toBe(409);
    const fixed = await save('2026-03-03',links+a.replace('404','200'),{cohort:'Recovery'});
    expect((await verify()).json()).toMatchObject({status:'verified',snapshotId:fixed.json().id});
    expect((await verify()).statusCode).toBe(409);
  });
});
