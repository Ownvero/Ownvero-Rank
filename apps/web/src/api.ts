export type ProjectRecord = {
  id: string;
  tenantId: string;
  slug: string;
  name: string;
  primaryDomain: string;
  additionalDomains: string[];
  brandAliases: string[];
  competitors: Array<{ name: string; domain: string }>;
  market: string;
  language: string;
  currency: string;
  monthlyBudgetCents: number;
  monthlySpendCents: number;
  monthlyReservedCents?: number;
  benchmarkOptIn: boolean;
  dataOrigin: 'live_observed' | 'simulated' | 'demo_seed' | 'imported';
  createdAt: string;
};

export type CrawlRunRecord = {
  id: string;
  seedUrl: string;
  status: string;
  maxPages: number;
  pagesDiscovered: number;
  pagesCrawled: number;
  pagesUnchanged: number;
  totalDefects: number;
  orphanUrls: string[];
  robotsSummary: {
    fetched?: boolean;
    found?: boolean;
    aiCrawlerAccess?: Record<string, string>;
    blockedByPolicy?: number;
    skippedFetches?: number;
    disallowAll?: boolean;
    blockedAiCrawlers?: string[];
    allowedAiCrawlers?: string[];
    sitemaps?: string[];
  } | null;
  groupedIssues: Array<{
    code: string;
    category: string;
    severity: string;
    message: string;
    recommendation: string;
    affectedCount: number;
    affectedUrls: string[];
  }>;
  avgReadinessScore: number;
  dataOrigin: string;
  startedAt: string;
  finishedAt: string | null;
};

export type PromptRecord = {
  id: string;
  text: string;
  source: string;
  dataOrigin: string;
  createdAt: string;
};

export type PublishConnectorRecord = {
  id: string;
  kind: 'wordpress' | 'github_pr' | 'webhook';
  name: string;
  config: Record<string, unknown>;
  enabled: boolean;
  lastVerifiedAt: string | null;
  createdAt: string;
};

export type AutomationTaskRecord = {
  id: string;
  agentId: string;
  title: string;
  prompt: string;
  status: string;
  allowedTools: string[];
  steps: Array<{ step: number; tool: string; summary: string }>;
  summary: string | null;
  evidence: Array<{ source?: string; type?: string; detail: string }>;
  approvalId: string | null;
  costCents: number;
  requestedBy: string;
  createdAt: string;
  finishedAt: string | null;
};

