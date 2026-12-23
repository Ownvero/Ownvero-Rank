import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { and, auditLogs, eq, projects, searchPerformance, sql, type OwnveroRankDb } from '@ownvero-rank/db';
import { hasPermission, hostMatchesAnyDomain, type WindowKey } from '@ownvero-rank/contracts';
import { measureClickChange, outlookDays, weeklyClickOutlook } from '@ownvero-rank/intelligence';
import { httpError, requirePermission } from './auth.js';

const root = '/api/projects/:projectId/search-performance';
const source = 'gsc_csv';
const rangeSchema = { enum: ['7d', '30d', '90d', 'all'] };
const dimensionSchema = { enum: ['query', 'page'] };
const pageSchema = { type: 'integer', minimum: 1, maximum: 10_000_000 };
const maxRows = 5_000;
const maxBytes = 512 * 1024;
const size = 20;
type Params = { projectId: string };
type Scope = Params & { tenantId: string };
type Filters = {
  range?: WindowKey; dimension?: 'query' | 'page'; term?: string;
  focus?: keyof typeof order; page?: number;
};
type ImportRow = Omit<typeof searchPerformance.$inferInsert, 'importedAt'>;

// Restrict the grain: a Queries or Pages summary cannot be joined to a Dates
// export to reconstruct the missing daily pairs. Ignore optional rounded CTR.
function parseImport(csv: string, scope: Scope, domains: string[]) {
  if (Buffer.byteLength(csv) > maxBytes) throw httpError(413, 'Upload at most 512 KiB per file.');
  const lines = csv.replace(/^\uFEFF/, '').trim().split(/\r\n?|\n/);
  if (lines.length > maxRows + 1) throw httpError(413, 'Upload at most 5,000 rows per file.');
  const invalid = (index: number, message: string) => httpError(400, `Line ${index + 1} · ${message}`);
  function fields(line: string, index: number) {
    const result: string[] = [];
    const field = /(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/y;
    while (true) {
      const match = field.exec(line);
      if (!match || result.length === 7) throw invalid(index, 'Check commas, quotes and column count.');
      result.push((match[1]?.replaceAll('""', '"') ?? match[2]!).trim());
      if (!match[3]) return result;
    }
  }
  const required = ['date', 'query', 'page', 'clicks', 'impressions', 'position'];
  const headers = fields(lines[0]!, 0).map(s => s.toLowerCase().replace(/^average position$/, 'position'));
  if (new Set(headers).size !== headers.length || !required.every(h => headers.includes(h)) ||
    headers.some(h => !required.includes(h) && h !== 'ctr')) {
    throw invalid(0, 'Use only date, query, page, clicks, impressions, position and optional CTR.');
  }
  const rows = new Map<string, ImportRow>();
  const today = new Date().toISOString().slice(0, 10);
  for (let i = 1; i < lines.length; i++) {
    const cells = fields(lines[i]!, i);
    if (cells.length !== headers.length || /[\u0000-\u001f\ufffd]/u.test(lines[i]!)) throw invalid(i, 'Check values and UTF-8 encoding.');
    const get = (name: string) => cells[headers.indexOf(name)]!;
    const day = get('date');
    const instant = Date.parse(day);
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || !Number.isFinite(instant) || day < '2000-01-01' || day > today ||
      new Date(instant).toISOString().slice(0, 10) !== day) throw invalid(i, 'Use a valid YYYY-MM-DD date through today.');
    const query = get('query');
    if (!query || query.length > 512) throw invalid(i, 'Supply a search query of up to 512 characters.');
    const rawPage = get('page');
    let url: URL;
    try { url = new URL(rawPage); } catch { throw invalid(i, 'Supply an absolute landing page URL.'); }
    if (!/^https?:\/\//i.test(rawPage) || url.username || url.password || !hostMatchesAnyDomain(url.hostname, domains) ||
      url.href.length > 2048 || /\s/.test(rawPage)) throw invalid(i, 'Use a project HTTP(S) page without credentials, up to 2,048 characters.');
    const page = url.href;
    const clicks = Number(get('clicks'));
    const impressions = Number(get('impressions'));
    const position = Number(get('position'));
    if (!['clicks', 'impressions'].every(key => /^\d+$/.test(get(key))) || impressions < 1 || impressions > 2147483647 || clicks > impressions) {
      throw invalid(i, 'Use whole numbers, positive impressions and clicks from zero through impressions.');
    }
    if (!/^\d+(?:\.\d+)?$/.test(get('position')) || position < 1 || position > 100000) throw invalid(i, 'Position must be between 1 and 100,000.');
    const pairKey = crypto.createHash('sha256').update(JSON.stringify([query, page])).digest('hex');
    const key = day + pairKey;
    const prior = rows.get(key);
    if (prior && (prior.clicks !== clicks || prior.impressions !== impressions || prior.position !== position)) {
      throw invalid(i, 'Conflicting values for the same date, query and page. Supply one unsegmented row.');
    }
    rows.set(key, { ...scope, source, day, pairKey, query, page, clicks, impressions, position });
  }
  if (!rows.size) throw httpError(400, 'Add daily rows under the CSV header.');
  return { rows: [...rows.values()], duplicates: lines.length - 1 - rows.size };
}

