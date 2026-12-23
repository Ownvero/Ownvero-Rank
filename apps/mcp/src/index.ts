import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { and, crawlRuns, createDatabase, desc, eq, opportunities, projects, resolveApiToken } from '@ownvero-rank/db';
import { hasPermission } from '@ownvero-rank/contracts';
import { analyzeServerLogs, auditHtmlDocument } from '@ownvero-rank/search-infra';
import { detectBrandInText, extractCitations } from '@ownvero-rank/ai-visibility';
import { evaluateFactualFidelity, runAdaptiveVsFixedBenchmark, simulateContentIntervention } from '@ownvero-rank/intelligence';

/**
 * Ownvero Rank Model Context Protocol (MCP) Server.
 * Exposes Ownvero Rank's deterministic auditing, brand/citation analysis, retrieval simulation,
 * factual fidelity gate, adaptive benchmark, and project evidence store to compatible AI agents.
 */
async function main() {
  const dbHandle = await createDatabase({
    databaseUrl: process.env.DATABASE_URL,
    pglitePath: process.env.OWNVERO_RANK_PGLITE_PATH ?? '.ownvero-rank-data/pglite',
  });
  // The MCP server acts with exactly one tenant-bound API token (create one in Settings → API tokens).
  // Verified at boot AND re-checked live on every tool call so revocations and role changes apply immediately.
  const token = process.env.OWNVERO_RANK_API_TOKEN;
  if (!token) throw new Error('OWNVERO_RANK_API_TOKEN is required (a tenant-bound Ownvero Rank API token)');
  const bootCtx = await resolveApiToken(dbHandle.db, token);
  if (!bootCtx) throw new Error('OWNVERO_RANK_API_TOKEN is invalid, expired or revoked');

  const server = new Server(
    { name: 'ownvero-rank', version: '1.0.0' },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: 'ownvero_rank_list_projects',
        description: 'List Ownvero Rank projects in the workspace bound to this server\'s API token, with domain, budget, and provenance status.',
        inputSchema: { type: 'object', properties: {} },
      },
      {
        name: 'ownvero_rank_list_opportunities',
        description: 'List prioritised search & AI visibility opportunities for a tenant-scoped project.',
        inputSchema: {
          type: 'object',
          required: ['projectId'],
          properties: { projectId: { type: 'string' } },
        },
      },
      {
        name: 'ownvero_rank_get_crawl_summary',
        description: 'Fetch recent multi-page crawl summaries, grouped issues, and robots AI crawler policies for a tenant-scoped project.',
        inputSchema: {
          type: 'object',
          required: ['projectId'],
          properties: { projectId: { type: 'string' } },
        },
      },
      {
        name: 'ownvero_rank_audit_html',
        description: 'Run Ownvero Rank deterministic technical SEO & content-readiness audit on an HTML document.',
        inputSchema: {
          type: 'object',
          required: ['url', 'html'],
          properties: {
            url: { type: 'string' },
            html: { type: 'string' },
            statusCode: { type: 'number', default: 200 },
          },
        },
      },
      {
        name: 'ownvero_rank_analyze_ai_response',
        description: 'Run high-precision brand mention detection and citation extraction on an AI engine answer.',
        inputSchema: {
          type: 'object',
          required: ['text', 'brandName', 'brandDomain'],
          properties: {
            text: { type: 'string' },
            brandName: { type: 'string' },
            brandDomain: { type: 'string' },
            aliases: { type: 'array', items: { type: 'string' } },
          },
        },
      },
      {
        name: 'ownvero_rank_simulate_and_validate',
        description: 'Run local retrieval simulation (BM25 + extractability) and Factual Fidelity Gate before proposing content changes.',
        inputSchema: {
          type: 'object',
          required: ['query', 'brandName', 'brandDomain', 'baselineText', 'candidateText', 'sourceEvidenceText'],
          properties: {
            query: { type: 'string' },
            brandName: { type: 'string' },
            brandDomain: { type: 'string' },
            baselineText: { type: 'string' },
            candidateText: { type: 'string' },
            sourceEvidenceText: { type: 'string' },
          },
        },
      },
      {
        name: 'ownvero_rank_analyze_crawler_logs',
        description: 'Parse web server access logs to classify AI search crawlers, training bots, and AI referral visits.',
        inputSchema: {
          type: 'object',
          required: ['rawLogs'],
          properties: { rawLogs: { type: 'string' } },
        },
      },
      {
        name: 'ownvero_rank_run_adaptive_benchmark',
        description: 'Run the deterministic adaptive contextual-bandit vs fixed-rule strategy benchmark.',
        inputSchema: {
          type: 'object',
          properties: { rounds: { type: 'number', default: 48 } },
        },
      },
    ],
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const ctx = await resolveApiToken(dbHandle.db, token);
    if (!ctx) throw new Error('UNAUTHENTICATED: OWNVERO_RANK_API_TOKEN has been revoked, expired, or membership removed');

    const { name, arguments: args = {} } = request.params;
    const a = args as Record<string, unknown>;

    const allowedProjects = ctx.allowedProjectIds;
    const assertMcpProject = (pid: string) => {
      if (allowedProjects !== null && allowedProjects !== undefined && !allowedProjects.includes(pid)) {
        throw new Error('FORBIDDEN: API token is not authorised for this project');
      }
    };

    if (name === 'ownvero_rank_list_projects') {
      if (!hasPermission(ctx.role, 'workspace:read')) throw new Error('FORBIDDEN');
      const rows = await dbHandle.db.select().from(projects).where(eq(projects.tenantId, ctx.tenantId));
      const filtered = allowedProjects === null || allowedProjects === undefined
        ? rows
        : rows.filter((p) => allowedProjects.includes(p.id));
      return { content: [{ type: 'text', text: JSON.stringify(filtered, null, 2) }] };
    }

    if (name === 'ownvero_rank_list_opportunities') {
      if (!hasPermission(ctx.role, 'workspace:read')) throw new Error('FORBIDDEN');
      const pid = String(a.projectId);
      assertMcpProject(pid);
      const rows = await dbHandle.db
        .select()
        .from(opportunities)
        .where(and(eq(opportunities.tenantId, ctx.tenantId), eq(opportunities.projectId, pid)))
        .orderBy(desc(opportunities.priorityScore));
      return { content: [{ type: 'text', text: JSON.stringify(rows, null, 2) }] };
    }

    if (name === 'ownvero_rank_get_crawl_summary') {
      if (!hasPermission(ctx.role, 'workspace:read')) throw new Error('FORBIDDEN');
      const pid = String(a.projectId);
      assertMcpProject(pid);
      const rows = await dbHandle.db
        .select()
        .from(crawlRuns)
        .where(and(eq(crawlRuns.tenantId, ctx.tenantId), eq(crawlRuns.projectId, pid)))
        .orderBy(desc(crawlRuns.startedAt))
        .limit(5);
      return { content: [{ type: 'text', text: JSON.stringify(rows, null, 2) }] };
    }

    if (name === 'ownvero_rank_audit_html') {
      if (!hasPermission(ctx.role, 'research:run')) throw new Error('FORBIDDEN');
      const result = auditHtmlDocument({
        url: String(a.url),
        html: String(a.html),
        statusCode: Number(a.statusCode ?? 200),
        responseTimeMs: 100,
      });
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    }

    if (name === 'ownvero_rank_analyze_ai_response') {
      if (!hasPermission(ctx.role, 'workspace:read')) throw new Error('FORBIDDEN');
      const text = String(a.text);
      const brandName = String(a.brandName);
      const brandDomain = String(a.brandDomain);
      const aliases = Array.isArray(a.aliases) ? a.aliases.map(String) : [];
      const brand = detectBrandInText(text, { brandName, aliases, primaryDomain: brandDomain });
      const citations = extractCitations(text, { brandDomains: [brandDomain] });
      return { content: [{ type: 'text', text: JSON.stringify({ brand, citations }, null, 2) }] };
    }

    if (name === 'ownvero_rank_simulate_and_validate') {
      if (!hasPermission(ctx.role, 'research:run')) throw new Error('FORBIDDEN');
      const simulation = simulateContentIntervention({
        query: String(a.query),
        baselineBrandDoc: {
          id: 'base',
          domain: String(a.brandDomain),
          isBrand: true,
          title: String(a.query),
          bodyText: String(a.baselineText),
        },
        candidateBrandDoc: {
          id: 'cand',
          domain: String(a.brandDomain),
          isBrand: true,
          title: String(a.query),
          bodyText: String(a.candidateText),
        },
        competitorDocs: [],
      });
      const factualGate = evaluateFactualFidelity({
        candidateText: String(a.candidateText),
        sourceEvidenceText: String(a.sourceEvidenceText),
        brandName: String(a.brandName),
      });
      return { content: [{ type: 'text', text: JSON.stringify({ simulation, factualGate }, null, 2) }] };
    }

    if (name === 'ownvero_rank_analyze_crawler_logs') {
      if (!hasPermission(ctx.role, 'research:run')) throw new Error('FORBIDDEN');
      const summary = analyzeServerLogs(String(a.rawLogs));
      return { content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }] };
    }

    if (name === 'ownvero_rank_run_adaptive_benchmark') {
      if (!hasPermission(ctx.role, 'research:run')) throw new Error('FORBIDDEN');
      const report = runAdaptiveVsFixedBenchmark(Math.min(200, Math.max(12, Number(a.rounds ?? 48))));
      return { content: [{ type: 'text', text: JSON.stringify(report, null, 2) }] };
    }

    throw new Error(`Unknown Ownvero Rank MCP tool: ${name}`);
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('[Ownvero Rank MCP] Fatal error:', err);
  process.exit(1);
});
