import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, DEMO_TENANT_ID, seedDemoWorkspace, upsertMembership, type DatabaseHandle } from '@ownvero-rank/db';
import { buildApiServer } from './app.js';
import { resolveProviderKeys } from './job-runtime.js';

describe('Credential boundaries', () => {
  let handle: DatabaseHandle;
  let app: FastifyInstance;
  let cookie: string;
  const key = crypto.randomBytes(32).toString('hex');
  const a = 'proj_demo_drainage';
  const b = 'proj_demo_crm';
  const requests: Array<{ url: string; authorization: string | null }> = [];
  const request = (method: 'POST' | 'GET' | 'DELETE', url: string, payload?: Record<string, unknown>) =>
    app.inject({ method, url, payload, headers: { cookie, 'x-ownvero-rank-tenant': DEMO_TENANT_ID, 'x-requested-with': 'ownvero-rank' } });
  const save = (provider: string, value: string, projectId?: string, destination?: string) =>
    request('POST', '/api/secrets', { provider, value, keyName: 'api_key', projectId, destination });
  beforeAll(async () => {
    handle = await createTestDatabase();
    const { db } = handle;
    await seedDemoWorkspace(db);
    app = await buildApiServer({
      db, masterKey: key,
      onBootstrap: id => upsertMembership(db, DEMO_TENANT_ID, id, 'owner'),
      fetchImpl: async (input, options) => {
        requests.push({ url: String(input), authorization: new Headers(options?.headers).get('authorization') });
        return new Response('{}');
      },
    });
    const session = await app.inject({ method: 'POST', url: '/api/auth/bootstrap', payload: {
      name: 'Owner', email: 'owner@scope.test', password: crypto.randomBytes(18).toString('hex'), workspaceName: 'Agency',
    } });
    cookie = String(session.headers['set-cookie']).split(';')[0]!;
  });
  afterAll(async () => { await app.close(); await handle.close(); });

  it('keeps project keys out of sibling and unscoped jobs', async () => {
    expect((await save('openai', 'a-key', a)).statusCode).toBe(201);
    const resolve = (projectId?: string) => resolveProviderKeys(handle.db, key, DEMO_TENANT_ID, projectId);
    expect((await resolve(a)).openai).toBe('a-key');
    expect((await resolve(b)).openai).toBeUndefined();
    expect((await resolve()).openai).toBeUndefined();
  });

  it('rotates and revokes each override independently while preserving the workspace default', async () => {
    for (const [project, value] of [[undefined, 'default'], [a, 'local'], [b, 'second'], [b, 'rotated']] as const) {
      expect((await save('anthropic', value, project)).statusCode).toBe(201);
    }
    const resolve = async (projectId?: string) => (await resolveProviderKeys(handle.db, key, DEMO_TENANT_ID, projectId)).anthropic;
    expect(await resolve()).toBe('default');
    expect(await resolve(a)).toBe('local');
    expect(await resolve(b)).toBe('rotated');
    expect((await request('DELETE', '/api/secrets/anthropic/api_key?projectId=' + b)).statusCode).toBe(200);
    expect(await resolve(b)).toBe('default');
    expect(await resolve(a)).toBe('local');
    await request('DELETE', '/api/secrets/anthropic/api_key');
    expect(await resolve(a)).toBe('local');
    expect(await resolve(b)).toBeUndefined();
    const status = async (project: string) =>
      (await request('GET', '/api/integrations/status?projectId=' + project)).json().integrations.find((r: {provider: string}) => r.provider === 'anthropic');
    expect(await status(a)).toMatchObject({ configured: true, projectId: a });
    expect(await status(b)).toMatchObject({ configured: false });
  });

  it('sends a WordPress test only to the approved HTTPS installation', async () => {
    const target = 'https://cms.example/shop';
    expect((await save('wordpress', 'user:fixture', a, target)).statusCode).toBe(201);
    const test = (endpointUrl: string, projectId = a) =>
      request('POST', '/api/integrations/wordpress/test', { projectId, endpointUrl });
    for (const candidate of ['https://cms.example/blog', 'https://other.example/shop', 'http://cms.example/shop']) {
      expect((await test(candidate)).statusCode).toBe(409);
    }
    expect((await test(target, b)).json().ok).toBe(false);
    expect(requests).toHaveLength(0);
    expect((await test(target + '/')).json().ok).toBe(true);
    expect(requests).toEqual([{ url: target + '/wp-json/wp/v2/users/me', authorization: 'Basic dXNlcjpmaXh0dXJl' }]);
    for (const bad of ['http://cms.example/', 'https://cms.example/?token=secret', 'https://user@cms.example/', 'https://127.0.0.1/']) {
      expect((await save('wordpress', 'user:fixture', a, bad)).statusCode).toBe(400);
    }
    expect((await save('wordpress', 'user:fixture', a)).statusCode).toBe(400);
    expect((await save('wordpress', 'user:fixture', undefined, target)).statusCode).toBe(400);
  });
});