const projectFilter = (scope: Scope) => and(eq(projects.tenantId, scope.tenantId), eq(projects.id, scope.projectId));
const predicate = (scope: Scope) => sql`tenant_id = ${scope.tenantId} and project_id = ${scope.projectId} and source = ${source}`;
const dayMs = 86400000;
function shift(date: string, days: number) {
  return new Date(Date.parse(date) + days * dayMs).toISOString().slice(0, 10);
}
type Executor = Pick<OwnveroRankDb, 'execute'>;
function windowTotals(from: string, to: string, observedDays: number, clicks: number, impressions: number, weighted: number) {
  return { from, to, clicks, impressions, ctr: clicks / impressions, position: weighted / impressions, observedDays,
    days: (Date.parse(to) - Date.parse(from)) / dayMs + 1 };
}

// One aggregate query for the whole tenant. Each project retains its own
// reporting anchor. Never join one property's rows to another's observations.
async function importedPortfolio(db: Executor, tenant: string, range: WindowKey) {
  const days = range === 'all' ? null : Number.parseInt(range, 10);
  const { rows } = await db.execute(sql`
    WITH anchors AS (
      SELECT project_id, max(day) AS latest, min(day) AS earliest
      FROM search_performance WHERE tenant_id=${tenant} AND source=${source} GROUP BY project_id
    ), periods AS (
      SELECT a.project_id, ${days ? sql`s.day > a.latest - ${days}::int` : sql`true`} AS active,
        count(distinct s.day) AS observed, sum(clicks) AS clicks, sum(impressions) AS impressions,
        sum(position * impressions) AS weighted
      FROM anchors a JOIN search_performance s ON s.project_id=a.project_id
      WHERE s.tenant_id=${tenant} AND s.source=${source}
        ${days ? sql`AND s.day > a.latest - ${days * 2}::int` : sql``}
      GROUP BY a.project_id, active
    )
    SELECT p.id, to_char(a.latest, 'YYYY-MM-DD') AS latest, to_char(a.earliest, 'YYYY-MM-DD') AS earliest,
      t.active, t.observed, t.clicks, t.impressions, t.weighted
    FROM projects p LEFT JOIN anchors a ON a.project_id=p.id
      LEFT JOIN periods t ON t.project_id=p.id
    WHERE p.tenant_id=${tenant} ORDER BY p.id, t.active DESC`);
  type Period = ReturnType<typeof windowTotals>;
  const results = new Map<string, { projectId: string; current: Period | null; previous: Period | null; comparable: boolean }>();
  for (const row of rows) {
    const projectId = String(row.id);
    const project = results.get(projectId) ?? { projectId, current: null, previous: null, comparable: false };
    if (row.latest) {
      const end = shift(String(row.latest), row.active ? 0 : -days!);
      project[row.active ? 'current' : 'previous'] = windowTotals(days ? shift(end, 1 - days) : String(row.earliest),
        end, Number(row.observed), Number(row.clicks), Number(row.impressions), Number(row.weighted));
      project.comparable = Boolean(days && project.current?.observedDays === days && project.previous?.observedDays === days);
    }
    results.set(projectId, project);
  }
  return { source, dataOrigin: 'imported', range, projects: [...results.values()] };
}

