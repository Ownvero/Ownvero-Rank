import { registerSnapshots } from './snapshots.js';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { and, asc, auditLogs, desc, eq, gt, inArray, keywords, projects, rankSnapshots, sql, type OwnveroRankDb } from '@ownvero-rank/db';
import { hasPermission } from '@ownvero-rank/contracts';
import { httpError, requirePermission } from './auth.js';

const movements = {
  all: undefined,
  quick: sql`${keywords.currentRank} between 4 and 10 and ${keywords.monthlyVolume} > 0`,
  rising: sql`${keywords.currentRank} > 0 and ${keywords.currentRank} < ${keywords.previousRank}`,
  declining: sql`${keywords.previousRank} > 0 and ${keywords.currentRank} > ${keywords.previousRank}`,
  unknown: sql`${keywords.currentRank} is null`,
};
const order = {
  volume_desc: sql`${keywords.monthlyVolume} desc nulls last`,
  term: sql`lower(${keywords.term})`,
  rank_asc: sql`${keywords.currentRank} asc nulls last`,
  kd_asc: sql`${keywords.difficulty} asc nulls last`,
  updated: desc(keywords.updatedAt),
};
const idsSchema = { type: 'array', minItems: 1, maxItems: 250, uniqueItems: true, items: { type: 'string', minLength: 1, maxLength: 128, pattern: '^[^\\u0000]*$' } };
const inputSchema = {
  type: 'object',
  properties: {
    q: { type: 'string', maxLength: 200, pattern: '^[^\\u0000]*$' },
    intent: { enum: ['all', 'informational', 'transactional', 'commercial', 'navigational'] },
    origin: { enum: ['all', 'derived', 'imported', 'live_observed', 'provider_estimate', 'demo_seed', 'simulated'] },
    movement: { enum: Object.keys(movements) },
    sort: { enum: Object.keys(order) },
    page: { type: 'integer', minimum: 1, maximum: 10_000_000 },
    ids: idsSchema,
  },
};

type Input = {
  q?: string; intent?: string; origin?: string; movement?: keyof typeof movements;
  sort?: keyof typeof order; page?: number; ids?: string[];
};
type Params = { projectId: string };
type Keyword = typeof keywords.$inferSelect;

// Older records use live_observed for a live provider request, even when the figures are estimates.
const origin = sql<string>`case when ${keywords.source} = 'dataforseo' then 'provider_estimate' else ${keywords.dataOrigin} end`;
function predicate(tenantId: string, projectId: string, filters: Input) {
  const text = filters.q?.trim();
  return and(
    eq(keywords.tenantId, tenantId), eq(keywords.projectId, projectId),
    filters.ids && inArray(keywords.id, filters.ids),
    filters.intent && filters.intent !== 'all' ? eq(keywords.intent, filters.intent) : undefined,
    filters.origin && filters.origin !== 'all' ? eq(origin, filters.origin) : undefined,
    movements[filters.movement ?? 'all'],
    // A literal substring, including any percent and underscore signs in imported terms.
    text ? sql`(strpos(lower(${keywords.term}), lower(${text})) > 0
      or strpos(lower(${keywords.cluster}), lower(${text})) > 0
      or strpos(lower(${keywords.targetUrl}), lower(${text})) > 0)` : undefined,
  );
}

function publicRow(row: Keyword) {
  const { tenantId, projectId, ...data } = row;
  return {
    ...data,
    dataOrigin: row.source === 'dataforseo' ? 'provider_estimate' : row.dataOrigin,
    cpcCurrency: row.source === 'dataforseo' || row.source === 'csv_usd' ? 'USD'
      : row.dataOrigin === 'demo_seed' || row.source === 'csv_gbp' ? 'GBP' : row.source === 'csv_eur' ? 'EUR' : null,
  };
}