export interface OverviewResponse {
  project: ProjectRecord;
  kpis: {
    keywordCount: number;
    auditCount: number;
    mentionRatePct: number;
    citationRatePct: number;
    mentionCI: { rate: number; low: number; high: number; successes: number; trials: number; sufficientSample: boolean };
    citationCI: { rate: number; low: number; high: number; successes: number; trials: number; sufficientSample: boolean };
    avgReadinessScore: number;
    openOpportunities: number;
    pendingApprovals: number;
    activeExperiments: number;
    attributedRevenueCents: number;
    monthlySpendCents: number;
    monthlyBudgetCents: number;
    backlinksCount?: number;
    trackedPromptsCount?: number;
  };
  visibilitySummary: {
    totalObservations: number;
    avgSentimentScore: number;
    shareOfVoiceByDomain: Array<{ domain: string; citations: number; sharePct: number; isBrand: boolean }>;
    byEngine: Array<{ engine: string; observations: number; mentionRate: number; citationRate: number; avgCostCents: number }>;
  };
  keywordClusters: Array<{
    cluster: string;
    keywordCount: number;
    totalMonthlyVolume: number | null;
    avgDifficulty: number | null;
    avgRank: number | null;
    aiOverviewRate: number;
    terms: string[];
  }>;
  keywords: Array<{
    id: string;
    term: string;
    cluster: string;
    intent: string;
    market: string;
    monthlyVolume: number | null;
    difficulty: number | null;
    currentRank: number | null;
    previousRank: number | null;
    cpcPence: number | null;
    targetUrl: string | null;
    aiOverviewPresent: boolean;
    dataOrigin: string;
  }>;
  observations: Array<{
    id: string;
    query: string;
    engine: string;
    collectionMethod: string;
    providerVersion: string;
    market: string;
    dataOrigin: string;
    rawResponseText: string;
    mentioned: boolean;
    recommended: boolean;
    cited: boolean;
    sentiment: string;
    sentimentScore: number;
    positionRank: number | null;
    citations: Array<{
      url: string;
      normalizedDomain: string;
      position: number;
      belongsToBrand: boolean;
      belongsToCompetitor: string | null;
      domainCategory: string;
    }>;
    costCents: number;
    observedAt: string;
  }>;
  audits: Array<{
    id: string;
    url: string;
    statusCode: number;
    responseTimeMs: number;
    title: string | null;
    metaDescription: string | null;
    canonicalUrl: string | null;
    wordCount: number;
    readinessScore: number;
    structuredDataTypes: string[];
    defects: Array<{
      code: string;
      category: string;
      severity: string;
      message: string;
      evidence: string;
      recommendation: string;
    }>;
    dataOrigin: string;
    fetchedAt: string;
  }>;
  crawls?: CrawlRunRecord[];
  prompts?: PromptRecord[];
  opportunities: Array<{
    id: string;
    title: string;
    summary: string;
    category: string;
    priorityScore: number;
    estimatedMonthlyValueCents: number;
    evidenceStrength: number;
    confidence: number;
    estimatedCostCents: number;
    effortLevel: string;
    riskLevel: string;
    targetUrl: string | null;
    targetQuery: string | null;
    linkedDiagnosisStage: string | null;
    affectedPages?: string[];
    assignedTo?: string | null;
    proposedSolution?: string | null;
    successCriteria?: string | null;
    evidenceRefs?: Array<Record<string, unknown>>;
    status: string;
    dataOrigin: string;
  }>;
  experiments: Array<{
    id: string;
    name: string;
    hypothesis: string;
    strategyKey: string;
    targetEngine: string;
    targetUrl: string;
    status: string;
    controlQueries: string[];
    treatmentQueries: string[];
    holdoutQueries: string[];
    baselineMetric: number;
    simulatedMetric: number;
    observedLiveMetric: number | null;
    confidenceInterval: { low: number; high: number } | null;
    dataOrigin: string;
  }>;
  approvals: Array<{
    id: string;
    entityType: string;
    entityId: string;
    title: string;
    summary: string;
    status: string;
    requestedBy: string;
    decidedBy: string | null;
    decisionNotes: string | null;
    contentVersion?: number | null;
    connectorId?: string | null;
    externalVerification?: { externalUrl?: string; verified?: boolean; connectorKind?: string; confirmation?: string; externalId?: string } | null;
    beforeSnapshot: Record<string, unknown> | null;
    afterSnapshot: Record<string, unknown> | null;
    createdAt: string;
  }>;
  connectors?: PublishConnectorRecord[];
  automationTasks?: AutomationTaskRecord[];
  revenueEvents: Array<{
    id: string;
    sourceChannel: string;
    crmAdapter: string;
    externalRef: string | null;
    landingUrl: string;
    eventType: string;
    valueCents: number;
    dataOrigin: string;
    occurredAt: string;
  }>;
  strategies: Array<{
    id: string;
    strategyKey: string;
    version: number;
    name: string;
    description: string;
    applicableEngines: string[];
    applicableIntents: string[];
    successes: number;
    failures: number;
    avgLift: number;
    avgCostCents: number;
    confidence: number;
    limitations: string;
    status: string;
  }>;
  jobs: Array<{
    id: string;
    type: string;
    status: string;
    attempts: number;
    result?: { progress?: { pagesCrawled: number; maxPages: number } } | null;
    errorMessage?: string | null;
    payload?: { seedUrl?: string };
    estimatedCostCents: number;
    actualCostCents: number;
    createdAt: string;
  }>;
  knowledgeGraph: {
    nodes: Array<{ id: string; type: string; label: string }>;
    edges: Array<{ from: string; to: string; relation: string; weight: number; provenance?: string }>;
    stats: { nodeCount: number; edgeCount: number; byType: Record<string, number> };
  };
  workforce: Array<{
    id: string;
    name: string;
    role: string;
    description?: string;
    allowedTools?: string[];
    skills?: string[];
    defaultScheduleCron: string;
    requiresApprovalForWrites: boolean;
    maxCostCentsPerRun: number;
    status?: string;
  }>;
  canReviewBilling?: boolean;
  engines: Array<{
    reservationCents?: number | null;
    importOnlyReason?: string;
    engine: string;
    displayName: string;
    pricingKey: string;
    collectionMethod: string;
    requiredSecretKey: string;
  }>;
}

export class ApiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

/** Active workspace selector. The server validates it against the user's memberships. */
let activeTenantId: string | null = null;
export function setActiveTenant(tenantId: string | null) {
  activeTenantId = tenantId;
}

/** Notified when the session is missing or expires, so the UI can return to sign-in. */
let onUnauthenticated: (() => void) | null = null;
export function setUnauthenticatedHandler(handler: (() => void) | null) {
  onUnauthenticated = handler;
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      // Required by the API for cookie-authenticated writes (CSRF defence).
      'x-requested-with': 'ownvero-rank',
      ...(activeTenantId ? { 'x-ownvero-rank-tenant': activeTenantId } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let data: { error?: string; remediation?: string } = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: `Unexpected response (${res.status})` };
  }
  if (res.status === 401 && !path.startsWith('/api/auth/')) onUnauthenticated?.();
  if (!res.ok) {
    const msg = data.remediation ? `${data.error ?? 'Unavailable'} — ${data.remediation}` : (data.error ?? `Request failed (${res.status})`);
    throw new ApiError(msg, res.status);
  }
  return data as T;
}

