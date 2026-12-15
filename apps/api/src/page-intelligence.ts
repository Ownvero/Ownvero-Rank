import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, auditLogs, opportunities, projects, sql, type SignalDb } from '@signal/db';
import { hasPermission, type EvidenceSource, type PageInventory, type PageInvestigation, type PageRecord, type PageSegment, type WindowKey } from '@signal/contracts';
import { httpError, requirePermission } from './auth.js';

const segments = {
  all: sql`true`,
  declining: sql`losing > 0`,
  fix: sql`issues > 0`,
  near: sql`near > 0`,
  coverage: sql`conversions > 0 and audit_id is null`,
  attention: sql`conversions > 0 and (losing > 0 or issues > 0)`,
  cited: sql`citations > 0`,
  converting: sql`conversions > 0`,
  unreviewed: sql`audit_id is null`,
};

const sorting = {
  attention: sql`(coalesce(issues, 0) > 0 and (conversions > 0 or citations > 0 or near > 0 or losing > 0)) desc,
    losing desc, near desc, issues desc nulls last, clicks desc nulls last`,
  clicks: sql`clicks desc nulls last`,
  revenue: sql`revenue desc nulls last`,
  cited: sql`citations desc`,
  readiness: sql`readiness asc nulls last`,
  url: sql`url`,
};

type Selection = {
  tenant: string;
  project: string;
  source: EvidenceSource;
  from: string;
  end: string;
  range: WindowKey;
  query: string;
  segment: PageSegment;
  sort: keyof typeof sorting;
  page: number;
};

const keyFor = (field: ReturnType<typeof sql>) => sql`signal_page_key(${field})`;

async function selection(db: SignalDb, req: FastifyRequest): Promise<Selection> {
  const project = (req.params as { projectId: string }).projectId;
  const tenant = req.tenantCtx.tenantId;
  const [p] = await db.select({ origin: projects.dataOrigin }).from(projects).where(and(eq(projects.id, project), eq(projects.tenantId, tenant)));
  if (!p) throw httpError(404, 'Project not found.');
  const {
    source = p.origin === 'demo_seed' ? 'demo_seed' : 'live_observed',
    range = '30d',
    q = '',
    segment = 'all',
    sort = 'attention',
    page = '1',
  } = req.query as Record<string, string>;
  if (
    typeof q !== 'string' || q.length > 160 || q.includes('\0') ||
    !['7d', '30d', '90d', 'all'].includes(range) ||
    !['live_observed', 'imported', 'demo_seed'].includes(source) ||
    typeof sort !== 'string' || !Object.hasOwn(sorting, sort) ||
    typeof segment !== 'string' || !Object.hasOwn(segments, segment) ||
    typeof page !== 'string' || !/^[1-9]\d{0,5}$/.test(page)
  ) {
    throw httpError(400, 'Invalid page filters.');
  }
  const now = new Date();
  return {
    tenant,
    project,
    source: source as EvidenceSource,
    range: range as WindowKey,
    sort: sort as keyof typeof sorting,
    segment: segment as PageSegment,
    query: q.trim(),
    page: Number(page),
    end: now.toISOString(),
    from: range === 'all' ? '-infinity' : new Date(+now - Number.parseInt(range, 10) * 86400000).toISOString(),
  };
}

/**
 * Ensures the tenant-scoped page inventory snapshot for `(tenant, project, source, range)`
 * matches the current statement-triggered `page_evidence_epochs` value and has no rows
 * crossing the rolling time window boundary.
 */
