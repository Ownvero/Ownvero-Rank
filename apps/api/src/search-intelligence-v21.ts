import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  and,
  auditLogs,
  decryptSecret,
  desc,
  encryptSecret,
  encryptedSecrets,
  eq,
  firstPartyDailyMetrics,
  opportunities,
  projects,
  rankSnapshots,
  sql,
  type SignalDb,
} from '@signal/db';
import {
  classifyBuyerJourneyStage,
  isOAuthTokenExpiring,
  refreshOAuthAccessToken,
  type OAuthProviderId,
} from '@signal/search-infra';
import { httpError, requirePermission } from './auth.js';
import { credentialScope } from './credential-scope.js';

export interface CannibalisationUrlEntry {
  url: string;
  canonicalUrl: string | null;
  clicks: number;
  impressions: number;
  clickSharePct: number;
  impressionSharePct: number;
  avgPosition: number;
  daysObserved: number;
}

export interface CannibalisationFinding {
  query: string;
  journeyStage: string;
  competingUrlCount: number;
  totalClicks: number;
  totalImpressions: number;
  dateRange: { firstDay: string; lastDay: string };
  severity: 'high' | 'medium' | 'low';
  urls: CannibalisationUrlEntry[];
}

const VALID_OAUTH_PROVIDERS = new Set<OAuthProviderId>([
  'google_gsc',
  'google_ga4',
  'google_gbp',
  'google_merchant',
  'bing_webmaster',
]);

