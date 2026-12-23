import { sql, type OwnveroRankDb } from '@ownvero-rank/db';
import type { EvidenceSource, PeriodMetrics, Portfolio, WindowKey } from '@ownvero-rank/contracts';

// Aggregate once per tenant. No per-project HTTP requests or transfer of raw
// responses to the portfolio. Adjacent windows share exactly one boundary.
export async function readPortfolio(db: OwnveroRankDb, tenant: string, range: WindowKey, source?: EvidenceSource, now = new Date(), projectId?: string): Promise<Portfolio> {
  const days = range === 'all' ? null : parseInt(range, 10);
  const end = now.toISOString();
  const start = days ? new Date(+now - days * 86_400_000).toISOString() : '-infinity';
  const floor = days ? new Date(+now - days * 172_800_000).toISOString() : '-infinity';
  const result = await db.execute(sql`
    WITH scope AS (
      SELECT id, coalesce(${source ?? null}::text,
        CASE data_origin WHEN 'demo_seed' THEN 'demo_seed' ELSE 'live_observed' END) AS origin
      FROM projects WHERE tenant_id = ${tenant} ${projectId === undefined ? sql`` : sql`AND id = ${projectId}`}
    ), answers AS (
      SELECT project_id, observed_at >= ${start} AS active, count(*)::int AS observations,
        count(*) FILTER (WHERE mentioned)::int AS mentions, count(*) FILTER (WHERE cited)::int AS citations,
        count(*) FILTER (WHERE recommended)::int AS recommendations, max(observed_at) AS newest
      FROM visibility_observations v JOIN scope p ON p.id=v.project_id AND p.origin=v.data_origin
      WHERE v.tenant_id=${tenant} AND observed_at >= ${floor} AND observed_at <= ${end}
        AND engine NOT IN ('google_organic','bing_organic')
      GROUP BY 1,2
    ), latest AS (
      SELECT DISTINCT ON (project_id, url, active) project_id, url,
        fetched_at >= ${start} AS active, readiness_score, fetched_at
      FROM page_audits a JOIN scope p ON p.id=a.project_id AND p.origin=a.data_origin
      WHERE a.tenant_id=${tenant} AND fetched_at >= ${floor} AND fetched_at <= ${end}
      ORDER BY project_id, url, active, fetched_at DESC, a.id DESC
    ), audits AS (
      SELECT project_id, active, count(*)::int AS pages, round(avg(readiness_score))::int AS readiness, max(fetched_at) AS newest
      FROM latest GROUP BY 1,2
    ), outcomes AS (
      SELECT project_id, occurred_at >= ${start} AS active, count(*)::int AS events,
        count(*) FILTER (WHERE event_type='conversion')::int AS conversions,
        sum(value_cents) FILTER (WHERE event_type='conversion') AS amount, max(occurred_at) AS newest
      FROM revenue_events r JOIN scope p ON p.id=r.project_id AND p.origin=r.data_origin
      WHERE r.tenant_id=${tenant} AND occurred_at >= ${floor} AND occurred_at <= ${end}
      GROUP BY 1,2
    ), work AS (
      SELECT project_id, count(*)::int AS priorities FROM opportunities
      WHERE tenant_id=${tenant} AND status IN ('open','in_progress') GROUP BY project_id
    ), decisions AS (
      SELECT project_id, count(*)::int AS approvals FROM approvals
      WHERE tenant_id=${tenant} AND status='pending_approval' GROUP BY project_id
    )
    SELECT p.id, p.origin, period.active, observations, mentions, citations, recommendations,
      pages, readiness, events, conversions, amount, priorities, approvals,
      greatest(v.newest, a.newest, r.newest) AS newest
    FROM scope p CROSS JOIN (VALUES (true),(false)) AS period(active)
    LEFT JOIN answers v ON v.project_id=p.id AND v.active=period.active
    LEFT JOIN audits a ON a.project_id=p.id AND a.active=period.active
    LEFT JOIN outcomes r ON r.project_id=p.id AND r.active=period.active
    LEFT JOIN work w ON w.project_id=p.id LEFT JOIN decisions d ON d.project_id=p.id
    ORDER BY p.id, period.active DESC
  `);
  const rows = result.rows;
  function metrics(row: Record<string, unknown>): PeriodMetrics {
    return {
      observations: Number(row.observations), mentions: Number(row.mentions), citations: Number(row.citations),
      recommendations: Number(row.recommendations), pages: Number(row.pages),
      readiness: row.readiness == null ? null : Number(row.readiness),
      events: Number(row.events), conversions: Number(row.conversions), conversionValue: Number(row.amount),
      lastEvidence: row.newest ? new Date(String(row.newest)).toISOString() : null,
    };
  }
  return {
    asOf: end, range,
    projects: rows.flatMap((row, index) => !row.active ? [] : [{
      projectId: String(row.id), source: row.origin as EvidenceSource,
      current: metrics(row), previous: days ? metrics(rows[index + 1]!) : null,
      priorities: Number(row.priorities), approvals: Number(row.approvals),
    }]),
  };
}