async function ensurePageSnapshot(db: SignalDb, s: Selection): Promise<{
  anchor: string | null;
  counts: PageInventory['counts'];
}> {
  const checkFresh = async (runner: Pick<SignalDb, 'execute'>) => {
    const res = await runner.execute(sql`
      select
        coalesce((select epoch from page_evidence_epochs where tenant_id = ${s.tenant}), 0)::text as current_epoch,
        s.epoch::text as snap_epoch,
        s.anchor_day::text as anchor,
        s.next_expiry_at as next_expiry,
        s.counts as counts
      from (select 1) _
      left join page_inventory_snapshots s
        on s.tenant_id = ${s.tenant}
        and s.project_id = ${s.project}
        and s.source = ${s.source}
        and s.range_key = ${s.range}
    `);
    const row = res.rows[0] as {
      current_epoch: string;
      snap_epoch: string | null;
      anchor: string | null;
      next_expiry: string | Date | null;
      counts: PageInventory['counts'] | null;
    };
    const fresh = row.snap_epoch !== null
      && row.snap_epoch === row.current_epoch
      && (row.next_expiry === null || new Date(row.next_expiry).getTime() > Date.parse(s.end));
    return { fresh, currentEpoch: row.current_epoch, anchor: row.anchor, counts: row.counts };
  };

  const initial = await checkFresh(db);
  if (initial.fresh && initial.counts) {
    return { anchor: initial.anchor, counts: initial.counts };
  }

  return await db.transaction(async (tx) => {
    const lockKey = `${s.tenant}:${s.project}:${s.source}:${s.range}`;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);
    const recheck = await checkFresh(tx);
    if (recheck.fresh && recheck.counts) {
      return { anchor: recheck.anchor, counts: recheck.counts };
    }

    // Elevate transaction-local sort/hash memory so 100k-URL HashAggregates and Hash Joins stay purely in RAM.
    await tx.execute(sql`set local work_mem = '256MB'`);

    const project = sql`tenant_id = ${s.tenant} and project_id = ${s.project}`;
    const scope = sql`${project} and data_origin = ${s.source}`;
    const inRange = sql`between ${s.from} and ${s.end}`;
    const rangeDays = s.range === 'all' ? null : Number.parseInt(s.range, 10);
    const windowCond = rangeDays === null ? sql`true` : sql`day > (select day from anchor) - ${rangeDays}::int`;

    await tx.execute(sql`
      delete from page_inventory_rows
      where tenant_id = ${s.tenant} and project_id = ${s.project}
        and source = ${s.source} and range_key = ${s.range}
    `);

    const expiryExpr = rangeDays === null
      ? sql`least(
          (select fetched_at from page_audits where ${scope} and fetched_at > ${s.end} order by fetched_at asc limit 1),
          (select observed_at from visibility_observations where ${scope} and observed_at > ${s.end} and engine not in ('google_organic', 'bing_organic') order by observed_at asc limit 1),
          (select occurred_at from revenue_events where ${scope} and event_type = 'conversion' and occurred_at > ${s.end} order by occurred_at asc limit 1)
        )`
      : sql`least(
          (select fetched_at + (${rangeDays} * interval '1 day') from page_audits where ${scope} and fetched_at ${inRange} order by fetched_at asc limit 1),
          (select fetched_at from page_audits where ${scope} and fetched_at > ${s.end} order by fetched_at asc limit 1),
          (select observed_at + (${rangeDays} * interval '1 day') from visibility_observations where ${scope} and observed_at ${inRange} and engine not in ('google_organic', 'bing_organic') order by observed_at asc limit 1),
          (select observed_at from visibility_observations where ${scope} and observed_at > ${s.end} and engine not in ('google_organic', 'bing_organic') order by observed_at asc limit 1),
          (select occurred_at + (${rangeDays} * interval '1 day') from revenue_events where ${scope} and event_type = 'conversion' and occurred_at ${inRange} order by occurred_at asc limit 1),
          (select occurred_at from revenue_events where ${scope} and event_type = 'conversion' and occurred_at > ${s.end} order by occurred_at asc limit 1)
        )`;

    const metaRes = await tx.execute(sql`
      with
        anchor as (
          select max(day) as day from search_performance
          where ${project} and source = 'gsc_csv' and ${s.source}::text <> 'demo_seed'
        ),
        latest as (
          select distinct on (url)
            url, audit_id, title, status, readiness, issues, audited
          from (
            select
              url, id as audit_id, title, status_code as status,
              round(readiness_score)::int as readiness,
              jsonb_array_length(defects)::int as issues,
              fetched_at as audited
            from page_audits
            where ${scope} and fetched_at ${inRange}
          ) pa_narrow
          order by url, audited desc, audit_id desc
        ),
        c as (
          select c->>'url' as url, count(distinct id)::int as citations
          from visibility_observations
          cross join lateral jsonb_array_elements(citations) c
          where ${scope} and observed_at ${inRange}
            and engine not in ('google_organic', 'bing_organic')
            and jsonb_array_length(citations) > 0
            and c->>'belongsToBrand' = 'true'
          group by c->>'url'
        ),
        b as (
          select target_url as url, count(distinct lower(source_domain))::int as domains
          from backlinks
          where ${scope} and not is_lost
          group by target_url
        ),
        narrow_signals as (
          select target_url as url,
            1::int as terms,
            case when current_rank > 0 then current_rank else null end as best_rank,
            case when current_rank between 4 and 10 then 1 else 0 end as near,
            case when previous_rank > 0 and current_rank > previous_rank then 1 else 0 end as losing,
            0::int as citations, 0::int as domains, 0::int as conversions,
            null::float8 as revenue, null::float8 as clicks, null::float8 as impressions
          from keywords
          where ${scope} and target_url is not null
          union all
          select url, 0, null, 0, 0, citations, 0, 0, null, null, null from c
          union all
          select url, 0, null, 0, 0, 0, domains, 0, null, null, null from b
          union all
          select landing_url as url, 0, null, 0, 0, 0, 0, 1::int, value_cents::float8, null, null
          from revenue_events
          where ${scope} and event_type = 'conversion' and occurred_at ${inRange}
          union all
          select page as url, 0, null, 0, 0, 0, 0, 0, null, clicks::float8, impressions::float8
          from search_performance
          where ${project} and source = 'gsc_csv' and ${s.source}::text <> 'demo_seed' and ${windowCond}
        ),
        metrics as (
          select
            url,
            sum(terms)::int as terms,
            min(best_rank) as best_rank,
            sum(near)::int as near,
            sum(losing)::int as losing,
            sum(citations)::int as citations,
            sum(domains)::int as domains,
            sum(conversions)::int as conversions,
            sum(revenue)::float8 as revenue,
            sum(clicks)::float8 as clicks,
            sum(impressions)::float8 as impressions
          from narrow_signals
          where url is not null
          group by url
        ),
        tasks as (
          select target_url as url, min(id) as task
          from opportunities
          where ${project}
            and status in ('open', 'in_progress', 'approved', 'awaiting_approval', 'implemented')
            and target_url is not null
            and evidence_refs @> jsonb_build_array(jsonb_build_object('type', 'page_review', 'ref', ${s.source}::text))
          group by target_url
        ),
        reduced as (
          select
            coalesce(latest.url, metrics.url) as url,
            latest.title,
            latest.audit_id,
            latest.audited,
            latest.readiness,
            latest.status,
            latest.issues,
            coalesce(metrics.terms, 0)::int as terms,
            metrics.best_rank,
            coalesce(metrics.near, 0)::int as near,
            coalesce(metrics.losing, 0)::int as losing,
            coalesce(metrics.citations, 0)::int as citations,
            coalesce(metrics.domains, 0)::int as domains,
            coalesce(metrics.conversions, 0)::int as conversions,
            metrics.revenue,
            metrics.clicks,
            metrics.impressions
          from latest
          full join metrics on metrics.url = latest.url
        ),
        inserted as (
          insert into page_inventory_rows (
            tenant_id, project_id, source, range_key, url_key, url,
            title, audit_id, audited, readiness, status, issues,
            terms, best_rank, near, losing, citations, domains,
            conversions, revenue, clicks, impressions, task
          )
          select
            ${s.tenant}, ${s.project}, ${s.source}, ${s.range}, ${keyFor(sql`reduced.url`)}, reduced.url,
            reduced.title, reduced.audit_id, reduced.audited, reduced.readiness, reduced.status, reduced.issues,
            reduced.terms, reduced.best_rank, reduced.near, reduced.losing, reduced.citations, reduced.domains,
            reduced.conversions, reduced.revenue, reduced.clicks, reduced.impressions, tasks.task
          from reduced
          left join tasks on tasks.url = reduced.url
          where reduced.url is not null
            and length(reduced.url) <= 4096
            and (left(reduced.url, 8) = 'https://' or left(reduced.url, 7) = 'http://' or reduced.url ~* '^https?://')
          returning losing, issues, near, citations, conversions, audit_id, status, terms, domains, clicks
        )
      select
        count(*)::int as "all",
        count(*) filter (where losing > 0)::int as declining,
        count(*) filter (where issues > 0)::int as fix,
        count(*) filter (where near > 0)::int as near,
        count(*) filter (where citations > 0)::int as cited,
        count(*) filter (where ${segments.coverage})::int as coverage,
        count(*) filter (where ${segments.attention})::int as attention,
        count(*) filter (where conversions > 0)::int as converting,
        count(*) filter (where audit_id is null)::int as unreviewed,
        (select day::text from anchor) as anchor,
        ${expiryExpr} as next_expiry
      from inserted
    `);

    const meta = metaRes.rows[0] as Record<string, unknown>;
    const anchor = (meta.anchor as string | null) ?? null;
    const nextExpiry = (meta.next_expiry as string | Date | null) ?? null;
    const counts: PageInventory['counts'] = {
      all: Number(meta.all ?? 0),
      declining: Number(meta.declining ?? 0),
      fix: Number(meta.fix ?? 0),
      near: Number(meta.near ?? 0),
      cited: Number(meta.cited ?? 0),
      coverage: Number(meta.coverage ?? 0),
      attention: Number(meta.attention ?? 0),
      converting: Number(meta.converting ?? 0),
      unreviewed: Number(meta.unreviewed ?? 0),
    };

    await tx.execute(sql`
      insert into page_inventory_snapshots (
        tenant_id, project_id, source, range_key, epoch, anchor_day, built_at, next_expiry_at, counts
      )
      values (
        ${s.tenant}, ${s.project}, ${s.source}, ${s.range}, ${recheck.currentEpoch}::bigint,
        ${anchor}::date, now(), ${nextExpiry ? new Date(nextExpiry).toISOString() : null}::timestamptz,
        ${JSON.stringify(counts)}::jsonb
      )
      on conflict (tenant_id, project_id, source, range_key) do update set
        epoch = excluded.epoch,
        anchor_day = excluded.anchor_day,
        built_at = excluded.built_at,
        next_expiry_at = excluded.next_expiry_at,
        counts = excluded.counts
    `);

    return { anchor, counts };
  });
}

