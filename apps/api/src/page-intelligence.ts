import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, auditLogs, opportunities, projects, sql, type SignalDb } from '@signal/db';
import { hasPermission, type EvidenceSource, type PageInventory, type PageInvestigation, type PageRecord, type PageSegment, type WindowKey } from '@signal/contracts';
import { httpError, requirePermission } from './auth.js';

const segments = {
  all: sql`true`, declining: sql`losing > 0`, fix: sql`issues > 0`, near: sql`near > 0`,
  coverage: sql`conversions>0 and "auditId" is null`,
  attention: sql`conversions>0 and (losing>0 or issues>0)`,
  cited: sql`citations > 0`, converting: sql`conversions > 0`, unreviewed: sql`"auditId" is null`,
};
const sorting = {
  attention: sql`(coalesce(issues,0)>0 and (conversions>0 or citations>0 or near>0 or losing>0)) desc,
    losing desc, near desc, issues desc nulls last, clicks desc nulls last`,
  clicks: sql`clicks desc nulls last`, revenue: sql`revenue desc nulls last`,
  cited: sql`citations desc`, readiness: sql`readiness asc nulls last`, url: sql`url`,
};
type Selection = {
  tenant: string; project: string; source: EvidenceSource; from: string; end: string;
  range: WindowKey; query:string; segment:PageSegment; sort:keyof typeof sorting; page:number;
};
const keyFor = (field: ReturnType<typeof sql>) => sql`signal_page_key(${field})`;
async function selection(db: SignalDb, req: FastifyRequest): Promise<Selection> {
  const project = (req.params as {projectId:string}).projectId;
  const tenant = req.tenantCtx.tenantId;
  const [p] = await db.select({origin:projects.dataOrigin}).from(projects).where(and(eq(projects.id,project),eq(projects.tenantId,tenant)));
  if (!p) throw httpError(404,'Project not found.');
  const {source = p.origin === 'demo_seed' ? 'demo_seed' : 'live_observed', range = '30d', q = '', segment = 'all', sort = 'attention', page = '1'} = req.query as Record<string,string>;
  if (typeof q !== 'string' || q.length > 160 || q.includes('\0') || !['7d','30d','90d','all'].includes(range) ||
    !['live_observed','imported','demo_seed'].includes(source) || typeof sort !== 'string' || !Object.hasOwn(sorting,sort) ||
    typeof segment !== 'string' || !Object.hasOwn(segments,segment) || typeof page !== 'string' || !/^[1-9]\d{0,5}$/.test(page)) {
    throw httpError(400,'Invalid page filters.');
  }
  const now = new Date();
  return { tenant, project, source: source as EvidenceSource, range: range as WindowKey, sort:sort as keyof typeof sorting,
    segment:segment as PageSegment, query:q.trim(), page:Number(page), end:now.toISOString(),
    from:range==='all'?'-infinity':new Date(+now-Number.parseInt(range,10)*86400000).toISOString() };
}

