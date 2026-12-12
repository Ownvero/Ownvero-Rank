import { useNavigation } from '../navigation.js';
import React, { useEffect, useMemo, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Grid } from '@astryxdesign/core/Grid';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Selector } from '@astryxdesign/core/Selector';
import { Stack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Token } from '@astryxdesign/core/Token';
import {
  authApi,
  formatCostPence,
  formatMoneyGbp,
  signalApi,
  type OverviewResponse,
} from '../api.js';
import { DiffViewer, MarkdownPreview, OriginToken } from '../components/SignalPrimitives.js';

// ============================================================================
// 5. OPPORTUNITIES SECTION
// ============================================================================
export function OpportunitiesSection({
  data, userId,
  onRefresh,
  onDraftInContent,
  onTestInAutomation,
}: {
  data: OverviewResponse;
  userId: string;
  onRefresh: () => Promise<void>;
  onDraftInContent: (opp: OverviewResponse['opportunities'][number]) => void;
  onTestInAutomation: (opp: OverviewResponse['opportunities'][number]) => void;
}) {
  const { route, filter } = useNavigation();
  const [members, setMembers] = useState<Array<{ userId: string; name: string }>>([]);
  const [owners, setOwners] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  useEffect(() => {
    let current = true;
    authApi.listMembers().then(res => { if (current) setMembers(res.members); }).catch(() => {
      if (current) setNotice({ status: 'error', text: 'Member list is unavailable. You can still assign this to yourself.' });
    });
    return () => { current = false; };
  }, []);
  const focused = route.filters.opportunity;
  const categoryFilter = String(route.filters.category || 'all');
  const setCategoryFilter = (category: string) => filter({ category, opportunity: '' });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ status: 'info' | 'error'; text: string } | null>(null);

  const categories = useMemo(
    () => Array.from(new Set(data.opportunities.map((o) => o.category))),
    [data.opportunities],
  );

  const filtered = useMemo(
    () =>
      focused ? data.opportunities.filter(o => o.id === focused) : categoryFilter === 'all'
        ? data.opportunities
        : data.opportunities.filter((o) => o.category === categoryFilter),
    [data.opportunities, categoryFilter, focused],
  );

  async function handleGenerate() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await signalApi.generateOpportunities(data.project.id);
      setNotice({
        status: 'info',
        text: `Synthesized ${res.generated.length} prioritised opportunities from crawl runs, technical audits, striking-distance keywords, and AI citation gaps.`,
      });
      await onRefresh();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to generate opportunities.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateOpportunity(
    opportunityId: string,
    patch: { status?: 'open' | 'in_progress' | 'approved' | 'implemented' | 'verified' | 'dismissed'; assignedTo?: string; outcomeNote?: string },
  ) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await signalApi.updateOpportunity(data.project.id, opportunityId, patch);
      setNotice({
        status: 'info',
        text: `Updated "${res.opportunity.title}" (${res.opportunity.status.replace(/_/g, ' ')}).`,
      });
      if (patch.outcomeNote) setNotes(current => ({ ...current, [opportunityId]: '' }));
      await onRefresh();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to update opportunity.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack direction="vertical" gap={5}>
      {!!focused && <Button label="Show all priorities" variant="secondary" size="sm" onClick={() => filter({ opportunity: '' })} />}
      <Card padding={4}>
        <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={3}>
          <Stack direction="vertical" gap={0.5}>
            <Text type="large" size="base" weight="medium">
              Evidence-backed opportunity centre ({filtered.length})
            </Text>
            <Text type="supporting" size="sm" color="secondary">
              Every opportunity lists supporting evidence, commercial rationale, affected pages, effort, cost, proposed solution, and measurable success criteria.
            </Text>
          </Stack>
          <Stack direction="horizontal" gap={2} align="center">
            <Selector
              label="Category"
              isLabelHidden
              size="sm"
              value={categoryFilter}
              onChange={(v) => { if (typeof v === 'string') setCategoryFilter(v); }}
              options={[
                { value: 'all', label: 'All categories' },
                ...categories.map((c) => ({ value: c, label: c.replace(/_/g, ' ') })),
              ]}
            />
            <Button
              label={busy ? 'Generating…' : 'Generate from evidence'}
              variant="primary"
              size="sm"
              isDisabled={busy}
              onClick={() => void handleGenerate()}
            />
          </Stack>
        </Stack>
      </Card>

      {notice && (
        <Banner
          status={notice.status}
          title={notice.status === 'error' ? 'Generation notice' : 'Opportunities updated'}
          description={notice.text}
        />
      )}

      {filtered.length === 0 ? (
        <EmptyState
          title="No open opportunities"
          description="Click Generate from evidence to synthesize prioritised actions from your site audits, keywords, and AI visibility telemetry."
          actions={<Button label="Generate from evidence" variant="primary" onClick={() => void handleGenerate()} />}
        />
      ) : (
        <Stack direction="vertical" gap={3}>
          {filtered.map((opp) => (
            <Card key={opp.id} padding={4}>
              <Stack direction="vertical" gap={3}>
                <Stack direction="horizontal" justify="between" align="start" wrap="wrap" gap={2}>
                  <Stack direction="vertical" gap={0.5}>
                    <Text type="large" size="base" weight="medium">{opp.title}</Text>
                    <Text type="body" size="sm" color="secondary">{opp.summary}</Text>
                  </Stack>
                  <Stack direction="horizontal" gap={1.5} wrap="wrap">
                    <Token label={opp.status.replace(/_/g, ' ')} size="sm" />
                    <Token label={`Priority ${Math.round(opp.priorityScore)}`} size="sm" />
                    <Token label={opp.category.replace(/_/g, ' ')} size="sm" />
                    <Token label={`${opp.effortLevel} effort`} size="sm" />
                    <OriginToken origin={opp.dataOrigin} />
                  </Stack>
                </Stack>

                <Grid columns={{ minWidth: 138, max: 4 }} gap={3}>
                  <Stack>
                    <Stack direction="vertical" gap={0}>
                      <Text type="supporting" size="xsm" color="secondary">Commercial value</Text>
                      <Text type="body" size="sm" weight="semibold" hasTabularNumbers>
                        {formatMoneyGbp(opp.estimatedMonthlyValueCents)}/mo
                      </Text>
                    </Stack>
                  </Stack>
                  <Stack>
                    <Stack direction="vertical" gap={0}>
                      <Text type="supporting" size="xsm" color="secondary">Confidence</Text>
                      <Text type="body" size="sm" weight="semibold" hasTabularNumbers>
                        {Math.round(opp.confidence * 100)}%
                      </Text>
                    </Stack>
                  </Stack>
                  <Stack>
                    <Stack direction="vertical" gap={0}>
                      <Text type="supporting" size="xsm" color="secondary">Est. execution cost</Text>
                      <Text type="body" size="sm" weight="semibold" hasTabularNumbers>
                        {formatCostPence(opp.estimatedCostCents)}
                      </Text>
                    </Stack>
                  </Stack>
                  <Stack>
                    <Stack direction="vertical" gap={0}>
                      <Text type="supporting" size="xsm" color="secondary">Affected pages</Text>
                      <Text type="body" size="sm" weight="semibold" hasTabularNumbers>
                        {opp.affectedPages?.length ? `${opp.affectedPages.length} URL${opp.affectedPages.length === 1 ? '' : 's'}` : opp.targetUrl ? '1 URL' : 'Site-wide'}
                      </Text>
                    </Stack>
                  </Stack>
                </Grid>

                {(opp.proposedSolution || opp.successCriteria) && (
                  <Grid columns={{ minWidth: 280, max: 2 }} gap={3}>
                    <Stack direction="vertical" gap={0.5}>
                      <Text type="supporting" size="xsm" weight="semibold">Proposed solution</Text>
                      <Text type="supporting" size="sm" color="secondary">
                        {opp.proposedSolution || 'Review evidence and apply structured update.'}
                      </Text>
                    </Stack>
                    <Stack direction="vertical" gap={0.5}>
                      <Text type="supporting" size="xsm" weight="semibold">Measurable success criteria</Text>
                      <Text type="supporting" size="sm" color="secondary">
                        {opp.successCriteria || 'Track lift on target query without regressing holdout queries.'}
                      </Text>
                    </Stack>
                  </Grid>
                )}

                <Divider />
                <Stack gap={2}>
                  <Stack direction="horizontal" align="end" wrap="wrap" gap={2}>
                    <Selector label="Responsible member" size="sm" value={owners[opp.id] ?? userId}
                      onChange={v => { if (typeof v === 'string') setOwners({ ...owners, [opp.id]: v }); }}
                      options={members.length ? members.map(m => ({ value: m.userId, label: m.name })) : [{ value: userId, label: 'Myself' }]} />
                    <Button label="Assign" variant="secondary" size="sm" isDisabled={busy}
                      onClick={() => void handleUpdateOpportunity(opp.id, { status: 'in_progress', assignedTo: owners[opp.id] ?? userId })} />
                    <TextInput label="Outcome or verification evidence" size="sm" value={notes[opp.id] ?? ''}
                      onChange={value => setNotes({ ...notes, [opp.id]: value.slice(0, 500) })} />
                    <Button label="Record outcome" size="sm" variant="secondary" isDisabled={busy || !notes[opp.id]?.trim()}
                      onClick={() => void handleUpdateOpportunity(opp.id, { outcomeNote: notes[opp.id] })} />
                  </Stack>
                  {opp.evidenceRefs?.filter(ref => ref.type === 'assignment' || ref.type === 'outcome_note').slice(-4).map((ref, i) =>
                    <Text key={i} size="sm" color="secondary">{ref.type === 'assignment' ? 'Assigned to ' + (members.find(m => m.userId === ref.ref)?.name ?? String(ref.ref)) : 'Outcome'} · {String(ref.detail)}</Text>)}
                </Stack>
                <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
                  <Text type="code" size="xsm" color="secondary">
                    {opp.targetUrl || (opp.affectedPages?.[0] ?? '')} {opp.targetQuery ? `· Query: "${opp.targetQuery}"` : ''}
                  </Text>
                  <Stack direction="horizontal" gap={2} align="center" wrap="wrap">
                    <Selector
                      label="Status"
                      isLabelHidden
                      size="sm"
                      value={opp.status}
                      onChange={(v) => {
                        if (
                          v === 'open' ||
                          v === 'in_progress' ||
                          v === 'approved' ||
                          v === 'implemented' ||
                          v === 'verified' ||
                          v === 'dismissed'
                        ) {
                          void handleUpdateOpportunity(opp.id, { status: v });
                        }
                      }}
                      options={[
                        { value: 'open', label: 'Open' },
                        { value: 'in_progress', label: 'In progress' },
                        { value: 'approved', label: 'Approved' },
                        { value: 'implemented', label: 'Implemented' },
                        { value: 'verified', label: 'Verified' },
                        { value: 'dismissed', label: 'Dismissed' },
                      ]}
                    />
                    <Button label="Draft in content" variant="primary" size="sm" onClick={() => onDraftInContent(opp)} />
                    <Button label="Test in optimisation lab" variant="secondary" size="sm" onClick={() => onTestInAutomation(opp)} />
                  </Stack>
                </Stack>
              </Stack>
            </Card>
          ))}
        </Stack>
      )}
    </Stack>
  );
}