// Single-page exact lookup using URL-key indexes and the brand citation GIN index.
function singlePageEvidence(s: Selection, pageKey: string) {
  const project = sql`tenant_id = ${s.tenant} and project_id = ${s.project}`;
  const scope = sql`${project} and data_origin = ${s.source}`;
  const inRange = sql`between ${s.from} and ${s.end}`;
  const match = (field: ReturnType<typeof sql>) => sql`${keyFor(field)} = ${pageKey}`;
  const window = s.range === 'all' ? sql`true` : sql`day > (select day from anchor) - ${parseInt(s.range, 10)}::int`;
  return sql`
    anchor as (select max(day) as day from search_performance where ${project} and source = 'gsc_csv' and ${s.source}::text <> 'demo_seed'),
    search_rows as (select page as url, query, clicks, impressions from search_performance
      where ${project} and source = 'gsc_csv' and ${s.source}::text <> 'demo_seed' and ${window} and ${match(sql`page`)}),
    terms as (select target_url as url, id, term, current_rank, previous_rank from keywords
      where ${scope} and target_url is not null and ${match(sql`target_url`)}),
    latest as (select distinct on (url) url, id, title, status_code, readiness_score, defects, fetched_at from page_audits
      where ${scope} and fetched_at ${inRange} and ${match(sql`url`)} order by url, fetched_at desc, id desc),
    cites as (select distinct c->>'url' as url, id, query, engine, observed_at from visibility_observations
      cross join lateral jsonb_array_elements(citations) c where ${scope} and observed_at ${inRange}
      and engine not in ('google_organic', 'bing_organic')
      and signal_brand_citation_keys(citations) @> array[${pageKey}]::text[]
      and c->>'belongsToBrand' = 'true' and ${match(sql`c->>'url'`)}),
    links as (select target_url as url, source_domain, anchor_text from backlinks where ${scope} and not is_lost and ${match(sql`target_url`)}),
    events as (select landing_url as url, source_channel, occurred_at, value_cents from revenue_events where ${scope}
      and event_type = 'conversion' and occurred_at ${inRange} and ${match(sql`landing_url`)}),
    tasks as (select target_url as url, min(id) as task from opportunities where ${project}
      and status in ('open', 'in_progress', 'approved', 'awaiting_approval', 'implemented') and target_url is not null
      and ${match(sql`target_url`)}
      and evidence_refs @> jsonb_build_array(jsonb_build_object('type', 'page_review', 'ref', ${s.source}::text)) group by target_url),
    merged as (
      select url, title, id as "auditId", fetched_at as audited, round(readiness_score)::int as readiness,
        status_code as status, jsonb_array_length(defects) as issues, coalesce(terms, 0) as terms,
        best as "bestRank", coalesce(near, 0) as near, coalesce(losing, 0) as losing, coalesce(citations, 0) as citations,
        coalesce(domains, 0) as domains, coalesce(conversions, 0) as conversions, revenue, clicks, impressions, task
      from latest
      full join (select url, count(*)::int as terms, min(current_rank) filter(where current_rank > 0) as best,
        count(*) filter(where current_rank between 4 and 10)::int as near,
        count(*) filter(where previous_rank > 0 and current_rank > previous_rank)::int as losing from terms group by url) k using(url)
      full join (select url, count(*)::int as citations from cites group by url) c using(url)
      full join (select url, count(distinct lower(source_domain))::int as domains from links group by url) b using(url)
      full join (select url, count(*)::int as conversions, sum(value_cents)::float8 as revenue from events group by url) r using(url)
      full join (select url, sum(clicks)::float8 clicks, sum(impressions)::float8 impressions from search_rows group by url) g using(url)
      left join tasks using(url)
    ), valid as (select * from merged where url ~* '^https?://' and length(url) <= 4096)
  `;
}