/** Downloads a protected file with the session cookie and active tenant header (never a bare link). */
export async function downloadProtected(path: string, fallbackName: string): Promise<void> {
  const headers: Record<string, string> = { 'x-requested-with': 'ownvero-rank' };
  if (activeTenantId) headers['x-ownvero-rank-tenant'] = activeTenantId;
  const res = await fetch(path, { credentials: 'same-origin', headers });
  if (!res.ok) {
    let message = `Download failed (HTTP ${res.status})`;
    try {
      message = ((await res.json()) as { error?: string }).error ?? message;
    } catch {
      // non-JSON error body
    }
    throw new ApiError(message, res.status);
  }
  const blob = await res.blob();
  const match = (res.headers.get('content-disposition') ?? '').match(/filename="([^"]+)"/);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = match?.[1] ?? fallbackName;
  a.click();
  URL.revokeObjectURL(url);
}

export interface MembershipRecord {
  tenantId: string;
  tenantName: string;
  role: 'owner' | 'admin' | 'editor' | 'analyst' | 'viewer';
}

export interface SessionRecord {
  user: { id: string; email: string; name: string };
  memberships: MembershipRecord[];
}

export const authApi = {
  status: () => apiFetch<{ needsBootstrap: boolean; bootstrapTokenRequired: boolean; setupBlocked?: boolean }>('/api/auth/status'),
  me: () => apiFetch<SessionRecord>('/api/auth/me'),
  login: (email: string, password: string) =>
    apiFetch<SessionRecord>('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  bootstrap: (payload: { email: string; name: string; password: string; workspaceName: string; bootstrapToken?: string }) =>
    apiFetch<SessionRecord>('/api/auth/bootstrap', { method: 'POST', body: JSON.stringify(payload) }),
  logout: () => apiFetch<{ signedOut: boolean }>('/api/auth/logout', { method: 'POST' }),
  createWorkspace: (name: string) => apiFetch<{ tenant: { id: string; name: string; slug: string } }>('/api/auth/workspaces', { method: 'POST', body: JSON.stringify({ name }) }),
  listTokens: () =>
    apiFetch<{ tokens: Array<{ id: string; name: string; prefix: string; role: string; createdAt: string; lastUsedAt: string | null; revokedAt: string | null }> }>('/api/auth/tokens'),
  createToken: (payload: { name: string; role?: string; expiresInDays?: number }) =>
    apiFetch<{ id: string; token: string; prefix: string; role: string; notice: string }>('/api/auth/tokens', { method: 'POST', body: JSON.stringify(payload) }),
  revokeToken: (tokenId: string) => apiFetch<{ revoked: boolean }>(`/api/auth/tokens/${tokenId}`, { method: 'DELETE' }),
  listMembers: () =>
    apiFetch<{ members: Array<{ userId: string; email: string; name: string; role: string; createdAt: string }> }>('/api/members'),
  addMember: (payload: { email: string; name: string; role: string; temporaryPassword?: string }) =>
    apiFetch<{ member: { userId: string; email: string; role: string } }>('/api/members', { method: 'POST', body: JSON.stringify(payload) }),
  updateMemberRole: (userId: string, role: string) =>
    apiFetch<{ member: { userId: string; role: string } }>(`/api/members/${userId}`, { method: 'PATCH', body: JSON.stringify({ role }) }),
  removeMember: (userId: string) => apiFetch<{ removed: boolean }>(`/api/members/${userId}`, { method: 'DELETE' }),
};

export interface DiscoveryEvidence { url: string; source: string; snippet: string }
export interface DiscoveryFinding<T = string> { value: T; confidence: 'high' | 'medium' | 'low'; evidence: DiscoveryEvidence[] }
export interface SiteDiscovery {
  finalUrl: string;
  reachable: boolean;
  identity: { name: DiscoveryFinding | null; description: DiscoveryFinding | null };
  businessTypes: DiscoveryFinding[];
  offerings: DiscoveryFinding[];
  pricing: { pageUrl: string | null; offers: DiscoveryFinding<{ name: string | null; price: string; currency: string | null }>[] };
  audiences: DiscoveryFinding[];
  buyerQuestions: DiscoveryFinding[];
  language: { declared: string | null; alternates: string[] };
  structure: { pageCount: number | null; sections: Array<{ path: string; count: number }>; samplePages: string[] };
  robots: { fetched: boolean; blockedAiCrawlers: string[]; disallowAll: boolean };
  competitorCandidates: DiscoveryFinding[];
  seedKeywords: Array<{ term: string; source: string }>;
  seedPrompts: Array<{ text: string; source: string }>;
  gaps: string[];
}
export interface OnboardingPayload {
  url: string; name: string; market: string; language: string; objective: string;
  mode: 'essentials' | 'professional' | 'autonomous'; monthlyBudgetCents: number; approvePaidMonitoring?: boolean;
  description: string; offerings: string[]; audiences: string[];
  competitors: Array<{ name: string; domain: string }>; keywords: string[]; prompts: string[]; pages: string[];
}
export interface OnboardingResult {
  project: ProjectRecord;
  portfolio: { keywords: number; prompts: number };
  schedules: number;
  monitoring: { status: 'scheduled' | 'not_in_plan' | 'needs_provider_key' | 'needs_approval'; engines: string[]; prompts: number };
  initialAudit: { pages: number; completed: number; queued: number };
}

export type IntegrationStatusItem = {
  provider: string;
  name: string;
  category: 'ai_visibility' | 'search_intelligence' | 'first_party' | 'publishing';
  keyName: string;
  howTo: string;
  configured: boolean;
  projectId?: string | null;
  storedKeyName?: string | null;
  needsRotation?: boolean;
  updatedAt: string | null;
};

export type SavedViewRecord = {
  id: string;
  projectId: string | null;
  section: string;
  name: string;
  filters: Record<string, unknown>;
  createdAt: string;
};

export type ScheduleRecord = {
  id: string;
  projectId: string;
  type: string;
  intervalMinutes: number;
  estimatedCostCents: number;
  enabled: boolean;
  payload: Record<string, unknown>;
  nextRunAt: string;
  lastEnqueuedAt: string | null;
};

export const ownveroRankApi = {
  discoverSite: (url: string, language: string) =>
    apiFetch<{ discovery: SiteDiscovery }>('/api/onboarding/discover', { method: 'POST', body: JSON.stringify({ url, language }) }),
  completeOnboarding: (payload: OnboardingPayload) =>
    apiFetch<OnboardingResult>('/api/onboarding/complete', { method: 'POST', body: JSON.stringify(payload) }),
  getTenant: () =>
    apiFetch<{
      tenant: {
        id: string;
        name: string;
        slug: string;
        licenseTier: string;
        licenseKeyMasked: string;
        whiteLabelBrand?: { brandName?: string; accentHex?: string; reportFooter?: string };
        license?: { tier: string; maxProjects: number; maxMembers: number; whiteLabelReports: boolean; perpetual: boolean; valid: boolean; verificationMode?: string; costSeparationNotice?: string; reason?: string };
      };
    }>('/api/tenant'),
  updateBranding: (payload: { brandName: string; accentHex?: string; reportFooter: string }) =>
    apiFetch('/api/tenant/branding', { method: 'PATCH', body: JSON.stringify(payload) }),
  getIntegrationsStatus: (projectId?: string) => apiFetch<{ integrations: IntegrationStatusItem[] }>(
    '/api/integrations/status' + (projectId ? '?projectId=' + encodeURIComponent(projectId) : '')),
  testIntegration: (provider: string, endpointUrl?: string, projectId?: string) =>
    apiFetch<{ provider: string; ok: boolean; status: string; httpStatus?: number; latencyMs: number; message: string }>(
      `/api/integrations/${provider}/test`,
      { method: 'POST', body: JSON.stringify({ endpointUrl, projectId }) },
    ),
  revokeSecret: (provider: string, keyName: string, projectId?: string) =>
    apiFetch<{ revoked: boolean }>(`/api/secrets/${provider}/${keyName}` +
      (projectId ? '?projectId=' + encodeURIComponent(projectId) : ''), { method: 'DELETE' }),
  listProjects: () => apiFetch<{ projects: ProjectRecord[] }>('/api/projects'),
  createProject: (payload: { name: string; primaryDomain: string; market: string; monthlyBudgetCents: number; benchmarkOptIn: boolean }) =>
    apiFetch<{ project: ProjectRecord }>('/api/projects', { method: 'POST', body: JSON.stringify(payload) }),
  getOverview: (projectId: string) => apiFetch<OverviewResponse>(`/api/projects/${encodeURIComponent(projectId)}/overview?view=workspace`),

  // Research & Search Intelligence
  addKeyword: (projectId: string, payload: { term: string; cluster: string; monthlyVolume?: number; currentRank: number | null }) =>
    apiFetch(`/api/projects/${projectId}/keywords`, { method: 'POST', body: JSON.stringify(payload) }),
  exploreKeywords: (projectId: string, seed: string, limit = 25) =>
    apiFetch<{ keywords: Array<{ term: string; intent: string; monthlyVolume: number | null; difficulty: number | null; cpcPence: number | null }>; inserted: number; costCents: number }>(
      `/api/projects/${projectId}/research/keywords`,
      { method: 'POST', body: JSON.stringify({ seed, limit }) },
    ),
  analyzeSerp: (projectId: string, term: string, engine: 'google' | 'bing' = 'google') =>
    apiFetch<{
      snapshotId: string;
      serp: {
        term: string;
        market: string;
        brandRank: number | null;
        brandUrl: string | null;
        aiOverviewPresent: boolean;
        aiOverviewText: string | null;
        peopleAlsoAsk: string[];
        serpFeatures: string[];
        organicResults: Array<{ rank: number; domain: string; url: string; title: string; snippet: string }>;
      };
    }>(`/api/projects/${projectId}/research/serp`, { method: 'POST', body: JSON.stringify({ term, engine }) }),
  exploreDomain: (projectId: string, domain: string) =>
    apiFetch<{
      domainExplorer: {
        domain: string;
        organicKeywordsCount: number | null;
        estimatedTrafficEtv: number | null;
        topPages: Array<{ url: string; organicKeywords: number | null; etv: number | null }>;
        competitors: Array<{ domain: string; intersections: number; avgPosition: number | null }>;
      };
    }>(`/api/projects/${projectId}/research/domain`, { method: 'POST', body: JSON.stringify({ domain }) }),
  fetchBacklinks: (projectId: string, domain: string, limit = 30) =>
    apiFetch<{ backlinks: Array<{ sourceDomain: string; sourceUrl: string; targetUrl: string; anchorText: string | null; domainRank: number | null; isDofollow: boolean }>; costCents: number }>(
      `/api/projects/${projectId}/research/backlinks`,
      { method: 'POST', body: JSON.stringify({ domain, limit }) },
    ),
  getResearchSummary: (projectId: string) =>
    apiFetch<{
      rankSnapshots: Array<{ id: string; term: string; engine: string; market: string; rank: number | null; rankedUrl: string | null; aiOverviewPresent: boolean; serpFeatures: string[]; observedAt: string }>;
      backlinks: Array<{ id: string; sourceDomain: string; sourceUrl: string; targetUrl: string; anchorText: string | null; domainRank: number | null; isDofollow: boolean; dataOrigin: string }>;
      contentGaps: Array<{ term: string; monthlyVolume: number | null; difficulty: number | null; brandRank: number | null; competitorBestRank: number; leadingCompetitor: string }>;
    }>(`/api/projects/${projectId}/research/summary`),
  importCsv: (projectId: string, kind: 'keywords' | 'backlinks', csv: string) =>
    apiFetch<{ kind: string; parsed: number; imported: number }>(`/api/projects/${projectId}/import/csv`, { method: 'POST', body: JSON.stringify({ kind, csv }) }),
  syncFirstParty: (projectId: string, payload: { provider: 'gsc' | 'ga4' | 'bing_webmaster' | 'gbp'; siteUrl?: string; propertyId?: string; locationId?: string }) =>
    apiFetch<{ provider: string; rows?: unknown[]; metrics?: Record<string, unknown> }>(`/api/projects/${projectId}/integrations/first-party/sync`, { method: 'POST', body: JSON.stringify(payload) }),

  // Website Intelligence
  runAudit: (projectId: string, payload: { url: string; html?: string }) =>
    apiFetch<{ audit: OverviewResponse['audits'][number]; agentCommerce: { score: number; checks: Array<{ code: string; label: string; passed: boolean; evidence: string; recommendation: string }> } | null }>(
      `/api/projects/${projectId}/audits`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  getCrawls: (projectId: string) =>
    apiFetch<{ crawls: CrawlRunRecord[]; diffFromPrevious: { resolvedIssueCodes: string[]; newIssueCodes: string[]; readinessDelta: number } | null }>(`/api/projects/${projectId}/crawls`),
  runSiteCrawl: (projectId: string, payload: { seedUrl?: string; maxPages?: number }) =>
    apiFetch<{ crawl: CrawlRunRecord; pages: number; opportunitiesGenerated?: number }>(`/api/projects/${projectId}/crawls`, { method: 'POST', body: JSON.stringify(payload) }),
  runLighthouse: (projectId: string, url: string, strategy: 'mobile' | 'desktop' = 'mobile') =>
    apiFetch<{ lighthouse: { url: string; strategy: string; performanceScore: number | null; accessibilityScore: number | null; bestPracticesScore: number | null; seoScore: number | null; lcpMs: number | null; cls: number | null; inpMs: number | null } }>(
      `/api/projects/${projectId}/audits/lighthouse`,
      { method: 'POST', body: JSON.stringify({ url, strategy }) },
    ),
  ingestCrawlerLogs: (projectId: string, rawLogs: string) =>
    apiFetch<{
      summary: {
        totalLines: number;
        parsedLines: number;
        byBot: Record<string, { vendor: string; botClass: string; hits: number; errors: number }>;
        byClass: Record<string, number>;
        aiReferrals: Record<string, number>;
        blockedOrErrorPaths: Array<{ path: string; statusCode: number; botName: string; count: number }>;
      };
    }>(`/api/projects/${projectId}/crawler-logs/ingest`, { method: 'POST', body: JSON.stringify({ rawLogs }) }),
  listCrawlerLogs: (projectId: string) =>
    apiFetch<{ events: Array<{ id: string; botName: string | null; vendor: string; botClass: string; aiReferrer: string | null; path: string; statusCode: number; hits: number; dataOrigin: string; ingestedAt: string }> }>(
      `/api/projects/${projectId}/crawler-logs`,
    ),

  // AI Visibility & Prompt Portfolio
  runVisibilityProbe: (projectId: string, payload: { query: string; engine: string; replayText?: string; replayFormat?: 'json' | 'text' }) =>
    apiFetch(`/api/projects/${projectId}/visibility/probe`, { method: 'POST', body: JSON.stringify(payload) }),
  addPrompt: (projectId: string, text: string) =>
    apiFetch<{ prompt: PromptRecord | null }>(`/api/projects/${projectId}/prompts`, { method: 'POST', body: JSON.stringify({ text }) }),
  deletePrompt: (projectId: string, promptId: string) =>
    apiFetch<{ deleted: boolean }>(`/api/projects/${projectId}/prompts/${promptId}`, { method: 'DELETE' }),

  // Opportunities
  generateOpportunities: (projectId: string) =>
    apiFetch<{ generated: OverviewResponse['opportunities'] }>(`/api/projects/${projectId}/opportunities/generate`, { method: 'POST', body: JSON.stringify({}) }),
  updateOpportunity: (
    projectId: string,
    opportunityId: string,
    payload: { status?: string; priorityScore?: number; assignedTo?: string; outcomeNote?: string },
  ) =>
    apiFetch<{ opportunity: OverviewResponse['opportunities'][number] }>(
      `/api/projects/${projectId}/opportunities/${opportunityId}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),

  // Content & Publishing Connectors
  listContent: (projectId: string) =>
    apiFetch<{
      documents: Array<{
        id: string;
        title: string;
        targetUrl: string;
        targetQuery: string;
        version: number;
        status: string;
        bodyMarkdown: string;
        previousBodyMarkdown: string | null;
        factualGateReport: { passed: boolean; score: number; issues: Array<{ code: string; message: string }> } | null;
        briefJson: { requiredSections?: string[]; requiredSchemaTypes?: string[]; evidenceRules?: string[] } | null;
        diff: Array<{ type: 'unchanged' | 'added' | 'removed'; text: string }>;
      }>;
    }>(`/api/projects/${projectId}/content`),
  generateContentBrief: (projectId: string, payload: { targetQuery?: string; targetUrl?: string; opportunityId?: string }) =>
    apiFetch<{
      draft: {
        title: string;
        targetUrl: string;
        targetQuery: string;
        bodyMarkdown: string;
        sourceEvidenceText: string;
        factualGate: { passed: boolean; score: number; issues: Array<{ code: string; message: string }> };
      };
    }>(`/api/projects/${projectId}/content/generate-brief`, { method: 'POST', body: JSON.stringify(payload) }),
  createContent: (projectId: string, payload: { title: string; targetUrl: string; targetQuery: string; bodyMarkdown: string; sourceEvidenceText: string }) =>
    apiFetch(`/api/projects/${projectId}/content`, { method: 'POST', body: JSON.stringify(payload) }),
  updateContent: (
    projectId: string,
    documentId: string,
    payload: { title?: string; bodyMarkdown: string; sourceEvidenceText: string; submitForApproval?: boolean; connectorId?: string; expectedVersion: number; expectedStatus: string; autosave?: boolean },
  ) => apiFetch(`/api/projects/${projectId}/content/${documentId}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  createConnector: (projectId: string, payload: { kind: 'wordpress' | 'github_pr' | 'webhook'; name: string; config: Record<string, unknown> }) =>
    apiFetch<{ connector: PublishConnectorRecord }>(`/api/projects/${projectId}/connectors`, { method: 'POST', body: JSON.stringify(payload) }),
  decideApproval: (approvalId: string, decision: 'approved' | 'rejected' | 'rolled_back', notes: string) =>
    apiFetch(`/api/approvals/${approvalId}/decide`, { method: 'POST', body: JSON.stringify({ decision, notes }) }),
  publishApprovalExternal: (approvalId: string, payload: { connectorId?: string; sourceEvidenceText?: string }) =>
    apiFetch<{ receipt: { externalUrl: string; verified: boolean; confirmation: string } }>(`/api/approvals/${approvalId}/publish`, { method: 'POST', body: JSON.stringify(payload) }),
  reconcileApproval: (approvalId: string, expectedVersion: number, evidence: string) =>
    apiFetch(`/api/approvals/${approvalId}/reconcile`, {
      method: 'POST', body: JSON.stringify({ expectedVersion, evidence, originalStateVerified: true }),
    }),
  rollbackApprovalExternal: (approvalId: string) =>
    apiFetch<{ rollback: { rolledBack: boolean; details: string } }>(`/api/approvals/${approvalId}/rollback-external`, { method: 'POST', body: JSON.stringify({}) }),

  // Automation, Schedules, Loop & Adaptive Benchmark
  runSpecialistTask: (projectId: string, payload: { agentId: string; prompt: string; title?: string; opportunityId?: string }) =>
    apiFetch<{
      task: AutomationTaskRecord;
      execution?: {
        status: string;
        summary: string;
        artifacts: { opportunityIds: string[]; documentId: string | null; approvalId: string | null; reportId: string | null };
      };
    }>(`/api/projects/${projectId}/automation/tasks`, { method: 'POST', body: JSON.stringify(payload) }),
  cancelAutomationTask: (taskId: string) =>
    apiFetch<{ task: AutomationTaskRecord }>(`/api/automation/tasks/${taskId}/cancel`, { method: 'POST', body: JSON.stringify({}) }),
  retryAutomationTask: (taskId: string) =>
    apiFetch<{ retriedFromTaskId: string; task: AutomationTaskRecord }>(`/api/automation/tasks/${taskId}/retry`, { method: 'POST', body: JSON.stringify({}) }),
  listConnectors: (projectId: string) =>
    apiFetch<{ connectors: Array<{ id: string; kind: string; name: string; enabled: boolean }> }>(`/api/projects/${projectId}/connectors`),
  deleteConnector: (projectId: string, connectorId: string) =>
    apiFetch<{ deleted: boolean }>(`/api/projects/${projectId}/connectors/${connectorId}`, { method: 'DELETE' }),
  listSchedules: (projectId: string) => apiFetch<{ schedules: ScheduleRecord[] }>(`/api/projects/${projectId}/schedules`),
  previewSchedule: (projectId: string, input: { jobType: string; everyMinutes: number; payload: Record<string, unknown> }) =>
    apiFetch<{ estimatedCostCents: number }>(`/api/projects/${projectId}/schedules`, {
      method: 'POST', body: JSON.stringify({ type: input.jobType, intervalMinutes: input.everyMinutes, payload: input.payload, preview: true }),
    }),
  createSchedule: (projectId: string, payload: { jobType: string; everyMinutes: number; payload?: Record<string, unknown> }) =>
    apiFetch<{ schedule: ScheduleRecord }>(`/api/projects/${projectId}/schedules`, {
      method: 'POST', body: JSON.stringify({ type: payload.jobType, intervalMinutes: payload.everyMinutes, payload: payload.payload }),
    }),
  toggleSchedule: (scheduleId: string, enabled: boolean) =>
    apiFetch(`/api/schedules/${scheduleId}`, { method: 'PATCH', body: JSON.stringify({ enabled }) }),
  deleteSchedule: (scheduleId: string) => apiFetch(`/api/schedules/${scheduleId}`, { method: 'DELETE' }),
  runOptimisationLoop: (
    projectId: string,
    payload: { query: string; engine: string; intent: string; baselineText: string; candidateText: string; sourceEvidenceText: string },
  ) =>
    apiFetch<{
      trace: {
        loopId: string;
        readyForApproval: boolean;
        diagnosis: { primaryStage: string; confidence: number; observableEvidence: string[]; caveat: string };
        selectedStrategy: { selected: { name: string; version: number }; ucbScore: number; rationale: string };
        simulation: { baselineBrandScore: number; candidateBrandScore: number; predictedRelativeLift: number; passedSimulationGate: boolean; dataOrigin: string; caveat: string };
        factualGate: { passed: boolean; score: number; issues: Array<{ code: string; message: string; excerpt: string }> };
        stages: Array<{ stage: string; status: string; summary: string; dataOrigin: string }>;
      };
      approvalId: string | null;
    }>(`/api/projects/${projectId}/intelligence/run-loop`, { method: 'POST', body: JSON.stringify(payload) }),
  getAdaptiveBenchmark: () =>
    apiFetch<{
      isSyntheticBenchmark?: boolean;
      provenanceNotice?: string;
      benchmark: {
        rounds: number;
        adaptiveCumulativeLift: number;
        fixedRuleCumulativeLift: number;
        adaptiveAvgCostCents: number;
        fixedRuleAvgCostCents: number;
        adaptiveLiftPerPound: number;
        fixedRuleLiftPerPound: number;
        adaptiveOutperformedFixed: boolean;
        finalStrategyWeights: Array<{ strategyKey: string; trials: number; avgLift: number; confidence: number }>;
      };
    }>('/api/intelligence/adaptive-benchmark'),
  learnStrategy: (strategyId: string, payload: { experimentId: string }) =>
    apiFetch(`/api/strategies/${strategyId}/learn`, { method: 'POST', body: JSON.stringify(payload) }),
  rollbackStrategy: (strategyId: string) =>
    apiFetch<{ strategy: { id: string; version: number }; restoredFromVersion: number }>(`/api/strategies/${strategyId}/rollback`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  getBenchmarkNetwork: () =>
    apiFetch<{
      minKThreshold: number;
      optedInTenantCount: number;
      priors: Array<{ strategyKey: string; contributingTenants: number; medianLift: number; avgSuccessRate: number; avgCostCents: number }>;
      privacyGuarantee: string;
    }>('/api/benchmarks/network'),

  // Reports & Revenue
  listReports: (projectId: string) =>
    apiFetch<{ reports: Array<{ id: string; reportType: string; format: string; title: string; targetUrl: string | null; createdAt: string }> }>(`/api/projects/${projectId}/reports`),
  generateReport: (projectId: string, payload: { source?: 'live_observed' | 'imported' | 'demo_seed'; format: 'html' | 'csv' | 'pdf' | 'xlsx'; dataset: 'executive' | 'keywords' | 'audits' | 'visibility' | 'opportunities' | 'revenue' }) =>
    apiFetch<{ report: { id: string; title: string; format: string; reportType: string; createdAt: string }; payloadText?: string; downloadUrl: string }>(
      `/api/projects/${projectId}/reports/generate`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  downloadReport: async (reportId: string, fallbackName = 'ownvero-rank-report') => {
    const headers: Record<string, string> = {};
    if (activeTenantId) headers['x-ownvero-rank-tenant'] = activeTenantId;
    const res = await fetch(`/api/reports/${reportId}/download`, { credentials: 'include', headers });
    if (!res.ok) throw new Error(`Report download failed (HTTP ${res.status})`);
    const blob = await res.blob();
    const disp = res.headers.get('content-disposition') ?? '';
    const match = disp.match(/filename="([^"]+)"/);
    const filename = match?.[1] ?? fallbackName;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  },
  runProspectAudit: (payload: { url: string; prospectName?: string; html?: string }) =>
    apiFetch<{ reportId: string; audit: { readinessScore: number; defects: Array<{ code: string; severity: string; message: string; recommendation: string }> }; html: string }>(
      '/api/reports/prospect-audit',
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  ingestOwnveroCrmEvent: (
    projectId: string,
    payload: { externalRef: string; eventType: 'referral' | 'enquiry' | 'qualified_lead' | 'conversion'; referrer: string; landingUrl: string; valuePence: number },
  ) => apiFetch(`/api/projects/${projectId}/integrations/ownvero-crm/events`, { method: 'POST', body: JSON.stringify(payload) }),

  // Saved Views, Secrets, Licensing, Backups & Audit Trail
  listSavedViews: () => apiFetch<{ savedViews: SavedViewRecord[] }>('/api/saved-views'),
  createSavedView: (payload: { projectId?: string; section: string; name: string; filters: Record<string, unknown> }) =>
    apiFetch<{ savedView: SavedViewRecord }>('/api/saved-views', { method: 'POST', body: JSON.stringify(payload) }),
  deleteSavedView: (viewId: string) => apiFetch<{ deleted: boolean }>(`/api/saved-views/${viewId}`, { method: 'DELETE' }),
  listSecrets: () => apiFetch<{ secrets: Array<{ id: string; provider: string; keyName: string; updatedAt: string }> }>('/api/secrets'),
  storeSecret: (payload: { provider: string; keyName: string; value: string; projectId?: string; destination?: string }) =>
    apiFetch('/api/secrets', { method: 'POST', body: JSON.stringify(payload) }),
  activateLicense: (licenseKey: string) =>
    apiFetch<{ license: { tier: string; maxProjects: number; maxMembers: number; valid: boolean; verificationMode?: string; costSeparationNotice?: string; reason?: string } }>(
      '/api/admin/license',
      { method: 'POST', body: JSON.stringify({ licenseKey }) },
    ),
  exportBackup: () => apiFetch<Record<string, unknown>>('/api/admin/backup?format=encrypted'),
  listAuditLogs: () =>
    apiFetch<{ auditLogs: Array<{ id: string; actorId: string; action: string; resourceType: string; resourceId: string; createdAt: string }> }>('/api/audit-logs'),
};

export function formatMoneyGbp(cents: number): string {
  return `£${Math.round(cents / 100).toLocaleString('en-GB')}`;
}

export function formatCostPence(cents: number): string {
  return `£${(cents / 100).toFixed(2)}`;
}
