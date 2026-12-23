import { and, desc, eq, opportunities, sql, type OwnveroRankDb } from '@ownvero-rank/db';

export type ExecutiveEvidenceOrigin = 'live_observed' | 'imported' | 'demo_seed';

export interface ExecutiveSummaryResult {
  currency: string;
  evidenceOrigin: ExecutiveEvidenceOrigin;
  revenueEvents: number;
  kpis: {
    citationSampleSize: number;
    citationRatePct: number;
    auditedPages: number;
    avgReadinessScore: number;
    openOpportunities: number;
    attributedRevenueCents: number;
    monthlySpendCents: number;
  };
  topOpportunities: Array<typeof opportunities.$inferSelect>;
}

/**
 * Computes executive report KPIs directly in PostgreSQL without loading unbounded
 * project histories (audits, visibility answers, revenue events, opportunities) into Node memory.
 * Preserves exact numerical parity with `executiveSummary()` in `@ownvero-rank/content-execution`.
 */
export async function computeExecutiveSummarySql(
  db: OwnveroRankDb,
  tenantId: string,
  project: { id: string; dataOrigin: string; currency: string; monthlySpendCents: number },
  selected?: ExecutiveEvidenceOrigin,
  topOpportunityLimit = 10,
): Promise<ExecutiveSummaryResult> {
  const origin: ExecutiveEvidenceOrigin = selected ?? (project.dataOrigin === 'demo_seed' ? 'demo_seed' : 'live_observed');

  const [aggResult, topOpps] = await Promise.all([
    db.execute(sql`
      with
        ans as (
          select
            count(*)::int as sample_size,
            count(*) filter (where cited)::int as cited_count
          from visibility_observations
          where tenant_id = ${tenantId}
            and project_id = ${project.id}
            and data_origin = ${origin}
            and engine not in ('google_organic', 'bing_organic')
        ),
        latest_audits as (
          select distinct on (url) readiness_score
          from page_audits
          where tenant_id = ${tenantId}
            and project_id = ${project.id}
            and data_origin = ${origin}
          order by url, fetched_at desc, id desc
        ),
        aud as (
          select
            count(*)::int as audited_pages,
            coalesce(sum(readiness_score), 0)::float8 as readiness_sum
          from latest_audits
        ),
        rev as (
          select
            count(*)::int as revenue_events,
            coalesce(sum(value_cents) filter (where event_type = 'conversion'), 0)::float8 as attributed_revenue_cents
          from revenue_events
          where tenant_id = ${tenantId}
            and project_id = ${project.id}
            and data_origin = ${origin}
        ),
        opp as (
          select count(*)::int as open_opportunities
          from opportunities
          where tenant_id = ${tenantId}
            and project_id = ${project.id}
            and status = 'open'
        )
      select
        ans.sample_size,
        ans.cited_count,
        aud.audited_pages,
        aud.readiness_sum,
        rev.revenue_events,
        rev.attributed_revenue_cents,
        opp.open_opportunities
      from ans, aud, rev, opp
    `),
    db
      .select()
      .from(opportunities)
      .where(and(eq(opportunities.tenantId, tenantId), eq(opportunities.projectId, project.id), eq(opportunities.status, 'open')))
      .orderBy(desc(opportunities.priorityScore))
      .limit(topOpportunityLimit),
  ]);

  const row = aggResult.rows[0] as {
    sample_size: number;
    cited_count: number;
    audited_pages: number;
    readiness_sum: number;
    revenue_events: number;
    attributed_revenue_cents: number;
    open_opportunities: number;
  };

  const sampleSize = Number(row?.sample_size ?? 0);
  const citedCount = Number(row?.cited_count ?? 0);
  const auditedPages = Number(row?.audited_pages ?? 0);
  const readinessSum = Number(row?.readiness_sum ?? 0);

  return {
    currency: project.currency,
    evidenceOrigin: origin,
    revenueEvents: Number(row?.revenue_events ?? 0),
    kpis: {
      citationSampleSize: sampleSize,
      citationRatePct: sampleSize ? Math.round((1000 * citedCount) / sampleSize) / 10 : 0,
      auditedPages,
      avgReadinessScore: auditedPages ? Math.round(readinessSum / auditedPages) : 0,
      openOpportunities: Number(row?.open_opportunities ?? 0),
      attributedRevenueCents: Number(row?.attributed_revenue_cents ?? 0),
      monthlySpendCents: project.monthlySpendCents,
    },
    topOpportunities: topOpps,
  };
}