export function pageAdvice(row: PageRecord): PageInvestigation['advice'] {
  if (row.status && row.status >= 400) return {
    title: 'Restore access', reason: 'Latest audit returned HTTP ' + row.status + '.',
    next: 'Check whether the URL should still exist. Restore the page or review its replacement with the site owner.',
    verify: 'Repeat the audit and check that the intended destination is accessible.',
  };
  if (row.losing) return {
    title: 'Investigate ranking losses', reason: row.losing + (row.losing === 1 ? ' tracked term' : ' tracked terms') + ' moved down since the previous rank.',
    next: 'Compare the affected queries, search results and landing page intent. Check recent page changes before editing.',
    verify: 'Collect a fresh ranking for the same query, market and device. Record changes and possible confounders.',
  };
  if (row.issues) return {
    title: 'Resolve audit findings', reason: row.issues + (row.issues === 1 ? ' issue' : ' issues') + ' recorded in the latest matching audit.',
    next: 'Check the affected elements and prioritise the defects that prevent access or indexing.',
    verify: 'Re-audit this URL and compare the original issue codes against the latest result.',
  };
  if (!row.auditId) return {
    title: 'Establish an audit baseline', reason: 'No matching page audit in this period.',
    next: 'Confirm the URL is in scope and run a page audit.', verify: 'Check the HTTP status, canonical and indexability in the saved audit.',
  };
  if (row.near) return {
    title: 'Review first-page rankings', reason: row.near + (row.near === 1 ? ' tracked term ranks' : ' tracked terms rank') + ' between 4 and 10.',
    next: 'Compare the page against the search intent and identify missing evidence.', verify: 'Repeat the same search cohort and check recorded positions.',
  };
  return {
    title: 'Review page coverage', reason: 'No rank decline or technical defect recorded for this selection.',
    next: 'Review the queries and citation sources for evidence gaps.', verify: 'Record the next observation and any change in coverage.',
  };
}

