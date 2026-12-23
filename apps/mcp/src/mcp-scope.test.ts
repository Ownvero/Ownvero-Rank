import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  createApiToken, createTenant, createTestDatabase, createUser, projects, resolveTenantContext,
  revokeApiToken, upsertMembership, upsertProjectMembership, type DatabaseHandle,
} from '@ownvero-rank/db';

// Runs the real MCP server as a child process over stdio against a disposable
// PostgreSQL database, the way an MCP host would, and checks that a
// project-scoped API token reaches only its own project.
const admin = process.env.OWNVERO_RANK_TEST_PG_ADMIN_URL;
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');

describe.skipIf(!admin)('MCP server enforces API-token project scope', () => {
  let url = '';
  let handle: DatabaseHandle;
  let tenantId = '';
  const projectA = 'proj_mcp_scope_a';
  const projectB = 'proj_mcp_scope_b';
  let scoped: { id: string; token: string };
  let unscoped: { token: string };
  let analystCtx: NonNullable<Awaited<ReturnType<typeof resolveTenantContext>>>;
  const clients: Client[] = [];

  async function connect(token: string): Promise<Client> {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', path.join(repoRoot, 'apps/mcp/src/index.ts')],
      cwd: path.join(repoRoot, 'apps/mcp'),
      env: { PATH: process.env.PATH ?? '', DATABASE_URL: url, OWNVERO_RANK_API_TOKEN: token },
      stderr: 'pipe',
    });
    const client = new Client({ name: 'ownvero-rank-mcp-scope-test', version: '1.0.0' });
    await client.connect(transport);
    clients.push(client);
    return client;
  }
  const listed = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const content = res.content as Array<{ type: string; text: string }>;
    return JSON.parse(content[0]!.text) as Array<{ id: string; projectId?: string }>;
  };

  beforeAll(async () => {
    const created = await createTestDatabase();
    handle = created;
    url = created.url!;
    const db = handle.db;
    tenantId = (await createTenant(db, { name: 'MCP scope' })).id;
    const owner = await createUser(db, { email: 'mcp-owner@ownvero-rank.test', name: 'Owner', password: 'ownvero-rank-mcp-owner-2026' });
    const analyst = await createUser(db, { email: 'mcp-analyst@ownvero-rank.test', name: 'Analyst', password: 'ownvero-rank-mcp-analyst-2026' });
    await upsertMembership(db, tenantId, owner.id, 'owner');
    await upsertMembership(db, tenantId, analyst.id, 'analyst', { projectScoped: true });
    await db.insert(projects).values([
      { id: projectA, tenantId, slug: 'a', name: 'Scope A', primaryDomain: 'a.example', dataOrigin: 'live_observed' },
      { id: projectB, tenantId, slug: 'b', name: 'Scope B', primaryDomain: 'b.example', dataOrigin: 'live_observed' },
    ]);
    await upsertProjectMembership(db, { tenantId, projectId: projectA, userId: analyst.id, role: 'analyst', grantedBy: owner.id });
    analystCtx = (await resolveTenantContext(db, analyst.id, tenantId))!;
    expect(analystCtx.allowedProjectIds).toEqual([projectA]);
    scoped = await createApiToken(db, analystCtx, { name: 'mcp scoped' });
    unscoped = await createApiToken(db, (await resolveTenantContext(db, owner.id, tenantId))!, { name: 'mcp owner' });
  }, 60_000);

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await handle?.close();
  });

  it('lists and reads only the granted project, and denies the other', async () => {
    const owner = await connect(unscoped.token);
    expect((await listed(owner, 'ownvero_rank_list_projects')).map((p) => p.id).sort()).toEqual([projectA, projectB]);

    const client = await connect(scoped.token);
    expect((await listed(client, 'ownvero_rank_list_projects')).map((p) => p.id)).toEqual([projectA]);
    expect(await listed(client, 'ownvero_rank_list_opportunities', { projectId: projectA })).toEqual([]);
    expect(await listed(client, 'ownvero_rank_get_crawl_summary', { projectId: projectA })).toEqual([]);
    await expect(client.callTool({ name: 'ownvero_rank_list_opportunities', arguments: { projectId: projectB } })).rejects.toThrow(/FORBIDDEN/);
    await expect(client.callTool({ name: 'ownvero_rank_get_crawl_summary', arguments: { projectId: projectB } })).rejects.toThrow(/FORBIDDEN/);
  }, 60_000);

  it('stops answering as soon as the token is revoked', async () => {
    const client = await connect(scoped.token);
    expect((await listed(client, 'ownvero_rank_list_projects')).map((p) => p.id)).toEqual([projectA]);
    expect(await revokeApiToken(handle.db, analystCtx, scoped.id, false)).toBe(true);
    await expect(client.callTool({ name: 'ownvero_rank_list_projects', arguments: {} })).rejects.toThrow(/UNAUTHENTICATED/);
  }, 60_000);
});