async function readSummary(db: Executor, scope: Scope, range: WindowKey, withOutlook = false) {
  const days = range === 'all' ? null : Number.parseInt(range, 10);
  // Full history is needed only for Overview and the weekly detail, never for
  // each keystroke or page of the evidence grid.
  const lookback = Math.max((days ?? 0) * 2, withOutlook ? outlookDays : 0);
  const { rows } = await db.execute(sql`
    SELECT to_char(day, 'YYYY-MM-DD') AS date, sum(clicks) AS clicks, sum(impressions) AS impressions,
      sum(position * impressions) AS weighted, max(imported_at) AS imported
    FROM search_performance WHERE ${predicate(scope)}
    ${days ? sql`AND day >= (SELECT max(day) FROM search_performance WHERE ${predicate(scope)}) - ${lookback - 1}::int` : sql``}
    GROUP BY day ORDER BY day`);
  const daily = rows.map(r => ({ date: String(r.date), clicks: Number(r.clicks), impressions: Number(r.impressions),
    weighted: Number(r.weighted), imported: new Date(String(r.imported)).getTime() }));
  const latestDate = daily.at(-1)?.date ?? null;
  const start = latestDate ? (days ? shift(latestDate, 1 - days) : daily[0]!.date) : null;
  function period(from: string, to: string) {
    const data = daily.filter(d => d.date >= from && d.date <= to);
    if (!data.length) return null;
    const clicks = data.reduce((n, d) => n + d.clicks, 0);
    const impressions = data.reduce((n, d) => n + d.impressions, 0);
    return windowTotals(from, to, data.length, clicks, impressions, data.reduce((n, d) => n + d.weighted, 0));
  }
  const current = start && latestDate ? period(start, latestDate) : null;
  const previous = start && days ? period(shift(start, -days), shift(start, -1)) : null;
  const comparable = Boolean(days && current?.observedDays === days && previous?.observedDays === days);
  const points = daily.map(({ date, clicks, impressions }) => ({ date, clicks, impressions }));
  const lookup = new Map(points.map(d => [d.date, d]));
  return { source, dataOrigin: 'imported', latestDate, current, previous,
    lastImportedAt: latestDate ? new Date(Math.max(...daily.filter(d => d.date >= (previous?.from ?? start!)).map(d => d.imported))).toISOString() : null,
    comparable, change: comparable ? measureClickChange(previous!, current!) : null,
    outlook: withOutlook ? weeklyClickOutlook(points) : undefined,
    trend: points.filter(d => start && d.date >= start).slice(-90).map(point => ({
      ...point, prior: comparable ? lookup.get(shift(point.date, -days!)) : null,
    })) };
}