async function readPage(db: SignalDb, s: Selection, key: string, canEdit: boolean): Promise<PageInvestigation> {
  if (!/^[a-f0-9]{64}$/.test(key)) throw httpError(400, 'Invalid page reference.');
  const result = await db.execute(sql`with ${singlePageEvidence(s, key)}
    select to_jsonb(v) as page, (select day::text from anchor) as "latestImport",
    (select jsonb_agg(a) from (select id, term, current_rank as rank, previous_rank as previous from terms
      order by (current_rank - previous_rank) desc nulls last, term limit 20) a) terms,
    (select jsonb_agg(a) from (select id, query, engine, observed_at as date from cites order by observed_at desc limit 15) a) answers,
    (select defects from latest limit 1) as issues,
    (select jsonb_agg(a) from (select distinct source_domain as domain, anchor_text as anchor from links order by 1, 2 limit 15) a) sources,
    (select jsonb_agg(a) from (select source_channel as channel, occurred_at as date, value_cents as value from events order by occurred_at desc limit 15) a) events,
    (select jsonb_agg(a) from (select query, sum(clicks)::float8 clicks, sum(impressions)::float8 impressions from search_rows
      group by query order by clicks desc, impressions desc, query limit 15) a) searches
    from valid v limit 1`);
  const row = result.rows[0] as unknown as PageInvestigation | undefined;
  if (!row) throw httpError(404, 'Page unavailable for this source and range.');
  return {
    latestImport: row.latestImport, page: { ...row.page, key }, advice: pageAdvice(row.page), canEdit,
    terms: row.terms ?? [], answers: row.answers ?? [], issues: (row.issues ?? []).slice(0, 15),
    sources: row.sources ?? [], events: row.events ?? [], searches: row.searches ?? [],
  };
}