export function registerSearchIntelligenceV21(
  app: FastifyInstance,
  deps: { db: SignalDb; masterKey: string; fetchImpl?: typeof fetch },
) {
  const { db, masterKey, fetchImpl } = deps;

  async function requireProject(tenantId: string, projectId: string) {
    const [p] = await db
      .select()
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.tenantId, tenantId)));
    if (!p) throw httpError(404, 'Project not found.');
    return p;
  }

  // 1. Keyword Cannibalisation Detection (excludes canonical aliases)
  app.get('/api/projects/:projectId/research/cannibalisation', async (req) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    const tenantId = req.tenantCtx.tenantId;
    await requireProject(tenantId, projectId);

    const { days = '90', minImpressions = '10' } = req.query as { days?: string; minImpressions?: string };
    const windowDays = Math.max(7, Math.min(365, Number.parseInt(days, 10) || 90));
    const minImp = Math.max(1, Math.min(100_000, Number.parseInt(minImpressions, 10) || 10));

    const result = await db.execute(sql`
      with
        anchor as (
          select max(day) as max_day
          from search_performance
          where tenant_id = ${tenantId} and project_id = ${projectId}
        ),
        scoped as (
          select
            lower(trim(query)) as norm_query,
            min(query) as sample_query,
            page,
            sum(clicks)::float8 as clicks,
            sum(impressions)::float8 as impressions,
            sum(position * impressions)::float8 / nullif(sum(impressions), 0) as weighted_pos,
            count(distinct day)::int as days_observed,
            min(day)::text as first_day,
            max(day)::text as last_day
          from search_performance
          where tenant_id = ${tenantId}
            and project_id = ${projectId}
            and day > (select max_day from anchor) - ${windowDays}::int
          group by lower(trim(query)), page
        ),
        latest_canon as (
          select distinct on (url) url, canonical_url
          from page_audits
          where tenant_id = ${tenantId} and project_id = ${projectId}
          order by url, fetched_at desc, id desc
        )
      select
        s.norm_query,
        s.sample_query,
        s.page,
        c.canonical_url,
        s.clicks,
        s.impressions,
        s.weighted_pos,
        s.days_observed,
        s.first_day,
        s.last_day
      from scoped s
      left join latest_canon c on c.url = s.page
      order by s.norm_query, s.impressions desc
    `);

    const byQuery = new Map<
      string,
      {
        query: string;
        firstDay: string;
        lastDay: string;
        rows: Array<{
          url: string;
          canonicalUrl: string | null;
          effectiveEntity: string;
          clicks: number;
          impressions: number;
          avgPosition: number;
          daysObserved: number;
        }>;
      }
    >();

    for (const raw of result.rows as Array<Record<string, unknown>>) {
      const key = String(raw.norm_query);
      const url = String(raw.page);
      const canonicalUrl = raw.canonical_url ? String(raw.canonical_url) : null;
      const effectiveEntity = (canonicalUrl || url).replace(/\/+$/, '').toLowerCase();
      const firstDay = String(raw.first_day);
      const lastDay = String(raw.last_day);

      let entry = byQuery.get(key);
      if (!entry) {
        entry = { query: String(raw.sample_query), firstDay, lastDay, rows: [] };
        byQuery.set(key, entry);
      }
      if (firstDay < entry.firstDay) entry.firstDay = firstDay;
      if (lastDay > entry.lastDay) entry.lastDay = lastDay;
      entry.rows.push({
        url,
        canonicalUrl,
        effectiveEntity,
        clicks: Number(raw.clicks ?? 0),
        impressions: Number(raw.impressions ?? 0),
        avgPosition: Math.round(Number(raw.weighted_pos ?? 0) * 10) / 10,
        daysObserved: Number(raw.days_observed ?? 0),
      });
    }

    const findings: CannibalisationFinding[] = [];
    for (const entry of byQuery.values()) {
      // Collapse canonical aliases to check whether genuinely distinct pages compete
      const distinctCanonicals = new Set(entry.rows.map((r) => r.effectiveEntity));
      if (distinctCanonicals.size < 2) continue;

      const totalClicks = entry.rows.reduce((s, r) => s + r.clicks, 0);
      const totalImpressions = entry.rows.reduce((s, r) => s + r.impressions, 0);
      if (totalImpressions < minImp) continue;

      const urls: CannibalisationUrlEntry[] = entry.rows
        .sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks)
        .map((r) => ({
          url: r.url,
          canonicalUrl: r.canonicalUrl,
          clicks: r.clicks,
          impressions: r.impressions,
          clickSharePct: totalClicks > 0 ? Math.round((r.clicks / totalClicks) * 1000) / 10 : 0,
          impressionSharePct: totalImpressions > 0 ? Math.round((r.impressions / totalImpressions) * 1000) / 10 : 0,
          avgPosition: r.avgPosition,
          daysObserved: r.daysObserved,
        }));

      const secondShare = urls[1]?.impressionSharePct ?? 0;
      const severity: 'high' | 'medium' | 'low' =
        secondShare >= 30 && totalImpressions >= 100 ? 'high' : secondShare >= 15 ? 'medium' : 'low';

      findings.push({
        query: entry.query,
        journeyStage: classifyBuyerJourneyStage(entry.query),
        competingUrlCount: distinctCanonicals.size,
        totalClicks,
        totalImpressions,
        dateRange: { firstDay: entry.firstDay, lastDay: entry.lastDay },
        severity,
        urls,
      });
    }

    findings.sort((a, b) => b.totalImpressions - a.totalImpressions || b.competingUrlCount - a.competingUrlCount);
    return {
      windowDays,
      totalFindings: findings.length,
      findings: findings.slice(0, 200),
    };
  });

  // Start an auditable cannibalisation review task
  app.post('/api/projects/:projectId/research/cannibalisation/review', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const tenantId = req.tenantCtx.tenantId;
    await requireProject(tenantId, projectId);

    const body = (req.body ?? {}) as { query?: string; competingUrls?: string[]; preferredUrl?: string };
    const query = (body.query ?? '').trim();
    const urls = Array.isArray(body.competingUrls) ? body.competingUrls.filter((u) => typeof u === 'string' && u.startsWith('http')) : [];
    if (!query || urls.length < 2) {
      throw httpError(400, 'query and at least two competingUrls are required.');
    }

    const oppId = `opp_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const primaryTarget = body.preferredUrl && urls.includes(body.preferredUrl) ? body.preferredUrl : urls[0]!;
    await db.insert(opportunities).values({
      id: oppId,
      tenantId,
      projectId,
      title: `Resolve keyword cannibalisation · ${query.slice(0, 90)}`,
      summary: `${urls.length} distinct URLs compete for "${query}". Consolidate intent, internal links, or canonicals onto one preferred landing page.`,
      category: 'cannibalisation',
      priorityScore: 76,
      estimatedMonthlyValueCents: 0,
      evidenceStrength: 0.85,
      confidence: 0.8,
      effortLevel: 'medium',
      riskLevel: 'low',
      targetUrl: primaryTarget,
      targetQuery: query,
      affectedPages: urls,
      proposedSolution: `Designate ${primaryTarget} as the canonical target for "${query}", differentiate or consolidate ${urls.filter((u) => u !== primaryTarget).join(', ')}, and align internal anchor text.`,
      successCriteria: 'Subsequent search performance window shows a single primary landing page capturing >= 85% of impressions for this query.',
      evidenceRefs: [
        {
          type: 'cannibalisation_baseline',
          ref: query.toLowerCase(),
          detail: JSON.stringify({ query, preferredUrl: primaryTarget, competingUrls: urls, capturedAt: new Date().toISOString() }),
        },
      ],
      status: 'open',
      dataOrigin: 'derived',
    });
    await db.insert(auditLogs).values({
      id: `aud_${crypto.randomUUID()}`,
      tenantId,
      actorId: req.tenantCtx.userId,
      action: 'research.cannibalisation_review_created',
      resourceType: 'opportunity',
      resourceId: oppId,
      metadata: { projectId, query, competingUrls: urls },
    });

    return reply.code(201).send({ id: oppId, targetUrl: primaryTarget, competingUrls: urls });
  });

  // 2. Multi-dimensional rank snapshots (device, language, location, SERP features, observedUrl)
  app.post('/api/projects/:projectId/research/rank-snapshots', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const tenantId = req.tenantCtx.tenantId;
    const project = await requireProject(tenantId, projectId);

    const body = (req.body ?? {}) as {
      snapshots?: Array<{
        term: string;
        engine?: string;
        market?: string;
        device?: 'desktop' | 'mobile';
        language?: string;
        location?: string | null;
        rank?: number | null;
        observedUrl?: string | null;
        serpFeatures?: string[];
        aiOverviewPresent?: boolean;
        observedAt?: string;
        dataOrigin?: 'live_observed' | 'imported' | 'provider_estimate';
      }>;
    };
    const items = body.snapshots;
    if (!Array.isArray(items) || items.length === 0 || items.length > 500) {
      throw httpError(400, 'Provide between 1 and 500 rank snapshots.');
    }

    const insertedIds: string[] = [];
    for (const item of items) {
      const term = (item.term ?? '').trim();
      if (!term) continue;
      const device = item.device === 'mobile' ? 'mobile' : 'desktop';
      const language = (item.language ?? project.language ?? 'en').trim().slice(0, 16);
      const market = (item.market ?? project.market ?? 'UK').trim().slice(0, 16);
      const engine = (item.engine ?? 'google_organic').trim().slice(0, 40);
      const location = item.location?.trim() || null;
      const rank = item.rank === null || item.rank === undefined ? null : Math.max(1, Math.min(1000, Math.round(item.rank)));
      const id = `rnk_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
      await db.insert(rankSnapshots).values({
        id,
        tenantId,
        projectId,
        term,
        engine,
        market,
        device,
        language,
        location,
        rank,
        rankedUrl: item.observedUrl ?? null,
        observedUrl: item.observedUrl ?? null,
        aiOverviewPresent: Boolean(item.aiOverviewPresent),
        serpFeatures: Array.isArray(item.serpFeatures) ? item.serpFeatures.slice(0, 20).map(String) : [],
        topResults: [],
        dataOrigin: item.dataOrigin ?? 'imported',
        observedAt: item.observedAt ? new Date(item.observedAt) : new Date(),
      });
      insertedIds.push(id);
    }

    return reply.code(201).send({ inserted: insertedIds.length, ids: insertedIds });
  });

  app.get('/api/projects/:projectId/research/rank-snapshots', async (req) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    const tenantId = req.tenantCtx.tenantId;
    await requireProject(tenantId, projectId);

    const q = req.query as {
      term?: string;
      device?: string;
      language?: string;
      market?: string;
      location?: string;
      engine?: string;
    };

    const conditions = [eq(rankSnapshots.tenantId, tenantId), eq(rankSnapshots.projectId, projectId)];
    if (q.term?.trim()) conditions.push(sql`lower(${rankSnapshots.term}) = ${q.term.trim().toLowerCase()}`);
    if (q.device === 'desktop' || q.device === 'mobile') conditions.push(eq(rankSnapshots.device, q.device));
    if (q.language?.trim()) conditions.push(eq(rankSnapshots.language, q.language.trim()));
    if (q.market?.trim()) conditions.push(eq(rankSnapshots.market, q.market.trim()));
    if (q.location?.trim()) conditions.push(eq(rankSnapshots.location, q.location.trim()));
    if (q.engine?.trim()) conditions.push(eq(rankSnapshots.engine, q.engine.trim()));

    const rows = await db
      .select()
      .from(rankSnapshots)
      .where(and(...conditions))
      .orderBy(desc(rankSnapshots.observedAt))
      .limit(1000);

    // Group into distinct comparable series keyed by term|engine|market|device|language|location
    const seriesMap = new Map<
      string,
      {
        seriesKey: string;
        term: string;
        engine: string;
        market: string;
        device: string;
        language: string;
        location: string | null;
        points: Array<{
          id: string;
          rank: number | null;
          observedUrl: string | null;
          serpFeatures: string[];
          aiOverviewPresent: boolean;
          dataOrigin: string;
          observedAt: string;
        }>;
      }
    >();

    for (const r of rows) {
      const seriesKey = [r.term.toLowerCase(), r.engine, r.market, r.device, r.language, r.location ?? ''].join('|');
      let s = seriesMap.get(seriesKey);
      if (!s) {
        s = {
          seriesKey,
          term: r.term,
          engine: r.engine,
          market: r.market,
          device: r.device,
          language: r.language,
          location: r.location ?? null,
          points: [],
        };
        seriesMap.set(seriesKey, s);
      }
      s.points.push({
        id: r.id,
        rank: r.rank,
        observedUrl: r.observedUrl ?? r.rankedUrl ?? null,
        serpFeatures: r.serpFeatures ?? [],
        aiOverviewPresent: r.aiOverviewPresent,
        dataOrigin: r.dataOrigin,
        observedAt: r.observedAt.toISOString(),
      });
    }

    return { series: Array.from(seriesMap.values()), totalRows: rows.length };
  });

  // 3. Durable first-party daily series (GA4 landing pages & GBP daily performance)
  app.post('/api/projects/:projectId/integrations/first-party/daily', async (req, reply) => {
    requirePermission(req, 'research:run');
    const { projectId } = req.params as { projectId: string };
    const tenantId = req.tenantCtx.tenantId;
    await requireProject(tenantId, projectId);

    const body = (req.body ?? {}) as {
      provider?: 'ga4' | 'gbp' | 'gsc' | 'bing';
      dataOrigin?: 'live_observed' | 'imported';
      rows?: Array<{
        day: string;
        dimensionLabel: string;
        metrics: Record<string, number | null>;
      }>;
    };
    const provider = body.provider;
    if (!provider || !['ga4', 'gbp', 'gsc', 'bing'].includes(provider)) {
      throw httpError(400, 'provider must be one of ga4, gbp, gsc, bing.');
    }
    if (!Array.isArray(body.rows) || body.rows.length === 0 || body.rows.length > 2000) {
      throw httpError(400, 'Provide between 1 and 2000 daily rows.');
    }

    const origin = body.dataOrigin === 'live_observed' ? 'live_observed' : 'imported';
    let upserted = 0;
    for (const r of body.rows) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(r.day ?? '') || !r.dimensionLabel?.trim() || typeof r.metrics !== 'object' || r.metrics === null) {
        throw httpError(400, 'Each row requires YYYY-MM-DD day, dimensionLabel, and metrics object.');
      }
      const cleanMetrics: Record<string, number | null> = {};
      for (const [k, v] of Object.entries(r.metrics)) {
        if (v === null) cleanMetrics[k] = null;
        else if (typeof v === 'number' && Number.isFinite(v)) cleanMetrics[k] = v;
        else throw httpError(400, `Metric "${k}" must be a finite number or null.`);
      }
      const dimKey = crypto.createHash('sha256').update(r.dimensionLabel.trim()).digest('hex').slice(0, 32);
      await db
        .insert(firstPartyDailyMetrics)
        .values({
          tenantId,
          projectId,
          provider,
          day: r.day,
          dimensionKey: dimKey,
          dimensionLabel: r.dimensionLabel.trim().slice(0, 1024),
          metrics: cleanMetrics,
          dataOrigin: origin,
        })
        .onConflictDoUpdate({
          target: [
            firstPartyDailyMetrics.tenantId,
            firstPartyDailyMetrics.projectId,
            firstPartyDailyMetrics.provider,
            firstPartyDailyMetrics.day,
            firstPartyDailyMetrics.dimensionKey,
          ],
          set: {
            dimensionLabel: r.dimensionLabel.trim().slice(0, 1024),
            metrics: cleanMetrics,
            dataOrigin: origin,
            recordedAt: new Date(),
          },
        });
      upserted += 1;
    }

    return reply.code(201).send({ provider, upserted, dataOrigin: origin });
  });

  app.get('/api/projects/:projectId/integrations/first-party/daily', async (req) => {
    requirePermission(req, 'workspace:read');
    const { projectId } = req.params as { projectId: string };
    const tenantId = req.tenantCtx.tenantId;
    await requireProject(tenantId, projectId);

    const { provider, from, to } = req.query as { provider?: string; from?: string; to?: string };
    const conditions = [
      eq(firstPartyDailyMetrics.tenantId, tenantId),
      eq(firstPartyDailyMetrics.projectId, projectId),
    ];
    if (provider && ['ga4', 'gbp', 'gsc', 'bing'].includes(provider)) {
      conditions.push(eq(firstPartyDailyMetrics.provider, provider));
    }
    if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) {
      conditions.push(sql`${firstPartyDailyMetrics.day} >= ${from}::date`);
    }
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
      conditions.push(sql`${firstPartyDailyMetrics.day} <= ${to}::date`);
    }

    const rows = await db
      .select()
      .from(firstPartyDailyMetrics)
      .where(and(...conditions))
      .orderBy(desc(firstPartyDailyMetrics.day))
      .limit(2000);

    return { rows, total: rows.length };
  });

  // 4. OAuth Token Lifecycle & Automatic Renewal
  app.post('/api/projects/:projectId/integrations/:provider/refresh-oauth', async (req) => {
    requirePermission(req, 'integrations:manage');
    const { projectId, provider } = req.params as { projectId: string; provider: string };
    const tenantId = req.tenantCtx.tenantId;
    await requireProject(tenantId, projectId);

    if (!VALID_OAUTH_PROVIDERS.has(provider as OAuthProviderId)) {
      throw httpError(400, `Unsupported OAuth provider: ${provider}`);
    }
    const body = (req.body ?? {}) as { force?: boolean; tokenEndpoint?: string };

    const secretRows = await db
      .select()
      .from(encryptedSecrets)
      .where(
        and(
          eq(encryptedSecrets.tenantId, tenantId),
          credentialScope(projectId),
          eq(encryptedSecrets.provider, provider),
        ),
      )
      .orderBy(desc(encryptedSecrets.projectId));

    const byName = new Map<string, typeof secretRows[number]>();
    for (const r of secretRows) {
      byName.set(r.keyName, r); // project-scoped overrides workspace default
    }

    const accessRow = byName.get('access_token');
    const refreshRow = byName.get('refresh_token');
    const clientIdRow = byName.get('client_id');
    const clientSecretRow = byName.get('client_secret');

    if (!refreshRow || !clientIdRow || !clientSecretRow) {
      throw httpError(400, `Missing OAuth credentials (refresh_token, client_id, client_secret) for ${provider}.`);
    }

    if (!body.force && accessRow?.expiresAt && !isOAuthTokenExpiring(accessRow.expiresAt)) {
      return {
        provider,
        refreshed: false,
        expiresAt: accessRow.expiresAt.toISOString(),
        reason: 'Token is still valid outside the 5-minute renewal window.',
      };
    }

    const refreshed = await refreshOAuthAccessToken({
      scopeKey: `${tenantId}:${projectId}:${provider}`,
      provider: provider as OAuthProviderId,
      refreshToken: decryptSecret(refreshRow, masterKey),
      clientId: decryptSecret(clientIdRow, masterKey),
      clientSecret: decryptSecret(clientSecretRow, masterKey),
      tokenEndpoint: body.tokenEndpoint,
      fetchImpl,
    });

    const encAccess = encryptSecret(refreshed.accessToken, masterKey);
    const scopeProjectId = refreshRow.projectId ?? projectId;

    await db
      .insert(encryptedSecrets)
      .values({
        id: `sec_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
        tenantId,
        projectId: scopeProjectId,
        provider,
        keyName: 'access_token',
        ciphertext: encAccess.ciphertext,
        iv: encAccess.iv,
        authTag: encAccess.authTag,
        expiresAt: refreshed.expiresAt,
        metadata: { tokenType: refreshed.tokenType, scope: refreshed.scope ?? null, lastRefreshedAt: new Date().toISOString() },
      })
      .onConflictDoUpdate({
        target: [encryptedSecrets.tenantId, encryptedSecrets.provider, encryptedSecrets.keyName, encryptedSecrets.projectId],
        set: {
          ciphertext: encAccess.ciphertext,
          iv: encAccess.iv,
          authTag: encAccess.authTag,
          expiresAt: refreshed.expiresAt,
          metadata: { tokenType: refreshed.tokenType, scope: refreshed.scope ?? null, lastRefreshedAt: new Date().toISOString() },
          updatedAt: new Date(),
        },
      });

    if (refreshed.refreshToken) {
      const encRefresh = encryptSecret(refreshed.refreshToken, masterKey);
      await db
        .update(encryptedSecrets)
        .set({
          ciphertext: encRefresh.ciphertext,
          iv: encRefresh.iv,
          authTag: encRefresh.authTag,
          updatedAt: new Date(),
        })
        .where(eq(encryptedSecrets.id, refreshRow.id));
    }

    await db.insert(auditLogs).values({
      id: `aud_${crypto.randomUUID()}`,
      tenantId,
      actorId: req.tenantCtx.userId,
      action: 'integration.oauth_refreshed',
      resourceType: 'encrypted_secret',
      resourceId: `${provider}:${scopeProjectId}`,
      metadata: { provider, rotatedRefreshToken: Boolean(refreshed.refreshToken), expiresAt: refreshed.expiresAt.toISOString() },
    });

    return {
      provider,
      refreshed: true,
      rotatedRefreshToken: Boolean(refreshed.refreshToken),
      expiresAt: refreshed.expiresAt.toISOString(),
    };
  });
}