const order = {
  clicks: sql`clicks DESC, impressions DESC`,
  declines: sql`clicks - prior_clicks, clicks DESC`,
  gains: sql`clicks - prior_clicks DESC, clicks DESC`,
  decay: sql`clicks - baseline_clicks, clicks DESC`,
  ctr: sql`(prior_ctr - ctr) * impressions DESC`,
  overlap: sql`shared_days DESC, impressions DESC`,
};
const focusFilter = {
  clicks: sql`TRUE`,
  declines: sql`clicks < prior_clicks`,
  gains: sql`clicks > prior_clicks`,
  decay: sql`clicks < prior_clicks AND prior_clicks < baseline_clicks`,
  ctr: sql`impressions >= 100 AND prior_impressions >= 100 AND abs(position - prior_position) <= 1
    AND prior_ctr - ctr >= 0.01 - 1e-12`,
  overlap: sql`shared_days >= 2`,
};
async function explore(db: Executor, scope: Scope, filters: Filters, summary: Awaited<ReturnType<typeof readSummary>>) {
  const focus = filters.focus ?? 'clicks';
  if (!summary.current || (!summary.comparable && !['clicks', 'overlap'].includes(focus))) return { total: 0, rows: [] };
  const start = summary.current.from;
  const priorStart = summary.previous?.from ?? start;
  const decay = focus === 'decay';
  const earliest = decay ? shift(priorStart, -summary.current.days) : priorStart;
  const group = filters.dimension === 'page' ? sql`page` : sql`query`;
  const term = filters.term?.trim();
  // A missing record is unknown. Compare only groups covering every date in
  // each period. Page aggregation uses impressions as the position weight.
  const data = await db.execute(sql`
    WITH daily AS (
      SELECT ${group} AS label, day, CASE WHEN day >= ${start}::date THEN 0
        WHEN day >= ${priorStart}::date THEN 1 ELSE 2 END AS period_no,
        sum(clicks) AS c, sum(impressions) AS i, sum(position * impressions) AS w,
        count(*) FILTER (WHERE impressions >= 10) AS material
      FROM search_performance WHERE ${predicate(scope)}
        AND day >= ${earliest}::date
        ${term ? sql`AND strpos(lower(${group}), lower(${term})) > 0` : sql``}
      GROUP BY ${group}, day
    ), totals AS (
      SELECT label, period_no, sum(c)::float8 AS clicks, sum(i)::float8 AS impressions,
        sum(c)::float8 / sum(i)::float8 AS ctr, sum(w) / sum(i)::float8 AS position, count(*)::int AS observed,
        count(*) FILTER (WHERE material >= 2)::int AS shared_days
      FROM daily GROUP BY label, period_no
    ), compared AS (
      SELECT n.*, p.clicks AS prior_clicks, p.impressions AS prior_impressions, p.ctr AS prior_ctr, p.position AS prior_position,
        ${decay ? sql`b.clicks` : sql`NULL::float8`} AS baseline_clicks
      FROM totals n LEFT JOIN totals p ON n.label=p.label AND p.period_no = 1
        AND n.observed = ${summary.current.days} AND p.observed = ${summary.current.days}
      ${decay ? sql`JOIN totals b ON n.label=b.label AND b.period_no = 2 AND b.observed = ${summary.current.days}` : sql``}
      WHERE n.period_no = 0
    )
    SELECT *, count(*) OVER () AS total, ${filters.dimension === 'page' ? sql`ownvero_rank_page_key(label)` : sql`NULL`} AS page_key
    FROM compared WHERE ${focusFilter[focus]}
    ORDER BY ${order[focus]}, label LIMIT ${size} OFFSET ${((filters.page ?? 1) - 1) * size}`);
  const rows = data.rows.map(r => {
    const counts = { clicks: Number(r.clicks), impressions: Number(r.impressions) };
    const prior = r.prior_clicks == null ? null : { clicks: Number(r.prior_clicks), impressions: Number(r.prior_impressions),
      ctr: Number(r.prior_ctr), position: Number(r.prior_position) };
    return { ...counts, label: String(r.label), ctr: Number(r.ctr), position: Number(r.position),
      observedDays: Number(r.observed), sharedDays: filters.dimension === 'page' ? null : Number(r.shared_days),
      pageKey: r.page_key == null ? null : String(r.page_key),
      baseline: decay ? { from: earliest, to: shift(priorStart, -1), clicks: Number(r.baseline_clicks) } : null,
      prior, change: prior ? measureClickChange(prior, counts) : null };
  });
  return { rows, total: Number(data.rows[0]?.total ?? 0) };
}