// Each family is reduced by exact URL before joining, avoiding many-to-many inflation.
// The tracked rank pair and currently active links are snapshots. Only dated events
// and observations use the selected rolling window. Imports have a separate date anchor.
function evidence(s: Selection, pageKey?: string) {
  const project = sql`tenant_id=${s.tenant} and project_id=${s.project}`;
  const scope = sql`${project} and data_origin=${s.source}`;
  const inRange = sql`between ${s.from} and ${s.end}`;
  const match = (field: ReturnType<typeof sql>) => pageKey ? sql`${keyFor(field)}=${pageKey}` : sql`true`;
  const window = s.range==='all' ? sql`true` : sql`day > (select day from anchor) - ${parseInt(s.range,10)}::int`;
  return sql`
    anchor as (select max(day) as day from search_performance where ${project} and source='gsc_csv' and ${s.source}::text <> 'demo_seed'),
    search_rows as (select page as url,query,clicks,impressions from search_performance
      where ${project} and source='gsc_csv' and ${s.source}::text <> 'demo_seed' and ${window} and ${match(sql`page`)}),
    terms as (select target_url as url,id,term,current_rank,previous_rank from keywords
      where ${scope} and target_url is not null and ${match(sql`target_url`)}),
    latest as (select distinct on (url) url, id, title, status_code, readiness_score, defects, fetched_at from page_audits
      where ${scope} and fetched_at ${inRange} and ${match(sql`url`)} order by url,fetched_at desc,id desc),
    cites as (select distinct c->>'url' as url,id,query,engine,observed_at from visibility_observations
      cross join lateral jsonb_array_elements(citations) c where ${scope} and observed_at ${inRange}
      and engine not in ('google_organic','bing_organic') and c->>'belongsToBrand'='true' and ${match(sql`c->>'url'`)}),
    links as (select target_url as url,source_domain,anchor_text from backlinks where ${scope} and not is_lost and ${match(sql`target_url`)}),
    events as (select landing_url as url,source_channel,occurred_at,value_cents from revenue_events where ${scope}
      and event_type='conversion' and occurred_at ${inRange} and ${match(sql`landing_url`)}),
    tasks as (select target_url as url, min(id) as task from opportunities where ${project}
      and status in ('open','in_progress','approved','awaiting_approval','implemented') and ${match(sql`target_url`)}
      and evidence_refs @> jsonb_build_array(jsonb_build_object('type','page_review','ref',${s.source}::text)) group by target_url),
    merged as (
      select url, title, id as "auditId", fetched_at as audited, round(readiness_score)::int as readiness,
        status_code as status, jsonb_array_length(defects) as issues, coalesce(terms,0) as terms,
        best as "bestRank", coalesce(near,0) as near, coalesce(losing,0) as losing, coalesce(citations,0) as citations,
        coalesce(domains,0) as domains, coalesce(conversions,0) as conversions, revenue, clicks, impressions, task
      from latest
      full join (select url,count(*)::int as terms,min(current_rank) filter(where current_rank>0) as best,
        count(*) filter(where current_rank between 4 and 10)::int as near,
        count(*) filter(where previous_rank>0 and current_rank>previous_rank)::int as losing from terms group by url) k using(url)
      full join (select url,count(*)::int as citations from cites group by url) c using(url)
      full join (select url,count(distinct lower(source_domain))::int as domains from links group by url) b using(url)
      full join (select url,count(*)::int as conversions,sum(value_cents)::float8 as revenue from events group by url) r using(url)
      full join (select url,sum(clicks)::float8 clicks,sum(impressions)::float8 impressions from search_rows group by url) g using(url)
      left join tasks using(url)
    ), valid as (select * from merged where url ~* '^https?://' and length(url) <= 4096 and
      (position(lower(${s.query}) in lower(url)) > 0 or position(lower(${s.query}) in lower(title)) > 0))
  `;
}

export function pageAdvice(row:PageRecord): PageInvestigation['advice'] {
  if (row.status && row.status>=400) return {title:'Restore access',reason:'Latest audit returned HTTP '+row.status+'.',
    next:'Check whether the URL should still exist. Restore the page or review its replacement with the site owner.',
    verify:'Repeat the audit and check that the intended destination is accessible.'};
  if (row.losing) return {title:'Investigate ranking losses',reason:row.losing+(row.losing===1?' tracked term':' tracked terms')+' moved down since the previous rank.',
    next:'Compare the affected queries, search results and landing page intent. Check recent page changes before editing.',
    verify:'Collect a fresh ranking for the same query, market and device. Record changes and possible confounders.'};
  if (row.issues) return {title:'Resolve audit findings',reason:row.issues+(row.issues===1?' issue':' issues')+' recorded in the latest matching audit.',
    next:'Check the affected elements and prioritise the defects that prevent access or indexing.',
    verify:'Re-audit this URL and compare the original issue codes against the latest result.'};
  if (!row.auditId) return {title:'Establish an audit baseline',reason:'No matching page audit in this period.',
    next:'Confirm the URL is in scope and run a page audit.',verify:'Check the HTTP status, canonical and indexability in the saved audit.'};
  if (row.near) return {title:'Review first-page rankings',reason:row.near+(row.near===1?' tracked term ranks':' tracked terms rank')+' between 4 and 10.',
    next:'Compare the page against the search intent and identify missing evidence.',verify:'Repeat the same search cohort and check recorded positions.'};
  return {title:'Review page coverage',reason:'No rank decline or technical defect recorded for this selection.',
    next:'Review the queries and citation sources for evidence gaps.',verify:'Record the next observation and any change in coverage.'};
}

async function readPage(db:SignalDb, s:Selection, key:string, canEdit:boolean):Promise<PageInvestigation> {
  if(!/^[a-f0-9]{64}$/.test(key)) throw httpError(400,'Invalid page reference.');
  const result=await db.execute(sql`with ${evidence({...s,query:''},key)}
    select to_jsonb(v) as page, (select day::text from anchor) as "latestImport",
    (select jsonb_agg(a) from (select id,term,current_rank as rank,previous_rank as previous from terms
      order by (current_rank-previous_rank) desc nulls last,term limit 20) a) terms,
    (select jsonb_agg(a) from (select id,query,engine,observed_at as date from cites order by observed_at desc limit 15) a) answers,
    (select defects from latest limit 1) as issues,
    (select jsonb_agg(a) from (select distinct source_domain as domain,anchor_text as anchor from links order by 1,2 limit 15) a) sources,
    (select jsonb_agg(a) from (select source_channel as channel,occurred_at as date,value_cents as value from events order by occurred_at desc limit 15) a) events,
    (select jsonb_agg(a) from (select query,sum(clicks)::float8 clicks,sum(impressions)::float8 impressions from search_rows
      group by query order by clicks desc, impressions desc, query limit 15) a) searches
    from valid v limit 1`);
  const row=result.rows[0] as unknown as PageInvestigation | undefined;
  if(!row)throw httpError(404,'Page unavailable for this source and range.');
  return {latestImport:row.latestImport,page:{...row.page,key},advice:pageAdvice(row.page),canEdit,
    terms:row.terms??[],answers:row.answers??[],issues:(row.issues??[]).slice(0,15),sources:row.sources??[],events:row.events??[],searches:row.searches??[]};
}