// ============================================================================
// 6. CONTENT SECTION (Visual Editor, Brief, Citations, Factual Gate, Diff, Connectors)
// ============================================================================
type ContentDoc = Awaited<ReturnType<typeof signalApi.listContent>>['documents'][number];

export function ContentSection({
  data,
  prefill,
  onRefresh,
  onNavigate,
}: {
  data: OverviewResponse;
  prefill?: { opportunityId?: string; title: string; targetUrl: string; targetQuery: string; briefNote?: string } | null;
  onRefresh: () => Promise<void>;
  onNavigate: (section: string) => void;
}) {
  const [docs, setDocs] = useState<ContentDoc[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [editorMode, setEditorMode] = useState<'write' | 'preview' | 'diff'>('write');

  // Active editor fields
  const [title, setTitle] = useState('');
  const [targetUrl, setTargetUrl] = useState(`https://${data.project.primaryDomain}/guides/`);
  const [targetQuery, setTargetQuery] = useState('');
  const [bodyMarkdown, setBodyMarkdown] = useState('');
  const [sourceEvidence, setSourceEvidence] = useState('');
  const [connectorId, setConnectorId] = useState('');

  type Revision = Pick<ContentDoc, 'version' | 'title' | 'bodyMarkdown'>;
  const [busy, setBusy] = useState(false);
  const [autosaving, setAutosaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [conflict, setConflict] = useState(false);
  const [previewVersion, setPreviewVersion] = useState('');
  const [feedback, setFeedback] = useState<{ status: 'info' | 'error'; text: string } | null>(null);
  const activeDoc = docs.find((d) => d.id === selectedId) ?? null;
  const changed = activeDoc ? title !== activeDoc.title || bodyMarkdown !== activeDoc.bodyMarkdown : Boolean(title || bodyMarkdown);
  const locked = busy || loading || autosaving;
  const canSave = Boolean(title.trim() && bodyMarkdown.trim() && !conflict && !locked);
  const hasEvidence = Boolean(sourceEvidence.trim() && sourceEvidence.trim() !== bodyMarkdown.trim());
  const revisions = (activeDoc?.briefJson as { revisionHistory?: Revision[] } | null)?.revisionHistory ?? [];
  const history = revisions.length ? revisions : activeDoc?.previousBodyMarkdown
    ? [{ version: activeDoc.version - 1, title: activeDoc.title, bodyMarkdown: activeDoc.previousBodyMarkdown }] : [];
  const preview = history.find(item => String(item.version) === previewVersion) ?? history[0];

  const { dirty } = useNavigation();
  useEffect(() => {
    dirty.current = Boolean(changed || sourceEvidence || autosaving);
    return () => { dirty.current = false; };
  }, [dirty, changed, sourceEvidence, autosaving]);

  function canLeave() {
    return !(changed || sourceEvidence) || window.confirm('Discard unsaved changes and source notes?');
  }

  function selectDoc(doc: ContentDoc) {
    setSelectedId(doc.id);
    setTitle(doc.title);
    setTargetUrl(doc.targetUrl);
    setTargetQuery(doc.targetQuery);
    setBodyMarkdown(doc.bodyMarkdown);
    setSourceEvidence('');
    setConnectorId('');
    setPreviewVersion('');
    setFeedback(null);
    setConflict(false);
    setEditorMode('write');
  }

  async function reloadLatest() {
    if (!canLeave()) return;
    setLoading(true);
    try {
      const { documents } = await signalApi.listContent(data.project.id);
      const latest = documents.find(doc => doc.id === selectedId);
      if (!latest) throw new Error('This document is no longer available.');
      setDocs(documents);
      selectDoc(latest);
    } catch (err) {
      setFeedback({ status: 'error', text: err instanceof Error ? err.message : 'Reload failed.' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void signalApi.listContent(data.project.id).then(({ documents }) => {
      if (cancelled) return;
      setDocs(documents);
      if (!prefill && documents[0]) selectDoc(documents[0]);
    }).catch(() => {
      if (!cancelled) setFeedback({ status: 'error', text: 'Unable to load documents. Refresh to retry.' });
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [data.project.id]);

  useEffect(() => {
    if (!changed && !sourceEvidence) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changed, sourceEvidence]);

  useEffect(() => {
    if (activeDoc?.status !== 'draft' || !changed || !canSave || feedback?.status === 'error') return;
    const timer = window.setTimeout(() => void handleSaveRevision(false, true), 1500);
    return () => window.clearTimeout(timer);
  }, [activeDoc, title, bodyMarkdown, sourceEvidence, changed, canSave, feedback?.status]);

  useEffect(() => {
    if (prefill) {
      setSelectedId('');
      setTitle(prefill.title);
      setTargetUrl(prefill.targetUrl || `https://${data.project.primaryDomain}/`);
      setTargetQuery(prefill.targetQuery || '');
      const starter = `## ${prefill.title}\n\n${prefill.briefNote ?? 'Provide a direct, factual 2-sentence answer backed by verifiable first-party figures.'}\n\n### Key facts and pricing\n- Add verified pricing bands, service SLA, and accredited standards.\n`;
      setBodyMarkdown(starter);
      setSourceEvidence('');
    }
  }, [prefill]);

  function insertSnippet(snippet: string) {
    if (busy || loading) return;
    setBodyMarkdown((prev) => `${prev}${prev.endsWith('\n') || !prev ? '' : '\n'}${snippet}\n`);
  }

  async function handleGenerateGroundedBrief() {
    if (!canLeave()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await signalApi.generateContentBrief(data.project.id, {
        opportunityId: prefill?.opportunityId,
        targetQuery: targetQuery.trim() || undefined,
        targetUrl: targetUrl.trim() || undefined,
      });
      setSelectedId('');
      setConflict(false);
      setConnectorId('');
      setPreviewVersion('');
      setEditorMode('write');
      setTitle(res.draft.title);
      setTargetUrl(res.draft.targetUrl);
      setTargetQuery(res.draft.targetQuery);
      setBodyMarkdown(res.draft.bodyMarkdown);
      setSourceEvidence(res.draft.sourceEvidenceText);
      setFeedback({
        status: 'info',
        text: `Generated evidence-grounded draft from project audits, keywords, and citations (Factual Gate ${res.draft.factualGate.score}/100).`,
      });
    } catch (err) {
      setFeedback({ status: 'error', text: err instanceof Error ? err.message : 'Unable to generate grounded brief.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveNew() {
    if (!title.trim() || !bodyMarkdown.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const { document } = await signalApi.createContent(data.project.id, {
        title: title.trim(),
        targetUrl: targetUrl.trim() || `https://${data.project.primaryDomain}/`,
        targetQuery: targetQuery.trim() || title.trim(),
        bodyMarkdown,
        sourceEvidenceText: sourceEvidence.trim(),
      }) as { document: ContentDoc };
      const created = { ...document, diff: [] };
      setDocs(previous => [created, ...previous]);
      selectDoc(created);
      setSourceEvidence(sourceEvidence);
      setFeedback({ status: 'info', text: 'Created v1. Title and body changes will autosave.' });
    } catch (err) {
      setFeedback({ status: 'error', text: err instanceof Error ? err.message : 'Unable to create document.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveRevision(submitForApproval: boolean, autosave = false, restore?: Revision) {
    if (!activeDoc) return handleSaveNew();
    if (restore && !window.confirm('Restore v' + restore.version + ' as a new draft? This clears source notes and any prior approval will no longer match.')) return;
    if (!restore && activeDoc.status !== 'draft' &&
      !window.confirm('Create a new revision? Any prior approval will no longer match the current content.')) return;
    if (autosave) setAutosaving(true);
    else setBusy(true);
    setFeedback(null);
    try {
      const saved = await signalApi.updateContent(data.project.id, activeDoc.id, {
        title: restore?.title ?? title,
        bodyMarkdown: restore?.bodyMarkdown ?? bodyMarkdown,
        sourceEvidenceText: restore ? '' : sourceEvidence.trim(),
        submitForApproval,
        connectorId: submitForApproval && connectorId ? connectorId : undefined,
        expectedVersion: activeDoc.version,
        expectedStatus: activeDoc.status,
        autosave,
      }) as { document: ContentDoc; approval: { contentVersion: number } | null };
      const revision = saved.document;
      setDocs(previous => previous.map(doc => doc.id === revision.id ? revision : doc));
      // A later keystroke may have arrived while this save was in flight.
      if (restore) selectDoc(revision);
      if (submitForApproval && (saved.approval?.contentVersion !== revision.version || revision.status !== 'pending_approval')) {
        setFeedback({ status: 'error', text: 'Saved draft v' + revision.version + '. No approval requested. Review the flagged claims and evidence.' });
        return;
      }
      setFeedback({
        status: 'info',
        text: 'Saved v' + revision.version + (submitForApproval ? ' and requested approval in Automation.' : restore ? ' from v' + restore.version + '.' : '.'),
      });
      if (submitForApproval) {
        setSourceEvidence('');
        void onRefresh().catch(() => setFeedback({ status: 'error', text: 'Approval requested. Refresh to update the workspace.' }));
      }
    } catch (err) {
      if (err instanceof Error && 'status' in err && err.status === 409) {
        setConflict(true);
        setFeedback({ status: 'error', text: 'This document changed elsewhere. Copy your edits before reloading the latest revision.' });
      } else {
        setFeedback({ status: 'error', text: err instanceof Error ? err.message : 'Unable to save revision.' });
      }
    } finally {
      setAutosaving(false);
      setBusy(false);
    }
  }

  return (
    <Stack direction="vertical" gap={5}>
      {feedback && !(activeDoc && changed && feedback.status === 'info') && (
        <Banner
          status={feedback.status}
          title={feedback.status === 'error' ? 'Content notice' : 'Content studio updated'}
          description={feedback.text}
        />
      )}

      {conflict && <Button label="Reload latest revision" isDisabled={locked} onClick={() => void reloadLatest()} />}

      <Grid columns={{ minWidth: 260, max: 3 }} gap={4}>
        <Card padding={4}>
          <Stack direction="vertical" gap={3}>
            <Stack direction="horizontal" justify="between" align="center">
              <Text type="large" size="base" weight="medium">Documents ({docs.length})</Text>
              <Button
                label="New draft"
                variant="secondary"
                size="sm"
                isDisabled={locked}
                onClick={() => {
                  if (!canLeave()) return;
                  setConflict(false);
                  setFeedback(null);
                  setTargetUrl('https://' + data.project.primaryDomain + '/guides/');
                  setEditorMode('write');
                  setConnectorId('');
                  setPreviewVersion('');
                  setSelectedId('');
                  setTitle('');
                  setTargetQuery('');
                  setBodyMarkdown('');
                  setSourceEvidence('');
                }}
              />
            </Stack>
            <Divider />
            {docs.length === 0 ? (
              <Text type="supporting" size="sm" color="secondary">No content documents saved yet. Draft a new brief on the right.</Text>
            ) : (
              <Stack direction="vertical" gap={1.5}>
                {docs.map((d) => (
                  <Card key={d.id} padding={2}>
                    <Stack direction="vertical" gap={1}>
                      <Button
                        label={d.title}
                        variant={d.id === selectedId ? 'primary' : 'ghost'}
                        size="sm"
                        isDisabled={locked}
                        onClick={() => { if (canLeave()) selectDoc(d); }}
                      />
                      <Stack direction="horizontal" gap={1} wrap="wrap">
                        <Token label={`v${d.version}`} size="sm" />
                        <Token label={d.status.replace(/_/g, ' ')} size="sm" />
                        {d.factualGateReport && (
                          <Token label={`Fidelity ${d.factualGateReport.score}/100`} size="sm" />
                        )}
                      </Stack>
                    </Stack>
                  </Card>
                ))}
              </Stack>
            )}

            {activeDoc?.briefJson && (
              <>
                <Divider />
                <Text type="supporting" size="sm" weight="semibold">Evidence-led brief checklist</Text>
                {(activeDoc.briefJson.requiredSections ?? []).map((sec) => (
                  <Text key={sec} type="supporting" size="xsm" color="secondary">• {sec}</Text>
                ))}
                {(activeDoc.briefJson.requiredSchemaTypes ?? []).length > 0 && (
                  <Stack direction="horizontal" gap={1} wrap="wrap">
                    {activeDoc.briefJson.requiredSchemaTypes!.map((s) => (
                      <Token key={s} label={s} size="sm" />
                    ))}
                  </Stack>
                )}
              </>
            )}
          </Stack>
        </Card>

        <Stack direction="vertical" gap={4}>
          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
                <Text type="large" size="base" weight="medium">
                  {activeDoc ? `Visual editor (v${activeDoc.version})` : 'New content draft'}
                </Text>
                <Stack direction="horizontal" gap={2} align="center" wrap="wrap">
                  <Button
                    label="Generate grounded draft"
                    variant="secondary"
                    size="sm"
                    isDisabled={locked}
                    onClick={() => void handleGenerateGroundedBrief()}
                  />
                  <SegmentedControl value={editorMode} onChange={(v) => setEditorMode(v as 'write' | 'preview' | 'diff')} label="Editor view mode">
                    <SegmentedControlItem value="write" label="Edit" />
                    <SegmentedControlItem value="preview" label="Preview" />
                    <SegmentedControlItem value="diff" label="Diff" />
                  </SegmentedControl>
                </Stack>
              </Stack>

              <Text type="supporting" size="sm" color="secondary">
                {autosaving ? 'Saving draft…' : !activeDoc ? 'Create v1 to start autosaving.' :
                  activeDoc.status !== 'draft' ? 'Autosave paused. Save a new revision to continue editing.' :
                  changed ? feedback?.status === 'error' ? 'Unsaved changes. Retry manually.' : 'Unsaved changes' : 'Title and body saved'}
              </Text>
              <TextInput isDisabled={busy || loading} label="Document title" value={title} onChange={setTitle} placeholder="Commercial CCTV drain survey pricing guide" />
              <Grid columns={{ minWidth: 280, max: 2 }} gap={2}>
                <TextInput isDisabled={locked || Boolean(activeDoc)} label="Target URL" value={targetUrl} onChange={setTargetUrl} />
                <TextInput isDisabled={locked || Boolean(activeDoc)} label="Target query" value={targetQuery} onChange={setTargetQuery} />
              </Grid>

              <Stack direction="horizontal" gap={1} wrap="wrap">
                <Button label="H2 heading" variant="ghost" size="sm" onClick={() => insertSnippet('## Section heading')} />
                <Button label="H3 heading" variant="ghost" size="sm" onClick={() => insertSnippet('### Sub-heading')} />
                <Button label="Bullet list" variant="ghost" size="sm" onClick={() => insertSnippet('- Verified point one\n- Verified point two')} />
                <Button label="Pricing table" variant="ghost" size="sm" onClick={() => insertSnippet('| Tier | Scope | Price |\n| --- | --- | --- |\n| Standard | Add scope | Add verified price |')} />
                <Button label="Citation callout" variant="ghost" size="sm" onClick={() => insertSnippet('> Source evidence: verified operational figure from first-party records.')} />
                <Button label="FAQ block" variant="ghost" size="sm" onClick={() => insertSnippet('### Frequently asked question\nProvide a concise 2-sentence answer backed by factual evidence.')} />
              </Stack>

              {editorMode === 'write' && (
                <TextArea
                  label="Structured content body (Markdown)"
                  value={bodyMarkdown}
                  isDisabled={busy || loading}
                  onChange={setBodyMarkdown}
                  rows={12}
                />
              )}
              {editorMode === 'preview' && (
                <Card padding={4}>
                  <MarkdownPreview markdown={bodyMarkdown} />
                </Card>
              )}
              {editorMode === 'diff' && (
                <Stack direction="vertical" gap={2}>
                  <Text type="supporting" size="sm">Latest saved changes{(activeDoc?.diff.length ?? 0) > 32 ? ' (first 32 lines)' : ''}</Text>
                  <DiffViewer diff={activeDoc?.diff ?? []} />
                  {preview && (
                    <>
                      <Text type="supporting" size="sm" color="secondary">
                        Up to five previous versions are retained within 512 KiB. Restoring creates a new draft and clears source notes.
                      </Text>
                      <Selector label="Previous revisions" value={String(preview.version)}
                        options={history.map(item => ({ value: String(item.version), label: 'v' + item.version + ' · ' + item.title }))}
                        onChange={value => { if (typeof value === 'string') setPreviewVersion(value); }} />
                      <MarkdownPreview markdown={preview.bodyMarkdown} />
                      <Button label={'Restore v' + preview.version + ' as new draft'} variant="secondary"
                        isDisabled={locked || conflict} onClick={() => void handleSaveRevision(false, false, preview)} />
                    </>
                  )}
                </Stack>
              )}
            </Stack>
          </Card>
        </Stack>

        <Card padding={4}>
          <Stack direction="vertical" gap={3}>
            <Text type="large" size="base" weight="medium">Factual validation & publishing gate</Text>
            <Text type="supporting" size="sm" color="secondary">
              The gate checks percentages and flags risky claims. Review facts independently. Source notes are checked on save and stored only on approval requests.
            </Text>
            <TextArea
              label="Verified source evidence (first-party docs, quotes, specs)"
              isDisabled={busy || loading}
              value={sourceEvidence}
              onChange={setSourceEvidence}
              rows={6}
            />
            {activeDoc && !hasEvidence && activeDoc.status !== 'pending_approval' && (
              <Text type="supporting" size="sm" color="secondary">Add source evidence separate from the draft to request approval.</Text>
            )}
            {activeDoc?.factualGateReport && (
              <Card padding={3}>
                <Stack direction="vertical" gap={1}>
                  <Stack direction="horizontal" justify="between" align="center">
                    <Text type="body" size="sm" weight="semibold">Factual fidelity at v{activeDoc.version}</Text>
                    <Token
                      label={`${activeDoc.factualGateReport.passed ? 'Pass' : 'Flagged'} · ${activeDoc.factualGateReport.score}/100`}
                      size="sm"
                    />
                  </Stack>
                  {activeDoc.factualGateReport.issues.map((iss, idx) => (
                    <Text key={idx} type="supporting" size="xsm" color="secondary">
                      • {iss.code}: {iss.message}
                    </Text>
                  ))}
                </Stack>
              </Card>
            )}

            <Divider />
            <Selector
              label="Target publishing connector"
              value={connectorId}
              onChange={(v) => { if (typeof v === 'string') setConnectorId(v); }}
              options={[
                { value: '', label: 'Manual approval only (no connector)' },
                ...(data.connectors ?? []).filter(c => c.enabled).map((c) => ({ value: c.id, label: `${c.name} (${c.kind})` })),
              ]}
            />
            {(data.connectors?.length ?? 0) === 0 && (
              <Button
                label="Add WordPress / GitHub PR / Webhook connector"
                variant="ghost"
                size="sm"
                isDisabled={locked}
                onClick={() => { if (canLeave()) onNavigate('settings'); }}
              />
            )}

            <Stack direction="vertical" gap={2}>
              <Button
                label={busy ? 'Saving…' : activeDoc ? 'Save new revision' : 'Create v1 draft'}
                variant="secondary"
                isDisabled={!canSave}
                onClick={() => void handleSaveRevision(false)}
              />
              {activeDoc && (
                <Button
                  label={activeDoc.status === 'pending_approval' ? 'Approval pending' : 'Save & submit version-bound approval'}
                  variant="primary"
                  isDisabled={!canSave || !hasEvidence || activeDoc.status === 'pending_approval'}
                  onClick={() => void handleSaveRevision(true)}
                />
              )}
            </Stack>
          </Stack>
        </Card>
      </Grid>
    </Stack>
  );
}
