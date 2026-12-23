import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { and, auditLogs, opportunities, desc, eq, projects, researchSnapshots as store, sql, type OwnveroRankDb } from '@ownvero-rank/db';
import { hasPermission } from '@ownvero-rank/contracts';
import { parseCsvRows } from '@ownvero-rank/search-infra';
import { workbook, workbookMime } from './workbook.js';
import { httpError, requirePermission } from './auth.js';

type Row = Record<string, string>;
type Snapshot = typeof store.$inferSelect;
type Params = { projectId: string; id: string };
const prefix = '/api/projects/:projectId/research/snapshots';
const columns = {
  products: ['sku','variant','url','currency','feed_price','feed_availability','page_currency','page_price','page_availability'],
  local: ['location','latitude','longitude','query','device','engine','language','business','rank'],
  links: ['source_url','target_url','anchor','rel','http_status'] };
type Kind = keyof typeof columns;
type Payload = Pick<Snapshot,'source'|'day'|'cohort'|'coverage'> & { csv: string; kind: Kind; authorised: boolean };
const meta = { id: store.id, source: store.source, cohort: store.cohort, day: store.day, kind: store.kind,
  coverage: store.coverage, createdAt: store.createdAt, digest: store.digest,
  count: sql<number>`jsonb_array_length(${store.records})` };
const scope = (tenant: string, project: string) => and(eq(store.tenantId, tenant), eq(store.projectId, project));

const series = (s: Snapshot) => and(scope(s.tenantId,s.projectId),eq(store.kind,s.kind),eq(store.source,s.source),eq(store.cohort,s.cohort));

function isUrl(value: string) {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !/\s/.test(value);
}
function key(kind: string, r: Row) {
  if (kind === 'products') return JSON.stringify([r.sku,r.variant]);
  if (kind === 'local') return JSON.stringify([r.location,Number(r.latitude),Number(r.longitude),r.query,r.device,r.engine,r.language,r.business]);
  return JSON.stringify([r.source_url, r.target_url]);
}
function parse(kind: Kind, csv: string) {
  let rows: Row[];
  try { rows = parseCsvRows(csv, {columns:columns[kind], maxRows:5000}); }
  catch { throw httpError(400,'Check CSV header, quotes and row length. Maximum 5,000 rows.'); }
  if (!rows.length || rows.length > 5000) throw httpError(400,'Supply 1 to 5,000 data rows.');
  const seen = new Set<string>();
  const expected = columns[kind];
  if (Object.keys(rows[0]!).join(',') !== expected.join(',')) throw httpError(400,'Expected columns in this order — '+expected.join(', '));
  for (const [i, row] of rows.entries()) {
    const invalid = () => httpError(400,'Check values and required fields in data row '+(i+1)+'.');
    if (Object.values(row).some(x => x.length > 2048 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(x))) throw invalid();
    if (kind === 'products') {
      const amount = /^\d{1,10}(?:\.\d{1,4})?$/;
      const currency = /^[A-Z]{3}$/;
      const availability = /^(in_stock|out_of_stock|preorder|backorder)$/;
      if (!row.sku || !isUrl(row.url!) || !amount.test(row.feed_price!) || !currency.test(row.currency!) ||
          !availability.test(row.feed_availability!) || (row.page_price && !amount.test(row.page_price)) ||
          (row.page_currency && !currency.test(row.page_currency)) ||
          (row.page_availability && !availability.test(row.page_availability))) throw invalid();
    } else if (kind === 'local') {
      const coordinate = (value:string,limit:number) => /^-?\d{1,3}(?:\.\d{1,7})?$/.test(value) && Math.abs(Number(value)) <= limit;
      if (expected.some(col => col !== 'rank' && !row[col]) || !coordinate(row.latitude!,90) || !coordinate(row.longitude!,180)
        || !/^([1-9]\d{0,4})?$/.test(row.rank!)) throw invalid();
    } else if (!isUrl(row.source_url!) || !isUrl(row.target_url!) || !/^([1-5]\d\d)?$/.test(row.http_status!)) throw invalid();
    const id = key(kind,row);
    if (seen.has(id)) throw httpError(400,'Duplicate identity in data row '+(i+1)+'.');
    seen.add(id);
  }
  return rows;
}
function analyse(snapshot: Snapshot, prior?: Snapshot) {
  const comparable = snapshot.coverage === 'complete' && prior?.coverage === 'complete';
  const before = new Map(prior?.records.map(r => [key(snapshot.kind,r), r]));
  if (snapshot.kind === 'products') {
    const urls = new Map<string,number>();
    for (const row of snapshot.records) urls.set(row.url!, (urls.get(row.url!) ?? 0)+1);
    const rows = snapshot.records.map(current => {
      const previous = before.get(key('products', current)) ?? null;
      const conflicts: string[] = [];
      const { page_currency, page_price, page_availability } = current;
      if (page_currency && page_currency !== current.currency) conflicts.push('Currency');
      else if (page_currency && page_price && Number(page_price) !== Number(current.feed_price)) conflicts.push('Price');
      if (page_availability && page_availability !== current.feed_availability) conflicts.push(conflicts.length ? 'availability' : 'Availability');
      const state = conflicts.length ? conflicts.join(' and ')+' mismatch' :
        !page_currency || !page_price || !page_availability ? 'Incomplete' : 'Matched';
      return {state,current,previous,sharedUrl:urls.get(current.url!)! > 1};
    });
    return {comparable,rows,metrics:{sharedUrls:[...urls.values()].filter(n => n > 1).length}};
  }
  if (snapshot.kind === 'local') {
    const rows = snapshot.records.map(current => {
      const previous = before.get(key('local', current)) ?? null;
      const state = !current.rank ? 'No rank' : !previous?.rank ? 'Observed' :
        +current.rank === +previous.rank ? 'Unchanged' : +current.rank < +previous.rank ? 'Improved' : 'Declined';
      return {state,current,previous};
    });
    const observed = rows.filter(r => r.current.rank);
    return { comparable, rows, metrics: { observed:observed.length, missing:rows.length-observed.length,
      topThree:observed.filter(r => Number(r.current.rank)<=3).length } };
  }
  const rows = snapshot.records.map(current => {
    const id = key(snapshot.kind,current);
    const previous = before.get(id);
    before.delete(id);
    const state = Number(current.http_status) >= 400 ? 'Broken'
      : Number(previous?.http_status) >= 400 && /^2/.test(current.http_status!) ? 'Reclaimed'
      : !previous && comparable ? 'Gained' : 'Observed';
    return { state, current: current as Row | null, previous: previous ?? null };
  });
  if (comparable) for (const previous of before.values()) rows.push({ state:'Lost', current:null, previous });
  return { comparable, rows };
}