export function registerPageIntelligence(app: FastifyInstance, db: SignalDb) {
  const prefix = '/api/projects/:projectId/pages';
  app.get(prefix, async (req, reply) => {
    requirePermission(req, 'workspace:read');
    const s = await selection(db, req);
    const size = 25;
    const snap = await ensurePageSnapshot(db, s);

    let counts: PageInventory['counts'];
    let rows: PageRecord[];

    if (!s.query) {
      counts = snap.counts;
      const listRes = await db.execute(sql`
        with listing as (
          select
            url, url_key as key, title, audit_id as "auditId", audited,
            readiness, status, issues, terms, best_rank as "bestRank",
            near, losing, citations, domains, conversions, revenue, clicks, impressions, task
          from page_inventory_rows
          where tenant_id = ${s.tenant} and project_id = ${s.project}
            and source = ${s.source} and range_key = ${s.range}
            and ${segments[s.segment]}
          order by ${sorting[s.sort]}, url
          limit ${size} offset ${(s.page - 1) * size}
        )
        select coalesce(jsonb_agg(listing), '[]'::jsonb) as listing from listing
      `);
      rows = ((listRes.rows[0]?.listing ?? []) as unknown) as PageRecord[];
    } else {
      const qLower = s.query.toLowerCase();
      const filteredRes = await db.execute(sql`
        with matched as (
          select *
          from page_inventory_rows
          where tenant_id = ${s.tenant} and project_id = ${s.project}
            and source = ${s.source} and range_key = ${s.range}
            and (position(${qLower} in lower(url)) > 0 or position(${qLower} in lower(coalesce(title, ''))) > 0)
        ),
        listing as (
          select
            url, url_key as key, title, audit_id as "auditId", audited,
            readiness, status, issues, terms, best_rank as "bestRank",
            near, losing, citations, domains, conversions, revenue, clicks, impressions, task
          from matched
          where ${segments[s.segment]}
          order by ${sorting[s.sort]}, url
          limit ${size} offset ${(s.page - 1) * size}
        )
        select
          count(*)::int as "all",
          count(*) filter (where losing > 0)::int as declining,
          count(*) filter (where issues > 0)::int as fix,
          count(*) filter (where near > 0)::int as near,
          count(*) filter (where citations > 0)::int as cited,
          count(*) filter (where ${segments.coverage})::int as coverage,
          count(*) filter (where ${segments.attention})::int as attention,
          count(*) filter (where conversions > 0)::int as converting,
          count(*) filter (where audit_id is null)::int as unreviewed,
          (select jsonb_agg(listing) from listing) as listing
        from matched
      `);
      const { listing, ...totals } = filteredRes.rows[0]!;
      counts = totals as PageInventory['counts'];
      rows = (listing ?? []) as PageRecord[];
    }

    const inventory: PageInventory = {
      rows,
      page: s.page,
      size,
      total: counts[s.segment],
      counts,
      source: s.source,
      range: s.range,
      asOf: s.end,
      from: s.range === 'all' ? null : s.from,
      latestImport: snap.anchor,
      canEdit: hasPermission(req.tenantCtx.role, 'research:run'),
    };
    return reply.header('Cache-Control', 'private, no-store').send(inventory);
  });

  app.get(prefix + '/:key', async (req, reply) => {
    requirePermission(req, 'workspace:read');
    const s = await selection(db, req);
    const { key } = req.params as { key: string };
    return reply.header('Cache-Control', 'private, no-store').send(await readPage(db, s, key, hasPermission(req.tenantCtx.role, 'research:run')));
  });

  app.post(prefix + '/:key/review', async (req, reply) => {
    requirePermission(req, 'research:run');
    const s = await selection(db, req);
    const { key } = req.params as { key: string };
    const { page, advice, issues, latestImport } = await readPage(db, s, key, true);
    const actorId = req.tenantCtx.userId;
    const out = await db.transaction(async (tx) => {
      const [target] = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, s.project), eq(projects.tenantId, s.tenant))).for('update');
      if (!target) throw httpError(404, 'Project not found.');
      const [open] = await tx.select({ id: opportunities.id }).from(opportunities).where(and(
        eq(opportunities.tenantId, s.tenant),
        eq(opportunities.projectId, s.project),
        eq(opportunities.targetUrl, page.url),
        sql`status in ('open','in_progress','approved','awaiting_approval','implemented') and evidence_refs @> jsonb_build_array(jsonb_build_object('type','page_review','ref',${s.source}::text))`,
      ));
      if (open) return { id: open.id, created: false };
      const id = 'opp_' + randomUUID();
      const when = new Date().toISOString();
      await tx.insert(opportunities).values({
        id, tenantId: s.tenant, projectId: s.project, targetUrl: page.url,
        title: advice.title + ' · ' + (page.title || page.url).slice(0, 120), summary: advice.reason, category: 'page_review',
        priorityScore: 0, confidence: 0, evidenceStrength: 0, effortLevel: 'unassessed', riskLevel: 'unassessed',
        proposedSolution: advice.next, successCriteria: advice.verify, affectedPages: [page.url], status: 'in_progress', dataOrigin: 'derived',
        evidenceRefs: [
          {
            type: 'page_review', ref: s.source, detail: JSON.stringify({
              captured: when, range: s.range, page, latestImport,
              issueCodes: issues.map((issue) => issue.code), issuesTruncated: (page.issues ?? 0) > issues.length,
            }),
          },
          { type: 'assignment', ref: actorId, detail: 'Started a page review on ' + when },
        ],
      });
      await tx.insert(auditLogs).values({
        id: 'log_' + randomUUID(), tenantId: s.tenant, actorId, action: 'page.review_started', resourceType: 'opportunity',
        resourceId: id, metadata: { projectId: s.project, key, source: s.source },
      });
      return { id, created: true };
    });
    return reply.code(out.created ? 201 : 200).send(out);
  });
}
