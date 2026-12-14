import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  approvals, contentDocuments, createTestDatabase, DEMO_TENANT_ID, eq, seedDemoWorkspace,
  upsertMembership, type DatabaseHandle,
} from '@signal/db';
import { buildApiServer } from './app.js';

describe('Version-bound external publication', () => {
  let handle: DatabaseHandle;
  let app: FastifyInstance;
  let cookie: string;
  const base = '/api/projects/proj_demo_drainage';
  const calls: Array<{ event: string; previousMarkdown?: string }> = [];
  let respond: () => Promise<Response>;
  const request = (method: 'POST' | 'PATCH', url: string, payload: Record<string, unknown> = {}) =>
    app.inject({ method, url, payload, headers: { cookie, 'x-signal-tenant': DEMO_TENANT_ID, 'x-requested-with': 'signal' } });
  const post = (url: string, payload?: Record<string, unknown>) => request('POST', url, payload);
  const patch = (url: string, payload: Record<string, unknown>) => request('PATCH', url, payload);
  const ok = () => new Response('{}', { headers: { 'x-request-id': 'local-receipt' } });
  beforeAll(async () => {
    handle = await createTestDatabase();
    const { db } = handle;
    await seedDemoWorkspace(db);
    app = await buildApiServer({
      db, masterKey: crypto.randomBytes(32).toString('hex'),
      onBootstrap: id => upsertMembership(db, DEMO_TENANT_ID, id, 'owner'),
      fetchImpl: async (_, options) => {
        calls.push(JSON.parse(String(options?.body)));
        return respond();
      },
    });
    const session = await app.inject({ method: 'POST', url: '/api/auth/bootstrap', payload: {
      name: 'Owner', email: 'owner@publication.test', password: crypto.randomBytes(18).toString('hex'), workspaceName: 'Agency',
    } });
    cookie = String(session.headers['set-cookie']).split(';')[0]!;
    const secret = await post('/api/secrets', {
      provider: 'webhook', keyName: 'signing_secret', value: crypto.randomBytes(32).toString('hex'),
      projectId: 'proj_demo_drainage', destination: 'https://cms.example/publish',
    });
    expect(secret.statusCode).toBe(201);
  });
  beforeEach(() => {
    calls.length = 0;
    respond = async () => ok();
  });
  afterAll(async () => { await app.close(); await handle.close(); });

  async function connector(project = base) {
    const res = await post(project + '/connectors', {
      kind: 'webhook', name: 'Test CMS', config: { endpointUrl: 'https://cms.example/publish' },
    });
    expect(res.statusCode).toBe(201);
    return res.json().connector.id as string;
  }

  async function review() {
    const connectorId = await connector();
    const created = await post(base + '/content', {
      title: 'Survey guide', targetQuery: 'survey', bodyMarkdown: 'Old draft.',
    });
    const docId = created.json().document.id as string;
    const edit = base + '/content/' + docId;
    const revision = await patch(edit, {
      bodyMarkdown: 'Inspect the pipe.', expectedVersion: 1, submitForApproval: true, connectorId,
      sourceEvidenceText: 'Survey checklist specifies a pipe inspection.',
    });
    const approvalId = revision.json().approval.id as string;
    const approval = '/api/approvals/' + approvalId;
    const decided = await post(approval + '/decide', { decision: 'approved' });
    expect(decided.statusCode).toBe(200);
    return { connectorId, docId, edit, approvalId, approval, publish: approval + '/publish', rollback: approval + '/rollback-external' };
  }

  it('refuses replacement evidence, another project, disabled or changed destinations, and unsigned legacy approvals', async () => {
    const { connectorId, approvalId, publish } = await review();
    const other = await connector('/api/projects/proj_demo_crm');
    expect((await post(publish, { connectorId: other })).statusCode).toBe(409);
    expect((await post(publish, { sourceEvidenceText: 'Substituted' })).statusCode).toBe(409);
    const endpoint = base + '/connectors/' + connectorId;
    expect((await patch(endpoint, { enabled: false })).statusCode).toBe(200);
    expect((await post(publish)).statusCode).toBe(409);
    expect((await patch(endpoint, { enabled: true, config: { endpointUrl: 'https://changed.example/' } })).statusCode).toBe(200);
    expect((await post(publish)).statusCode).toBe(409);
    const [row] = await handle.db.select().from(approvals).where(eq(approvals.id, approvalId));
    await handle.db.update(approvals).set({ afterSnapshot: { ...row!.afterSnapshot, publicationSignature: undefined } })
      .where(eq(approvals.id, approvalId));
    expect((await patch(endpoint, { config: { endpointUrl: 'https://cms.example/publish' } })).statusCode).toBe(200);
    expect((await post(publish)).statusCode).toBe(409);
    expect(calls).toHaveLength(0);
  });

  it('commits one claim before dispatch and serializes edits, duplicate publication and rollback', async () => {
    const { publish, rollback, edit, approval, docId } = await review();
    let dispatch!: () => void;
    let release!: () => void;
    const dispatched = new Promise<void>(resolve => { dispatch = resolve; });
    const wait = new Promise<void>(resolve => { release = resolve; });
    respond = async () => { dispatch(); await wait; return ok(); };
    const first = post(publish).then(res => res);
    await Promise.race([dispatched, first.then(res => { throw new Error('Unexpected status ' + res.statusCode); })]);
    try {
      expect((await post(publish)).statusCode).toBe(409);
      expect((await post(approval + '/decide', { decision: 'rolled_back' })).statusCode).toBe(409);
      expect((await patch(edit, { bodyMarkdown: 'Changed', expectedVersion: 2 })).statusCode).toBe(409);
    } finally { release(); }
    expect((await first).json().receipt.verified).toBe(true);
    expect((await post(publish)).statusCode).toBe(409);
    const attempts = await Promise.all([post(rollback), post(rollback)]);
    expect(attempts.map(res => res.statusCode).sort()).toEqual([200, 409]);
    expect(calls.map(row => row.event)).toEqual(['signal.content.publish', 'signal.content.rollback']);
    expect(calls[1]?.previousMarkdown).toBe('Old draft.');
    const [doc] = await handle.db.select().from(contentDocuments).where(eq(contentDocuments.id, docId));
    expect(doc).toMatchObject({ version: 3, bodyMarkdown: 'Old draft.', status: 'rolled_back', publishedAt: null });
  });

  it('keeps ambiguous responses out of published state and prevents automatic retry', async () => {
    const { publish, rollback, docId } = await review();
    respond = async () => { throw new Error('sensitive provider details'); };
    const res = await post(publish);
    expect(res.statusCode).toBe(424);
    expect(res.body).not.toContain('sensitive provider details');
    expect((await post(publish)).statusCode).toBe(409);
    expect((await post(rollback)).statusCode).toBe(409);
    expect(calls).toHaveLength(1);
    const [doc] = await handle.db.select().from(contentDocuments).where(eq(contentDocuments.id, docId));
    expect(doc).toMatchObject({ status: 'verification_required', publishedAt: null });
  });

  it('rejects a stale rollback after a later revision and a modified rollback receipt', async () => {
    const { publish, rollback, edit, approvalId } = await review();
    expect((await post(publish)).statusCode).toBe(200);
    const [row] = await handle.db.select().from(approvals).where(eq(approvals.id, approvalId));
    await handle.db.update(approvals).set({ externalVerification: {
      ...row!.externalVerification, rollbackMetadata: { endpointUrl: 'https://changed.example/' },
    } }).where(eq(approvals.id, approvalId));
    expect((await post(rollback)).statusCode).toBe(409);
    await handle.db.update(approvals).set({ externalVerification: row!.externalVerification }).where(eq(approvals.id, approvalId));
    expect((await patch(edit, { bodyMarkdown: 'Later draft', expectedVersion: 2 })).statusCode).toBe(200);
    expect((await post(rollback)).statusCode).toBe(409);
    expect(calls).toHaveLength(1);
  });
});
