import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  approvals, createTestDatabase, DEMO_TENANT_ID, eq, seedDemoWorkspace, upsertMembership, type DatabaseHandle,
} from '@signal/db';
import { buildApiServer } from './app.js';

describe('Content revisions', () => {
  let handle: DatabaseHandle;
  let app: FastifyInstance;
  let cookie: string;
  const base = '/api/projects/proj_demo_drainage/content';
  const headers = () => ({ cookie, 'x-signal-tenant': DEMO_TENANT_ID, 'x-requested-with': 'signal' });

  beforeAll(async () => {
    handle = await createTestDatabase();
    const { db } = handle;
    await seedDemoWorkspace(db);
    app = await buildApiServer({
      db, masterKey: crypto.randomBytes(32).toString('hex'),
      onBootstrap: id => upsertMembership(db, DEMO_TENANT_ID, id, 'owner'),
    });
    const result = await app.inject({ method: 'POST', url: '/api/auth/bootstrap', payload: {
      name: 'Owner', email: 'editor@content.test', password: crypto.randomBytes(18).toString('hex'), workspaceName: 'Agency',
    } });
    cookie = String(result.headers['set-cookie']).split(';')[0]!;
  });
  afterAll(async () => { await app.close(); await handle.close(); });

  async function createDraft() {
    const res = await app.inject({ method: 'POST', url: base, headers: headers(), payload: {
      title: 'Survey guide', targetQuery: 'survey', bodyMarkdown: 'Inspect the pipe.',
    } });
    expect(res.statusCode).toBe(201);
    expect(res.json().document).toMatchObject({ status: 'draft', version: 1 });
    return res.json().document.id as string;
  }

  function patch(id: string, payload: Record<string, unknown>) {
    return app.inject({ method: 'PATCH', url: base + '/' + id, headers: headers(), payload });
  }

  it('serializes concurrent writes and keeps restore history across reload', async () => {
    const id = await createDraft();
    const attempts = await Promise.all(['Survey A', 'Survey B'].map(title => patch(id, {
      title, bodyMarkdown: title + ' notes', autosave: true, expectedVersion: 1, expectedStatus: 'draft',
      sourceEvidenceText: 'Private source note',
    })));
    expect(attempts.map(r => r.statusCode).sort()).toEqual([200, 409]);
    const saved = attempts.find(r => r.statusCode === 200)!.json().document;
    expect(saved.version).toBe(2);
    expect(saved.diff).toContainEqual({ type: 'removed', text: 'Inspect the pipe.' });
    const list = await app.inject({ url: base, headers: headers() });
    const doc = list.json().documents.find((item: { id: string }) => item.id === id);
    const [previous] = doc.briefJson.revisionHistory;
    expect(previous).toMatchObject({ version: 1, title: 'Survey guide', bodyMarkdown: 'Inspect the pipe.' });
    expect(JSON.stringify(doc.briefJson)).not.toContain('Private source note');
    const restored = await patch(id, { expectedVersion: 2, title: previous.title, bodyMarkdown: previous.bodyMarkdown });
    expect(restored.json().document).toMatchObject({ version: 3, title: previous.title, bodyMarkdown: previous.bodyMarkdown });
    expect(restored.json().document.briefJson.requiredSections.length).toBeGreaterThan(0);
    for (let version = 3; version < 8; version++) {
      const response = await patch(id, { expectedVersion: version, autosave: true, bodyMarkdown: 'Text ' + version });
      expect(response.json().document.briefJson.revisionHistory).toHaveLength(Math.min(version, 5));
    }
  });

  it('keeps failed gates in draft and never autosaves over an approval', async () => {
    const id = await createDraft();
    const save = { bodyMarkdown: 'Inspect the pipe.', expectedVersion: 1 };
    const submit = { ...save, submitForApproval: true, sourceEvidenceText: 'Survey checklist specifies a pipe inspection.' };
    expect((await patch(id, { autosave: true, bodyMarkdown: 'No precondition' })).statusCode).toBe(400);
    expect((await patch(id, { ...submit, autosave: true })).statusCode).toBe(400);
    expect((await patch(id, { ...submit, sourceEvidenceText: save.bodyMarkdown })).statusCode).toBe(400);
    expect((await patch(id, { ...submit, connectorId: 'unavailable' })).statusCode).toBe(400);
    const blocked = await patch(id, { ...submit, bodyMarkdown: 'Saves 85% of costs.' });
    expect(blocked.json()).toMatchObject({ document: { version: 2, status: 'draft' }, approval: null, factualGate: { passed: false } });
    const submitted = await patch(id, { ...submit, expectedVersion: 2 });
    expect(submitted.json()).toMatchObject({ document: { version: 3, status: 'pending_approval' }, approval: { contentVersion: 3 } });
    expect((await patch(id, { ...submit, expectedVersion: 2 })).statusCode).toBe(409);
    expect((await patch(id, { ...save, expectedVersion: 3, expectedStatus: 'draft' })).statusCode).toBe(409);
    expect((await patch(id, { ...save, expectedVersion: 3, autosave: true })).statusCode).toBe(409);
    expect(await handle.db.select().from(approvals).where(eq(approvals.entityId, id))).toHaveLength(1);
  });
});