// Quote delimiters and neutralise formula prefixes even after leading whitespace.
function csvCell(value: string | number | null) {
  if (value === null) return '';
  if (typeof value === 'number') return String(value);
  const safe = /^[\s\u0000-\u001f]*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

async function* exportKeywords(db: OwnveroRankDb, where: ReturnType<typeof predicate>) {
  // Walk stable IDs in bounded batches independent of the interactive sort and current page.
  yield 'term,cluster,intent,market,monthly_volume,difficulty,cpc_minor_units,cpc_currency,current_rank,previous_rank,target_url,ai_overview_detected,origin,source,updated_at\r\n';
  let last: string | undefined;
  while (true) {
    const batch: Keyword[] = await db.select().from(keywords)
      .where(and(where, last === undefined ? undefined : gt(keywords.id, last))).orderBy(asc(keywords.id)).limit(500);
    if (!batch.length) return;
    yield batch.map(publicRow).map(k => [
      k.term, k.cluster, k.intent, k.market, k.monthlyVolume, k.difficulty, k.cpcPence, k.cpcCurrency,
      k.currentRank, k.previousRank, k.targetUrl, k.aiOverviewPresent ? 'true' : null,
      k.dataOrigin, k.source, k.updatedAt.toISOString(),
    ].map(csvCell).join(',') + '\r\n').join('');
    if (batch.length < 500) return;
    last = batch[batch.length - 1]!.id;
  }
}

const prefix = '/api/projects/:projectId/research';
export function registerResearchGrid(app: FastifyInstance, db: OwnveroRankDb) {
  registerSnapshots(app, db);
  async function scope(tenantId: string, projectId: string) {
    const [project] = await db.select({ id: projects.id }).from(projects)
      .where(and(eq(projects.tenantId, tenantId), eq(projects.id, projectId)));
    if (!project) throw httpError(404, 'Project not found');
  }

  app.post<{ Params: Params; Body: Input }>(prefix + '/grid', { schema: { body: inputSchema } }, async (req) => {
    requirePermission(req, 'workspace:read');
    const { tenantId, role } = req.tenantCtx;
    const { projectId } = req.params;
    await scope(tenantId, projectId);
    const where = predicate(tenantId, projectId, req.body);
    const [count] = await db.select({ total: sql<number>`count(*)::int` }).from(keywords).where(where);
    const total = count!.total;
    const size = 25;
    const page = Math.min(req.body.page ?? 1, Math.max(1, Math.ceil(total / size)));
    const rows = await db.select().from(keywords).where(where)
      .orderBy(order[req.body.sort ?? 'volume_desc'], asc(keywords.id)).limit(size).offset((page - 1) * size);
    return { page, size, total, canEdit: hasPermission(role, 'research:run'), rows: rows.map(publicRow) };
  });

  app.post<{ Params: Params; Body: Input }>(prefix + '/export', {
    schema: { body: inputSchema }, config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    requirePermission(req, 'workspace:read');
    const { tenantId } = req.tenantCtx;
    const { projectId } = req.params;
    await scope(tenantId, projectId);
    await db.insert(auditLogs).values({
      id: 'aud_' + crypto.randomUUID(), tenantId, actorId: req.tenantCtx.userId,
      action: 'research.export_requested', resourceType: 'project', resourceId: projectId,
      metadata: { selectedCount: req.body.ids?.length ?? null, queryApplied: Boolean(req.body.q) },
    });
    return reply.type('text/csv; charset=utf-8').header('Cache-Control', 'private, no-store')
      .header('Content-Disposition', 'attachment; filename="keywords.csv"')
      .send(Readable.from(exportKeywords(db, predicate(tenantId, projectId, req.body))));
  });

  app.patch<{ Params: Params; Body: { ids: string[]; cluster: string } }>(prefix + '/cluster', {
    schema: { body: { type: 'object', required: ['ids', 'cluster'], properties: {
      ids: idsSchema, cluster: { type: 'string', maxLength: 120, pattern: '^[^\\u0000]*$' },
    } } },
  }, async (req) => {
    requirePermission(req, 'research:run');
    const { tenantId, userId } = req.tenantCtx;
    const { projectId } = req.params;
    const { ids } = req.body;
    const cluster = req.body.cluster.trim();
    if (!cluster) throw httpError(400, 'Enter a cluster name');
    await scope(tenantId, projectId);
    return db.transaction(async (tx) => {
      const where = predicate(tenantId, projectId, { ids });
      const before = await tx.select({ id: keywords.id, cluster: keywords.cluster }).from(keywords)
        .where(where).orderBy(asc(keywords.id)).for('update');
      if (before.length !== ids.length) throw httpError(404, 'Selection no longer available');
      await tx.update(keywords).set({ cluster, updatedAt: new Date() }).where(where);
      await tx.insert(auditLogs).values({
        id: 'aud_' + crypto.randomUUID(), tenantId, actorId: userId, action: 'research.cluster',
        resourceType: 'project', resourceId: projectId, metadata: { before, cluster },
      });
      return { updated: before.length };
    });
  });

  app.get<{ Params: Params & { id: string } }>(prefix + '/grid/:id', async (req) => {
    requirePermission(req, 'workspace:read');
    const { tenantId } = req.tenantCtx;
    const { projectId, id } = req.params;
    await scope(tenantId, projectId);
    const [row] = await db.select().from(keywords).where(and(predicate(tenantId, projectId, {}), eq(keywords.id, id)));
    if (!row) throw httpError(404, 'Keyword not found');
    const snapshots = await db.select({
      id: rankSnapshots.id, rank: rankSnapshots.rank, engine: rankSnapshots.engine, rankedUrl: rankSnapshots.rankedUrl,
      observedAt: rankSnapshots.observedAt, serpFeatures: rankSnapshots.serpFeatures, dataOrigin: rankSnapshots.dataOrigin,
    }).from(rankSnapshots).where(and(eq(rankSnapshots.tenantId, tenantId), eq(rankSnapshots.projectId, projectId),
      eq(rankSnapshots.market, row.market), sql`lower(${rankSnapshots.term}) = lower(${row.term})`))
      .orderBy(desc(rankSnapshots.observedAt)).limit(12);
    return { keyword: publicRow(row), snapshots };
  });
}