export function registerSnapshots(app: FastifyInstance, db: OwnveroRankDb) {
  async function checkProject(tenantId: string, projectId: string) {
    const [project] = await db.select({id: projects.id}).from(projects)
      .where(and(eq(projects.id,projectId), eq(projects.tenantId,tenantId)));
    if (!project) throw httpError(404,'Project not found.');
  }

  app.post<{ Params: Params; Body: Payload }>(prefix, {
    bodyLimit: 1_000_000, config:{rateLimit:{max:20,timeWindow:'1 minute'}},
    schema:{body:{type:'object',required:['kind','csv','day','source','cohort','coverage','authorised'],
      properties: { kind:{enum:Object.keys(columns)}, csv:{type:'string',maxLength:900000},
        day:{type:'string',format:'date'}, coverage:{enum:['complete','sample']}, authorised:{const:true},
        source:{type:'string',maxLength:120}, cohort:{type:'string',maxLength:160} } }},
  }, async (req,reply) => {
    requirePermission(req,'research:run');
    const { tenantId, userId } = req.tenantCtx;
    const { projectId } = req.params;
    await checkProject(tenantId,projectId);
    const { kind, csv, day, coverage } = req.body;
    const source = req.body.source.trim(), cohort = req.body.cohort.trim();
    if (!source || !cohort || /[\x00-\x1f]/.test(source+cohort) || day.startsWith('0000') || day > new Date().toISOString().slice(0,10))
      throw httpError(400,'Supply a source, scope and valid observation date through today.');
    const records = parse(kind,csv);
    const digest = createHash('sha256').update(JSON.stringify({kind, source, cohort, day, coverage, records})).digest('hex');
    const result = await db.transaction(async tx => {
      const [saved] = await tx.insert(store).values({ id:randomUUID(), tenantId, projectId, source, kind, day, cohort,
        coverage, records, digest }).onConflictDoNothing().returning();
      if (!saved) {
        const [existing] = await tx.select({id:store.id,digest:store.digest}).from(store)
          .where(and(scope(tenantId,projectId), eq(store.kind,kind),eq(store.source,source),eq(store.cohort,cohort),eq(store.day,day)));
        if (existing?.digest !== digest) throw httpError(409,'A different snapshot exists for this series and day.');
        return {id:existing.id, created:false};
      }
      await tx.insert(auditLogs).values({ id:randomUUID(), tenantId, actorId:userId, action:'research.snapshot_imported',
        resourceType:'research_snapshot', resourceId:saved.id, metadata:{projectId,kind,day,digest,authorised:true,rows:records.length} });
      return {id:saved.id, created:true};
    });
    return reply.code(result.created ? 201 : 200).send(result);
  });

  app.get<{ Params: Params; Querystring: { kind: Kind } }>(prefix, {
    schema:{querystring:{type:'object',required:['kind'],properties:{kind:{enum:Object.keys(columns)}}}},
  }, async (req,reply) => {
    requirePermission(req,'workspace:read');
    const {tenantId,role} = req.tenantCtx;
    const {projectId} = req.params;
    await checkProject(tenantId,projectId);
    const items = await db.select(meta).from(store).where(and(scope(tenantId,projectId),eq(store.kind,req.query.kind)))
      .orderBy(desc(store.day),desc(store.createdAt)).limit(100);
    return reply.header('Cache-Control','private, no-store').send({items,columns:columns[req.query.kind],canEdit:hasPermission(role,'research:run')});
  });

  app.post<{Params:Params; Body:{index:number;priorId:string|null}}>(prefix+'/:id/review',{
    schema:{body:{type:'object',required:['index','priorId'],properties:{
      index:{type:'integer',minimum:0,maximum:9999},priorId:{type:['string','null'],maxLength:64},
    }}},
  },async(req,reply)=>{
    requirePermission(req,'research:run');
    const {tenantId,userId} = req.tenantCtx;
    const {projectId,id} = req.params;
    const result = await db.transaction(async tx=>{
      const [project] = await tx.select({id:projects.id}).from(projects).where(and(eq(projects.tenantId,tenantId),
        eq(projects.id,projectId))).for('update');
      if (!project) throw httpError(404,'Project not found.');
      const [snapshot] = await tx.select().from(store).where(and(scope(tenantId,projectId),eq(store.id,id)));
      if (!snapshot) throw httpError(404,'Snapshot not found.');
      const [prior] = await tx.select().from(store).where(and(series(snapshot),sql`${store.day} < ${snapshot.day}`))
        .orderBy(desc(store.day)).limit(1);
      if ((prior?.id ?? null)!==req.body.priorId) throw httpError(409,'The comparison changed. Re-open the inventory.');
      const row = analyse(snapshot,prior).rows[req.body.index];
      if (!row) throw httpError(404,'Observation not found.');
      const record = (row.current ?? row.previous)!;
      const ref = createHash('sha256').update(JSON.stringify([snapshot.id,prior?.id,key(snapshot.kind,record)])).digest('hex');
      const taskId = 'inv_'+ref;
      const [existing] = await tx.select({id:opportunities.id}).from(opportunities)
        .where(and(eq(opportunities.id,taskId),eq(opportunities.tenantId,tenantId),eq(opportunities.projectId,projectId)));
      if (existing) return {id:existing.id,created:false};
      const [action,criteria] = snapshot.kind==='links'
        ? ['Check the referring page, link and target response. Restore the correct landing URL where needed.',
           'A later complete export must show the same link returning HTTP 2xx.']
        : snapshot.kind==='local'
        ? ['Compare local listings and competing businesses at the selected grid point.',
           'The same business and point must show an improved rank or a first documented rank.']
        : ['Reconcile the product feed and landing offer for this exact SKU and variant.',
           'A later complete inventory must show matching price, currency and availability.'];
      const target = record.target_url || record.url || null;
      const subject = record.sku ? [record.sku,record.variant].join(' ') : record.business
        ? [record.location,record.business,record.query].join(' · ') : record.source_url!;
      await tx.insert(opportunities).values({
        id:taskId,tenantId,projectId,category:'inventory_review',title:row.state+' · '+subject.slice(0,120),
        summary:[snapshot.source,snapshot.cohort,snapshot.day,'Imported',snapshot.coverage].join(' · '),
        status:'in_progress',targetUrl:target,targetQuery:record.query||null,affectedPages:target?[target]:[],
        priorityScore:0,confidence:0,evidenceStrength:0,effortLevel:'unassessed',riskLevel:'unassessed',
        dataOrigin:'derived',proposedSolution:action,successCriteria:criteria,
        evidenceRefs:[{type:'inventory',ref:snapshot.id,detail:JSON.stringify({priorId:prior?.id??null,record,state:row.state})},
          {type:'assignment',ref:userId,detail:'Started an inventory review on '+new Date().toISOString()}],
      });
      await tx.insert(auditLogs).values({id:randomUUID(),tenantId,actorId:userId,resourceType:'opportunity',resourceId:taskId,
        action:'research.review_started',metadata:{projectId,snapshotId:id,priorId:prior?.id,index:req.body.index}});
      return {id:taskId,created:true};
    });
    return reply.code(result.created?201:200).send(result);
  });

  app.post<{Params:Params}>(prefix+'/reviews/:id/verify',async req=>{
    requirePermission(req,'research:run');
    const {tenantId,userId} = req.tenantCtx;
    const {projectId,id} = req.params;
    return db.transaction(async tx=>{
      const [task] = await tx.select().from(opportunities).where(and(eq(opportunities.tenantId,tenantId),
        eq(opportunities.projectId,projectId),eq(opportunities.id,id),eq(opportunities.category,'inventory_review'))).for('update');
      const evidence = task?.evidenceRefs.find(e=>e.type==='inventory');
      if (!task || !evidence) throw httpError(404,'Review not found.');
      if (!['implemented','in_progress'].includes(task.status) || task.evidenceRefs.some(e=>e.type==='inventory_verified'))
        throw httpError(409,'This review is not awaiting verification.');
      const [baseline] = await tx.select().from(store).where(and(scope(tenantId,projectId),eq(store.id,evidence.ref)));
      if (!baseline) throw httpError(409,'Baseline unavailable.');
      const [latest] = await tx.select().from(store).where(and(series(baseline),sql`${store.day} > ${baseline.day}`,
        sql`${store.createdAt} > ${task.createdAt}`)).orderBy(desc(store.day)).limit(1);
      if (!latest || latest.coverage !== 'complete') throw httpError(409,'Import a later, complete inventory for the same source and scope.');
      const {record} = JSON.parse(evidence.detail) as {record:Row};
      const row = analyse(latest,baseline).rows.find(r=>r.current && key(latest.kind,r.current)===key(latest.kind,record));
      const passed = row?.current && (latest.kind==='links' ? /^2\d\d$/.test(row.current.http_status!) :
        latest.kind==='products' ? row.state==='Matched' :
          !!row.current.rank && (!record.rank || Number(row.current.rank)<Number(record.rank)));
      if (!passed) throw httpError(409,'The latest comparable evidence does not meet the review criteria.');
      await tx.update(opportunities).set({status:'verified',evidenceRefs:[...task.evidenceRefs,
        {type:'inventory_verified',ref:latest.id,detail:JSON.stringify({day:latest.day,record:row.current})}]})
        .where(and(eq(opportunities.id,id),eq(opportunities.tenantId,tenantId),eq(opportunities.projectId,projectId)));
      await tx.insert(auditLogs).values({id:randomUUID(),tenantId,actorId:userId,resourceType:'opportunity',resourceId:id,
        action:'research.review_verified',metadata:{projectId,baseline:baseline.id,snapshotId:latest.id}});
      return {status:'verified',snapshotId:latest.id};
    });
  });

  app.get<{Params:Params}>(prefix+'/:id/export.xlsx',{config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async (req,reply) => {
    requirePermission(req,'workspace:read');
    const {tenantId,userId} = req.tenantCtx;
    const {id,projectId} = req.params;
    const [snapshot] = await db.select().from(store).where(and(scope(tenantId,projectId),eq(store.id,id)));
    if (!snapshot) throw httpError(404,'Snapshot not found.');
    const fields = columns[snapshot.kind as Kind];
    const bytes = await workbook('Imported '+snapshot.kind,
      ['Source','Scope','Observed','Coverage','Digest',...fields],
      snapshot.records.map(r => [snapshot.source,snapshot.cohort,snapshot.day,snapshot.coverage,snapshot.digest,...fields.map(k=>r[k])]));
    await db.insert(auditLogs).values({id:randomUUID(),tenantId,actorId:userId,action:'research.snapshot_exported',
      resourceType:'research_snapshot',resourceId:id,metadata:{projectId,digest:snapshot.digest}});
    return reply.header('Cache-Control','private, no-store').header('Content-Disposition','attachment; filename="observations.xlsx"')
      .type(workbookMime).send(bytes);
  });

  app.get<{Params:Params}>(prefix+'/:id',async (req,reply) => {
    requirePermission(req,'workspace:read');
    const {projectId,id} = req.params;
    const where = scope(req.tenantCtx.tenantId,projectId);
    const [snapshot] = await db.select().from(store).where(and(where,eq(store.id,id)));
    if (!snapshot) throw httpError(404,'Snapshot not found.');
    const [prior] = await db.select().from(store).where(and(series(snapshot),sql`${store.day} < ${snapshot.day}`))
      .orderBy(desc(store.day)).limit(1);
    const summary = (s:Snapshot) => ({id:s.id,kind:s.kind,day:s.day,cohort:s.cohort,source:s.source,
      coverage:s.coverage,createdAt:s.createdAt,digest:s.digest,count:s.records.length});
    return reply.header('Cache-Control','private, no-store').send({ snapshot:summary(snapshot), prior:prior ? summary(prior) : null,
      ...analyse(snapshot,prior) });
  });
}