export function registerPageIntelligence(app:FastifyInstance,db:SignalDb) {
  const prefix='/api/projects/:projectId/pages';
  app.get(prefix, async(req,reply)=>{
    requirePermission(req,'workspace:read');
    const s=await selection(db,req);
    const size=25;
    const result=await db.execute(sql`with ${evidence(s)}, narrowed as (select * from valid where ${segments[s.segment]}),
      listing as (select *,${keyFor(sql`url`)} as key from narrowed order by ${sorting[s.sort]}, url limit ${size} offset ${(s.page-1)*size})
      select count(*)::int as "all",count(*) filter(where losing>0)::int declining,count(*) filter(where issues>0)::int fix,
        count(*) filter(where near>0)::int near,count(*) filter(where citations>0)::int cited,
        count(*) filter(where ${segments.coverage})::int coverage,count(*) filter(where ${segments.attention})::int attention,
        count(*) filter(where conversions>0)::int converting,count(*) filter(where "auditId" is null)::int unreviewed,
        (select day::text from anchor) anchor,(select jsonb_agg(listing) from listing) listing from valid`);
    const {listing,anchor,...totals}=result.rows[0]!;
    const counts=totals as PageInventory['counts'];
    const inventory:PageInventory={rows:(listing??[]) as PageRecord[],page:s.page,size,total:counts[s.segment],counts,source:s.source,
      range:s.range,asOf:s.end,from:s.range==='all'?null:s.from,latestImport:anchor as string|null,canEdit:hasPermission(req.tenantCtx.role,'research:run')};
    return reply.header('Cache-Control','private, no-store').send(inventory);
  });
  app.get(prefix+'/:key',async(req,reply)=>{
    requirePermission(req,'workspace:read');
    const s=await selection(db,req);
    const {key}=req.params as {key:string};
    return reply.header('Cache-Control','private, no-store').send(await readPage(db,s,key,hasPermission(req.tenantCtx.role,'research:run')));
  });
  app.post(prefix+'/:key/review',async(req,reply)=>{
    requirePermission(req,'research:run');
    const s=await selection(db,req);
    const {key}=req.params as {key:string};
    const {page,advice,issues,latestImport}=await readPage(db,s,key,true);
    const actorId=req.tenantCtx.userId;
    const out=await db.transaction(async tx=>{
      const [target]=await tx.select({id:projects.id}).from(projects).where(and(eq(projects.id,s.project),eq(projects.tenantId,s.tenant))).for('update');
      if(!target)throw httpError(404,'Project not found.');
      const [open]=await tx.select({id:opportunities.id}).from(opportunities).where(and(eq(opportunities.tenantId,s.tenant),
        eq(opportunities.projectId,s.project),eq(opportunities.targetUrl,page.url),
        sql`status in ('open','in_progress','approved','awaiting_approval','implemented') and evidence_refs @> jsonb_build_array(jsonb_build_object('type','page_review','ref',${s.source}::text))`));
      if(open) return {id:open.id,created:false};
      const id='opp_'+randomUUID();
      const when=new Date().toISOString();
      await tx.insert(opportunities).values({id,tenantId:s.tenant,projectId:s.project,targetUrl:page.url,
        title:advice.title+' · '+(page.title||page.url).slice(0,120),summary:advice.reason,category:'page_review',
        priorityScore:0,confidence:0,evidenceStrength:0,effortLevel:'unassessed',riskLevel:'unassessed',
        proposedSolution:advice.next,successCriteria:advice.verify,affectedPages:[page.url],status:'in_progress',dataOrigin:'derived',
        evidenceRefs:[{type:'page_review',ref:s.source,detail:JSON.stringify({captured:when,range:s.range,page,latestImport,
          issueCodes:issues.map(issue=>issue.code),issuesTruncated:(page.issues??0)>issues.length})},
          {type:'assignment',ref:actorId,detail:'Started a page review on '+when}]});
      await tx.insert(auditLogs).values({id:'log_'+randomUUID(),tenantId:s.tenant,actorId,action:'page.review_started',resourceType:'opportunity',
        resourceId:id,metadata:{projectId:s.project,key,source:s.source}});
      return {id,created:true};
    });
    return reply.code(out.created?201:200).send(out);
  });
}
