import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  approvals, createTestDatabase, createUser, DEMO_TENANT_ID, eq, seedDemoWorkspace, upsertMembership, type DatabaseHandle,
} from '@ownvero-rank/db';
import { buildApiServer } from './app.js';

describe('Content revisions', () => {
  let handle: DatabaseHandle;
  let app: FastifyInstance;
  let cookie: string;
  const base = '/api/projects/proj_demo_drainage/content';
  const headers = () => ({ cookie, 'x-ownvero-rank-tenant': DEMO_TENANT_ID, 'x-requested-with': 'ownvero-rank' });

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

  it('keeps assignment and dates across autosave without submitting or publishing', async () => {
    const id = await createDraft();
    const team = await app.inject({ url: base + '/editors', headers: headers() });
    expect(team.statusCode).toBe(200);
    const [editor] = team.json().editors;
    expect(editor.name).toBe('Owner');
    expect(editor).not.toHaveProperty('email');
    const plan = {
      assigneeId: editor.userId, dueOn: '2028-02-29', publishOn: '2028-03-15',
    };
    const updated = await patch(id + '/plan', { ...plan, expectedVersion: 1, expectedPlanVersion: 0 });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().plan).toMatchObject({ ...plan, version: 1, contentVersion: 1 });
    const saved = await patch(id, { expectedVersion: 1, autosave: true, bodyMarkdown: 'Check the joints.' });
    expect(saved.json().document).toMatchObject({ version: 2, status: 'draft' });
    const list = await app.inject({ url: base, headers: headers() });
    const doc = list.json().documents.find((doc: { id: string }) => doc.id === id);
    expect(doc.briefJson.editorialPlan).toEqual(updated.json().plan);
    expect(doc.briefJson.revisionHistory).toHaveLength(1);
    const log = await app.inject({ url: '/api/audit-logs', headers: headers() });
    expect(log.json().auditLogs).toContainEqual(expect.objectContaining({
      action: 'content.plan_changed', resourceId: id, metadata: expect.objectContaining(plan),
    }));
  });

  it('rejects invalid assignees, calendar dates and stale plans, including concurrent edits', async () => {
    const id = await createDraft();
    const plan = { expectedVersion: 1, expectedPlanVersion: 0, assigneeId: null, dueOn: null, publishOn: null };
    const save = (changes: Record<string, unknown>) => patch(id + '/plan', { ...plan, ...changes });
    for (const bad of [{ dueOn: '2027-02-29' }, { dueOn: '2028-02-29', publishOn: '2028-02-01' },
      { expectedPlanVersion: -1 }, { assigneeId: 'someone_else' }, { status: 'published' }]) {
      expect((await save(bad)).statusCode).toBe(400);
    }
    const otherProject = await app.inject({
      method: 'PATCH', url: '/api/projects/proj_demo_crm/content/' + id + '/plan', headers: headers(), payload: plan,
    });
    expect(otherProject.statusCode).toBe(404);
    const pair = await Promise.all([save({ dueOn: '2027-03-01' }), save({ dueOn: '2027-03-02' })]);
    expect(pair.map(r => r.statusCode).sort()).toEqual([200, 409]);
    const clear = await save({ expectedPlanVersion: 1 });
    expect(clear.json().plan).toMatchObject({ version: 2, dueOn: null, publishOn: null });
    await patch(id, { expectedVersion: 1, autosave: true, bodyMarkdown: 'Changed elsewhere.' });
    expect((await save({ expectedPlanVersion: 2 })).statusCode).toBe(409);
  });

  it('uses only matching page, query and answer evidence in a generated brief', async () => {
    const generate = async (targetQuery: string, targetUrl: string) => {
      const response = await app.inject({ method: 'POST', url: base + '/generate-brief', headers: headers(),
        payload: { targetQuery, targetUrl } });
      expect(response.statusCode).toBe(200);
      return response.json().draft;
    };
    const missing = await generate('parts warranty', 'https://harbourline.example/unseen');
    expect(missing.title).toContain('parts warranty');
    expect(missing.sourceEvidenceText).not.toContain('audit_drain_1');
    expect(missing.sourceEvidenceText).toContain('No matching page audit');
    expect(missing.brief.competitorsToBeat).toEqual([]);
    expect(missing.bodyMarkdown).not.toMatch(/verified project|verified Harbourline|CCTV/i);
    const result = await generate('how much does a CCTV drain survey cost in the UK',
      'https://harbourline.example/guides/cctv-drain-survey-cost');
    expect(result.sourceEvidenceText).toContain('audit_drain_1');
    expect(result.sourceEvidenceText).toContain('demo_seed');
    expect(result.sourceEvidenceText).toMatch(/\d{4}-\d{2}-\d{2}T/);
    expect(result.sourceEvidenceText).toContain('obs_drain_2');
    expect(result.sourceEvidenceText).not.toContain('obs_drain_1');
    expect(result.sourceEvidenceText).toContain('META_DESCRIPTION_MISSING');
    expect(result.sourceEvidenceText).toContain('cctv drain survey cost uk');
    expect(result.brief.competitorsToBeat).toContain('rapidflow.example');
  });

  it('refuses read-only assignment and keeps editor identities out of the planning list for viewers', async () => {
    const id = await createDraft();
    const account = { name: 'Viewer', email: 'viewer@content.test', password: crypto.randomBytes(18).toString('hex') };
    const viewer = await createUser(handle.db, account);
    await upsertMembership(handle.db, DEMO_TENANT_ID, viewer.id, 'viewer');
    const login = await app.inject({ method: 'POST', url: '/api/auth/login',
      payload: { email: account.email, password: account.password } });
    const viewHeaders = { ...headers(), cookie: String(login.headers['set-cookie']).split(';')[0]! };
    const list = await app.inject({ url: base + '/editors', headers: viewHeaders });
    expect(list.json()).toEqual({ canWrite: false, editors: [] });
    const payload = { assigneeId: viewer.id, dueOn: '2028-02-29', publishOn: null, expectedVersion: 1, expectedPlanVersion: 0 };
    const denied = await app.inject({ method: 'PATCH', url: base + '/' + id + '/plan', headers: viewHeaders, payload });
    expect(denied.statusCode).toBe(403);
    expect((await patch(id + '/plan', payload)).statusCode).toBe(400);
  });

  it('serializes concurrent writes and keeps restore history across reload', async () => {
    const id = await createDraft();
    const wrongProject = await app.inject({
      method: 'PATCH', url: '/api/projects/proj_demo_crm/content/' + id, headers: headers(),
      payload: { bodyMarkdown: 'Another project', autosave: true, expectedVersion: 1 },
    });
    expect(wrongProject.statusCode).toBe(404);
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
    const longBody = 'a'.repeat(513 * 1024);
    expect((await patch(id, { expectedVersion: 8, bodyMarkdown: longBody })).statusCode).toBe(200);
    const trimmed = (await patch(id, { expectedVersion: 9, bodyMarkdown: 'Shorter' })).json().document;
    expect(trimmed.briefJson.revisionHistory).toEqual([]);
    expect(trimmed.previousBodyMarkdown).toBe(longBody);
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

  it('serializes approval decisions, validates the action and keeps approval separate from publication', async () => {
    const id = await createDraft();
    const saved = await patch(id, {
      expectedVersion: 1, bodyMarkdown: 'Inspect the pipe.', submitForApproval: true,
      sourceEvidenceText: 'Survey checklist specifies a pipe inspection.',
    });
    const url = '/api/approvals/' + saved.json().approval.id + '/decide';
    const decide = (decision: string) => app.inject({ method: 'POST', url, headers: headers(), payload: { decision } });
    expect((await decide('executed')).statusCode).toBe(400);
    const responses = await Promise.all([decide('approved'), decide('approved')]);
    expect(responses.map(r => r.statusCode).sort()).toEqual([200, 409]);
    expect(responses.find(r => r.statusCode === 200)?.json().publishResult.published).toBe(false);
    expect((await patch(id, { expectedVersion: 2, bodyMarkdown: 'Updated again.' })).statusCode).toBe(200);
    expect((await decide('rolled_back')).statusCode).toBe(409);
  });
});