export function registerSearchPerformance(app: FastifyInstance, db: OwnveroRankDb) {
  async function project(scope: Scope) {
    const [row] = await db.select({ primary: projects.primaryDomain, extra: projects.additionalDomains })
      .from(projects).where(projectFilter(scope));
    if (!row) throw httpError(404, 'Project not found');
    return row;
  }

  app.post<{ Params: Params; Body: { csv: string } }>(root + '/import', {
    schema: { body: { type: 'object', required: ['csv'], properties: { csv: { type: 'string', minLength: 1 } } } },
    config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    requirePermission(req, 'research:run');
    const { tenantId, userId } = req.tenantCtx;
    const scope = { tenantId, projectId: req.params.projectId };
    const site = await project(scope);
    const { rows, duplicates } = parseImport(req.body.csv, scope, [site.primary, ...site.extra]);
    const result = await db.transaction(async tx => {
      let written = 0;
      // Consistent lock order across concurrent overlapping files. Matched
      // revisions replace that day's figures only. Identical retries are no-ops.
      rows.sort((a, b) => (a.day + a.pairKey).localeCompare(b.day + b.pairKey));
      for (let i = 0; i < rows.length; i += 500) {
        const t = searchPerformance;
        const changed = await tx.insert(t).values(rows.slice(i, i + 500)).onConflictDoUpdate({
          target: [t.tenantId, t.projectId, t.source, t.day, t.pairKey],
          set: { clicks: sql`excluded.clicks`, impressions: sql`excluded.impressions`,
            position: sql`excluded.position`, importedAt: sql`now()` },
          setWhere: sql`(${t.clicks}, ${t.impressions}, ${t.position}) IS DISTINCT FROM (excluded.clicks, excluded.impressions, excluded.position)`,
        }).returning();
        written += changed.length;
      }
      const metadata = { source, written, unchanged: rows.length - written, duplicates, from: rows[0]!.day, to: rows.at(-1)!.day };
      await tx.insert(auditLogs).values({ id: 'aud_' + crypto.randomUUID(), tenantId, actorId: userId,
        action: 'search_performance.import', resourceType: 'project', resourceId: scope.projectId, metadata });
      return metadata;
    });
    return reply.code(201).send(result);
  });

  app.get<{ Querystring: Filters }>('/api/portfolio/search', {
    schema: { querystring: { type: 'object', properties: { range: rangeSchema } } },
  }, async (req, reply) => {
    requirePermission(req, 'workspace:read');
    reply.header('Cache-Control', 'private, no-store');
    const result = await importedPortfolio(db, req.tenantCtx.tenantId, req.query.range ?? '30d');
    const allowed = req.tenantCtx.allowedProjectIds;
    if (allowed === null || allowed === undefined) return result;
    return { ...result, projects: result.projects.filter((p) => allowed.includes(p.projectId)) };
  });

  app.get<{ Params: Params; Querystring: Filters }>(root + '/summary', {
    schema: { querystring: { type: 'object', properties: { range: rangeSchema } } },
  }, async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    requirePermission(req, 'workspace:read');
    const scope = { tenantId: req.tenantCtx.tenantId, projectId: req.params.projectId };
    await project(scope);
    return readSummary(db, scope, req.query.range ?? '30d', true);
  });

  app.post<{ Params: Params; Body: Filters }>(root, {
    schema: { body: { type: 'object', properties: { range: rangeSchema, dimension: dimensionSchema,
      focus: { enum: Object.keys(order) }, page: pageSchema, term: { type: 'string', maxLength: 512, pattern: '^[^\\u0000]*$' } } } },
  }, async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    requirePermission(req, 'workspace:read');
    const scope = { tenantId: req.tenantCtx.tenantId, projectId: req.params.projectId };
    const filters = req.body;
    if (filters.dimension !== 'page' && filters.focus === 'decay') throw httpError(400, 'Sustained declines require page grouping.');
    if (filters.dimension === 'page' && filters.focus === 'overlap') throw httpError(400, 'Overlap requires query grouping.');
    await project(scope);
    return db.transaction(async tx => {
      const summary = await readSummary(tx, scope, filters.range ?? '30d');
      let grid = await explore(tx, scope, filters, summary);
      let page = filters.page ?? 1;
      if (page > 1 && !grid.total) {
        page = 1;
        grid = await explore(tx, scope, { ...filters, page }, summary);
      }
      return { summary, ...grid, page, size, canImport: hasPermission(req.tenantCtx.role, 'research:run') };
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
  });

  app.post<{ Params: Params; Body: { label: string; dimension: 'query' | 'page'; range: WindowKey; page?: number; periods?: 2 | 3 } }>(root + '/evidence', {
    schema: { body: { type: 'object', required: ['dimension', 'label', 'range'], properties: {
      label: { type: 'string', minLength: 1, maxLength: 2048, pattern: '^[^\\u0000]*$' },
      dimension: dimensionSchema, range: rangeSchema, page: pageSchema, periods: { enum: [2, 3] },
    } } },
  }, async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    requirePermission(req, 'workspace:read');
    const scope = { tenantId: req.tenantCtx.tenantId, projectId: req.params.projectId };
    const { label, dimension, range, page = 1, periods = 2 } = req.body;
    await project(scope);
    const group = dimension === 'page' ? sql`page` : sql`query`;
    const days = range === 'all' ? null : Number.parseInt(range, 10);
    const result = await db.execute(sql`
      SELECT to_char(day, 'YYYY-MM-DD') AS date, query, page, ownvero_rank_page_key(page) AS page_key, clicks, impressions, position, imported_at, count(*) OVER () AS total
      FROM search_performance WHERE ${predicate(scope)} AND ${group} = ${label}
        ${days ? sql`AND day >= (SELECT max(day) FROM search_performance WHERE ${predicate(scope)}) - ${periods * days - 1}::int` : sql``}
      ORDER BY day DESC, impressions DESC, pair_key LIMIT ${size} OFFSET ${(page - 1) * size}`);
    return { page, size, total: Number(result.rows[0]?.total ?? 0), rows: result.rows };
  });
}
