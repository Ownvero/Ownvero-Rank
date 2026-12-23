import { V21ActionClosurePanel, V21EditorialPanel } from '../components/V21AgencyEditorialPanels.js';
import { useNavigation, useMedia, routeQuery } from '../navigation.js';
import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';
import { Link } from '@astryxdesign/core/Link';
import { Table, pixel, proportional, type TableColumn } from '@astryxdesign/core/Table';
import { PageReviewEvidence } from '../components/PageReviewEvidence.js';
import { money } from '../evidence.js';
import { isActive, ownerOf, pageCapture, worklist, type Priority } from '../worklist.js';
import React, { useEffect, useMemo, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Grid, GridSpan } from '@astryxdesign/core/Grid';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Selector } from '@astryxdesign/core/Selector';
import { Stack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Token } from '@astryxdesign/core/Token';
import {
  apiFetch,
  authApi,
  ownveroRankApi,
  type OverviewResponse,
} from '../api.js';
import { EditorialCalendar, PlanDrawer, getPlan } from '../components/EditorialCalendar.js';
import { RevisionComparison } from '../components/RevisionComparison.js';
import type { Editors } from '@ownvero-rank/contracts/editorial';
import { MarkdownPreview, OriginToken } from '../components/RankPrimitives.js';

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
  const narrow = useMedia('(max-width: 74rem)');
  const phone = useMedia('(max-width: 40rem)');
  const { owner, category, priorityState, opportunity, q } = route.filters;
  const [busy, setBusy] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [notice, setNotice] = useState<{ status: 'info' | 'error'; text: string } | null>(null);
  const tasks = data.opportunities;
  const selected = tasks.find(item => item.id === opportunity);
  const results = useMemo(() => worklist(tasks, userId, route.filters), [tasks, userId, route.filters]);
  const size = 12;
  const pages = Math.max(1, Math.ceil(results.length / size));
  const page = Math.max(1, Math.min(pages, Math.floor(Number(route.filters.page)) || 1));
  const start = (page - 1) * size;
  const active = tasks.filter(isActive);
  const mine = active.filter(item => ownerOf(item) === userId);
  const free = active.filter(item => !ownerOf(item));
  const reviews = active.filter(item => item.category === 'page_review');
  const team = new Map(members.map(m => [m.userId, m.name]));
  team.set(userId, 'Me');
  const person = (id: string) => !id ? 'Unassigned' : team.get(id) || 'Member · ' + id;
  function activityDetail(ref: Record<string, unknown>) {
    const text = String(ref.detail);
    if (ref.type !== 'assignment') return text;
    const event = /^(?:Assigned by (\S+) at |Started a page review on )(.+)$/.exec(text);
    if (!event || !event[2] || !Number.isFinite(Date.parse(event[2]))) return text;
    const action = event[1] ? 'Assigned by ' + person(event[1]) : 'Review started';
    return action + ' · ' + new Date(event[2]).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC';
  }
  const ownerIds = [...new Set([...team.keys(), ...tasks.map(ownerOf)])].filter(id => id && id !== userId);
  const choices = [...team].map(([value, label]) => ({ value, label }));
  const editable = ['open', 'in_progress', 'approved', 'implemented', 'dismissed'];
  const stateOptions = [...new Set([...editable, 'verified', ...tasks.map(o => o.status)])];
  const labels = (values: string[]) => values.map(value => ({ value, label: value[0]!.toUpperCase() + value.slice(1).replaceAll('_', ' ') }));
  const reset = { priorityState: '', category: '', owner: '', q: '', page: '', opportunity: '' };
  const change = (patch: Record<string, string>) => filter({ opportunity: '', page: '', ...patch });
  function open(id: string) {
    setNotice(null);
    filter({ opportunity: id }, true);
  }
  function close() {
    filter({ opportunity: '' });
  }
  const requestedOwner = selected ? owners[selected.id] ?? ownerOf(selected) : '';
  const assignee = team.has(requestedOwner) ? requestedOwner : userId;
  const updates = selected?.evidenceRefs?.filter(r => r.type === 'assignment' || r.type === 'outcome_note') || [];
  const evidence = selected?.evidenceRefs?.filter(r => !['assignment', 'outcome_note', 'page_review', 'verification', 'implementation'].includes(String(r.type))) || [];
  const manual = selected?.category === 'page_review';
  const baseline = selected && manual ? pageCapture(selected)?.page : null;
  const generatedAudit = selected?.category === 'technical_seo' && evidence.some(ref => ref.type === 'audit_baseline');
  const auditReview = baseline && ((baseline.status ?? 0) >= 400 ||
    (!baseline.losing && (baseline.issues || !baseline.auditId)));
  const verified = selected?.evidenceRefs?.findLast(ref => ref.type === 'verification');
  const implemented = selected?.evidenceRefs?.findLast(ref => ref.type === 'implementation');
  const urls = [...new Set([selected?.targetUrl, ...(selected?.affectedPages || [])].filter(Boolean))];
  const [allHistory, setAllHistory] = useState('');
  const [allUrls, setAllUrls] = useState('');

  async function handleGenerate() {
    if (busy) return;
    setBusy(true);
    setGenerating(true);
    setNotice(null);
    try {
      const res = await ownveroRankApi.generateOpportunities(data.project.id);
      await onRefresh();
      setNotice({ status: 'info', text: res.generated.length ? 'New priorities added · ' + res.generated.length
        : 'No new priorities found in the available evidence.' });
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to generate opportunities.' });
    } finally {
      setBusy(false);
      setGenerating(false);
    }
  }

  async function update(item: Priority, patch: Parameters<typeof ownveroRankApi.updateOpportunity>[2]) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await ownveroRankApi.updateOpportunity(data.project.id, item.id, patch);
      if (patch.outcomeNote) setNotes(current => ({ ...current, [item.id]: '' }));
      if (patch.assignedTo) setOwners(current => ({ ...current, [item.id]: patch.assignedTo! }));
      await onRefresh();
      setNotice({ status: 'info', text: res.opportunity.title + ' · ' + res.opportunity.status.replaceAll('_', ' ') });
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to update opportunity.' });
    } finally {
      setBusy(false);
    }
  }

  function assign(item: Priority, id: string) {
    // Starting open work is explicit. Reassigning must preserve approval and completion states.
    void update(item, { assignedTo: id, ...(item.status === 'open' ? { status: 'in_progress' } : {}) });
  }

  const columns: TableColumn<Priority>[] = [
    { key: 'title', header: 'Priority', width: proportional(3), renderCell: item =>
      <Stack gap={1}>
        <Link size="sm" href={routeQuery({ ...route, filters: { ...route.filters, opportunity: item.id } })}
          onClick={event => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            open(item.id);
          }}>
          <Text size="sm" color="inherit" weight="medium" wordBreak="break-word" maxLines={narrow ? 3 : 2}>{item.title}</Text>
        </Link>
        <Text color="secondary" size="xsm" maxLines={2} wordBreak="break-word">{phone && item.category !== 'page_review' && Math.round(item.priorityScore) + ' · '}{item.category.replaceAll('_', ' ')}
          {narrow ? ' · ' + item.status.replaceAll('_', ' ') + ' · ' + person(ownerOf(item)) : item.targetQuery ? ' · ' + item.targetQuery : ''}</Text>
      </Stack> },
    { key: 'score', header: 'Score', align: 'end', width: pixel(82), renderCell: item =>
      <Text size="sm" weight="medium" hasTabularNumbers>{item.category === 'page_review' ? 'Manual' : Math.round(item.priorityScore)}</Text> },
    { key: 'status', header: 'Status', width: proportional(1.25), renderCell: item => <Text size="sm">{item.status.replaceAll('_', ' ')}</Text> },
    { key: 'owner', header: 'Owner', width: proportional(1), renderCell: item =>
      <Text size="sm" color={ownerOf(item) ? 'primary' : 'secondary'} wordBreak="break-word" maxLines={2}>{person(ownerOf(item))}</Text> },
    { key: 'action', header: 'Action', align: 'end', width: pixel(phone ? 110 : 160), renderCell: item =>
      !ownerOf(item) && isActive(item)
        ? <Button label={phone ? 'Assign' : 'Assign to me'} size="sm" variant="secondary" isDisabled={busy}
          onClick={() => phone ? open(item.id) : assign(item, userId)} />
        : <Button label="Open" size="sm" variant="ghost" onClick={() => open(item.id)} /> },
  ];
  const message = notice && <Banner status={notice.status}
    title={notice.status === 'error' ? 'Opportunity notice' : 'Opportunities updated'} description={notice.text} />;
  const shortcuts = [
    { label: 'Active', count: active.length, patch: reset },
    { label: 'Mine', count: mine.length, patch: { ...reset, owner: 'mine' } },
    { label: 'Unowned', count: free.length, patch: { ...reset, owner: 'unassigned' } },
    { label: 'Page reviews', count: reviews.length, patch: { ...reset, category: 'page_review' } },
  ];
  return <Stack gap={4}>
    <Stack direction="horizontal" justify="between" align="center" gap={3} wrap="wrap">
      <Stack gap={1}>
        <Text as="h2" size="xl" weight="semibold">Evidence-backed opportunity centre</Text>
        <Text size="sm" color="secondary">Active work first, ordered by priority score. Manual reviews are unscored.</Text>
      </Stack>
      <Button label="Generate from evidence" size="sm" variant="primary" isLoading={generating} isDisabled={busy} onClick={() => void handleGenerate()} />
    </Stack>
    {!opportunity && message}
    {!opportunity && <V21ActionClosurePanel projectId={data.project.id} opportunities={data.opportunities} onVerified={() => void onRefresh()} />}
    <Stack direction="horizontal" align="center" gap={2} wrap="wrap">
      {shortcuts.map(({ label, count, patch }) => <Button key={label} size="sm" label={label + ' · ' + count}
        variant={priorityState === 'active' && (owner || '') === patch.owner && (category || '') === patch.category && !q ? 'primary' : 'secondary'}
        onClick={() => change({ ...patch, priorityState: 'active' })} />)}
    </Stack>
    <Grid columns={{ minWidth: 149, max: 4 }} gap={3} align="end">
      <TextInput label="Find priorities" type="search" placeholder="Title, URL or query" size="sm" hasClear value={String(q || '')}
        onChange={q => change({ q: q.slice(0, 200) })} />
      <Selector label="Owner" size="sm" value={String(owner || 'all')} onChange={v => { if (v) change({ owner: v }); }}
        options={[{ value: 'all', label: 'Any owner' }, { value: 'mine', label: 'Mine' }, { value: 'unassigned', label: 'Unassigned' },
          ...ownerIds.map(value => ({ value, label: person(value) }))]} />
      <Selector label="Work status" size="sm" value={String(priorityState || 'all')} onChange={v => { if (v) change({ priorityState: v }); }}
        options={[{ value: 'all', label: 'All statuses' }, { value: 'active', label: 'Active work' }, ...labels(stateOptions)]} />
      <Selector label="Category" size="sm" value={String(category || 'all')} onChange={v => { if (v) change({ category: v }); }}
        options={[{ value: 'all', label: 'All categories' }, ...labels([...new Set([...tasks.map(t => t.category), 'page_review'])].sort())]} />
    </Grid>
    <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
      <Text size="sm" color="secondary" hasTabularNumbers>{results.length} of {tasks.length} priorities</Text>
      {!!(q || priorityState || owner || category) && <Button label="Clear filters" size="sm" variant="ghost" onClick={() => change(reset)} />}
    </Stack>
    <Table columns={narrow ? columns.filter(c => c.key === 'title' || c.key === 'action' || (!phone && c.key === 'score')) : columns}
      data={results.slice(start, start + size)} idKey="id" density="compact" hasHover
      emptyState={<EmptyState isCompact title={tasks.length ? 'No matching priorities' : 'No priorities yet'}
        description={tasks.length ? 'Change the filters or search a different term.' : 'Generate priorities from your evidence or start a review in Pages.'} />} />
    {pages > 1 && <Stack direction="horizontal" justify="end" align="center" gap={2}>
      <Button label="Previous" size="sm" isDisabled={page === 1} onClick={() => filter({ page: String(page - 1) }, true)} />
      <Text size="sm">{page} / {pages}</Text>
      <Button label="Next" size="sm" isDisabled={page === pages} onClick={() => filter({ page: String(page + 1) }, true)} />
    </Stack>}
    {!!opportunity && <Drawer label="Priority details" width="38rem" experimental={{ isFullWidthOnMobile: true }} isOpen onOpenChange={v => { if (!v) close(); }}>
      <Layout header={<DrawerHeader title="Priority details" onOpenChange={close} />} content={<LayoutContent padding={5}>
        {!selected ? <EmptyState title="Priority unavailable" description="This record is missing from the current project."
          actions={<Button label="Show all priorities" onClick={() => change(reset)} />} /> : <Stack gap={4}>
          {message}
          <Stack gap={2}>
            <Stack direction="horizontal" wrap="wrap" gap={1}>
              <Token size="sm" label={manual ? 'Manual review' : 'Priority ' + Math.round(selected.priorityScore)} />
              <Token size="sm" label={selected.status.replaceAll('_', ' ')} />
              {!manual && <Token size="sm" label={selected.category.replaceAll('_', ' ')} />}
              <OriginToken origin={selected.dataOrigin} />
            </Stack>
            <Text as="h2" size="lg" weight="semibold" wordBreak="break-word">{selected.title}</Text>
            {manual && <Text size="sm" color="secondary" weight="medium">When the review started</Text>}
            <Text size="sm" wordBreak="break-word">{selected.summary}</Text>
            <Text size="sm" color="secondary" wordBreak="break-word">Owner · {person(ownerOf(selected))}</Text>
          </Stack>
          <Grid columns={{ minWidth: 150, max: 3 }} gap={2} align="end">
            <Selector label="Status" size="sm" value={selected.status} isDisabled={busy}
              onChange={v => { if (v && editable.includes(v) && v !== selected.status) void update(selected, { status: v }); }}
              options={labels([...new Set([...editable, selected.status])])} />
            <Selector label="Responsible member" size="sm" isDisabled={busy} value={assignee}
              onChange={v => { if (v) setOwners({ ...owners, [selected.id]: v }); }} options={choices} />
            <Button label="Assign" size="sm" variant="secondary" isDisabled={busy || ownerOf(selected) === assignee}
              onClick={() => assign(selected, assignee)} />
          </Grid>
          {selected.category === 'inventory_review' && ['in_progress','implemented'].includes(selected.status) &&
            <Button label="Verify latest inventory" isDisabled={busy} onClick={async () => {
              setBusy(true);
              try {
                await apiFetch('/api/projects/'+encodeURIComponent(data.project.id)+'/research/snapshots/reviews/'+selected.id+'/verify',
                  {method:'POST',body:'{}'});
                await onRefresh();
                setNotice({status:'info',text:'Verified against a later, complete inventory.'});
              } catch (error) {
                setNotice({status:'error',text:error instanceof Error?error.message:'Verification unavailable.'});
              } finally { setBusy(false); }
            }}/>}
          {selected.status === 'open' && <Text size="sm" color="secondary">Assigning open work moves it to in progress.</Text>}
          {selected.proposedSolution && <Stack gap={1}><Text weight="semibold">Proposed solution</Text>
            <Text size="sm" wordBreak="break-word">{selected.proposedSolution}</Text></Stack>}
          {selected.successCriteria && <Stack gap={1}><Text weight="semibold">Verification</Text>
            <Text size="sm" wordBreak="break-word">{selected.successCriteria}</Text></Stack>}
          <Divider />
          {(!!auditReview || generatedAudit) && selected.status !== 'verified' && selected.status !== 'dismissed' && <Stack gap={2}>
            <Text size="sm" color="secondary">
              Mark the repair implemented, then repeat the same audit. Verification requires HTTP 2xx on the original destination
              {generatedAudit ? ' and the readiness target above.' : ' with no remaining findings.'}
            </Text>
            {selected.status === 'implemented' && <>
              {implemented && <Text size="sm" wordBreak="break-word">Implemented · {person(String(implemented.ref))} · {String(implemented.detail)}</Text>}
              <Button label="Verify latest audit" size="sm" variant="secondary" isDisabled={busy}
                onClick={() => void update(selected, { status: 'verified' })} />
            </>}
          </Stack>}
          {selected.status === 'verified' && verified &&
            <Text size="sm" wordBreak="break-word">Verified · {String(verified.detail)}</Text>}
          {manual ? <PageReviewEvidence opportunity={selected} data={data} /> : <>
            <Grid columns={2} gap={3}>{[
              ['Est. monthly value', selected.estimatedMonthlyValueCents > 0 ? money(selected.estimatedMonthlyValueCents, data.project.currency) : 'Unestimated'],
              ['Est. cost', selected.estimatedCostCents > 0 ? money(selected.estimatedCostCents, data.project.currency) : 'Unestimated'],
              ['Model confidence', Math.round(selected.confidence * 100) + '%'],
              ['Effort · risk', selected.effortLevel + ' · ' + selected.riskLevel],
            ].map(([key, value]) => <Stack key={key} gap={1}><Text size="sm" color="secondary">{key}</Text>
              <Text size="sm" weight="medium">{value}</Text></Stack>)}</Grid>
            {selected.targetQuery && <Text size="sm" wordBreak="break-word">Query · {selected.targetQuery}</Text>}
            {!!urls.length && <Stack gap={1}><Text weight="medium" size="sm">Affected pages · {urls.length}</Text>
              {urls.slice(0, allUrls === selected.id ? undefined : 5).map(url => <Text key={url} size="sm" wordBreak="break-word">{url}</Text>)}
              {urls.length > 5 && allUrls !== selected.id && <Button size="sm" label="Show all pages" onClick={() => setAllUrls(selected.id)} />}</Stack>}
            {!!evidence.length && (
              <Stack gap={2}>
                <Text weight="medium" size="sm">Supporting evidence · {evidence.length}</Text>
                <Table
                  idKey="idx"
                  density="compact"
                  data={evidence.map((ref, idx) => {
                    const rawDetail = String(ref.detail ?? '');
                    let summary = rawDetail;
                    if (rawDetail.startsWith('{')) {
                      try {
                        const parsed = JSON.parse(rawDetail) as Record<string, unknown>;
                        summary = Object.entries(parsed)
                          .filter(([, v]) => v !== null && v !== undefined && typeof v !== 'object')
                          .slice(0, 4)
                          .map(([k, v]) => `${k.replace(/([A-Z])/g, ' $1').replaceAll('_', ' ').toLowerCase()}: ${String(v)}`)
                          .join(' · ') || rawDetail;
                      } catch {
                        summary = rawDetail;
                      }
                    }
                    return {
                      idx,
                      kind: String(ref.type ?? 'evidence').replaceAll('_', ' '),
                      sourceRef: String(ref.ref ?? '—'),
                      summary,
                    };
                  })}
                  columns={[
                    { key: 'kind', header: 'Signal', renderCell: (r) => <Text size="xsm" weight="medium">{r.kind}</Text> },
                    { key: 'summary', header: 'Evidence', renderCell: (r) => <Text size="xsm" wordBreak="break-word">{r.summary}</Text> },
                  ]}
                />
              </Stack>
            )}
          </>}
          <Divider />
          <Stack gap={2}>
            <TextArea label="Outcome or verification evidence" rows={2} value={notes[selected.id] || ''} isDisabled={busy}
              onChange={value => setNotes({ ...notes, [selected.id]: value.slice(0, 500) })} />
            <Stack align="end"><Button label="Record outcome" size="sm" variant="primary" isDisabled={busy || !notes[selected.id]?.trim()}
              onClick={() => void update(selected, { outcomeNote: notes[selected.id] })} /></Stack>
            {!!updates.length && <Text weight="medium">Activity</Text>}
            {updates.slice(allHistory === selected.id ? 0 : -4).reverse().map((ref, i) =>
              <Text key={i} size="sm" color="secondary" wordBreak="break-word">
                {ref.type === 'assignment' ? 'Assigned to ' : 'Outcome by '}{person(String(ref.ref))} · {activityDetail(ref)}
              </Text>)}
            {updates.length > 4 && allHistory !== selected.id && <Button size="sm" label="Show full history" onClick={() => setAllHistory(selected.id)} />}
          </Stack>
          <Stack direction="horizontal" wrap="wrap" gap={2}>
            <Button label="Draft in content" variant="secondary" size="sm" onClick={() => onDraftInContent(selected)} />
            <Button label="Test in optimisation lab" variant="secondary" size="sm" onClick={() => onTestInAutomation(selected)} />
          </Stack>
        </Stack>}
      </LayoutContent>} />
    </Drawer>}
  </Stack>;
}

// ============================================================================
// 6. CONTENT SECTION (Visual Editor, Brief, Citations, Factual Gate, Diff, Connectors)
// ============================================================================
type ContentDoc = Awaited<ReturnType<typeof ownveroRankApi.listContent>>['documents'][number];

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

  const { route, filter } = useNavigation();
  const narrow = useMedia('(max-width: 70rem)');
  const calendar = route.filters.tab === 'calendar';
  const review = route.filters.tab === 'review';
  const [team, setTeam] = useState<Editors>({ canWrite: false, editors: [] });
  const [planning, setPlanning] = useState<ContentDoc | null>(null);
  const [notes, setNotes] = useState<{ query: string; url: string; text: string } | null>(null);
  const [showNotes, setShowNotes] = useState(false);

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
  const locked = busy || loading || autosaving || !!planning;
  const pendingWrite = ['publishing', 'rolling_back', 'verification_required'].includes(activeDoc?.status || '');
  const editable = team.canWrite && !pendingWrite;
  const research = notes?.query === targetQuery && notes.url === targetUrl
    ? notes.text : (activeDoc?.briefJson as { researchNotes?: string } | null)?.researchNotes;
  const canSave = Boolean(editable && title.trim() && bodyMarkdown.trim() && !conflict && !locked);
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
    setNotes(null);
    setShowNotes(false);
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
      const { documents } = await ownveroRankApi.listContent(data.project.id);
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
    void Promise.all([
      ownveroRankApi.listContent(data.project.id),
      apiFetch<Editors>(`/api/projects/${data.project.id}/content/editors`),
    ]).then(([{ documents }, editors]) => {
      if (cancelled) return;
      setTeam(editors);
      setDocs(documents);
      const selected = route.filters.focus ? documents.find(doc => doc.id === route.filters.focus) : documents[0];
      if (!prefill && selected) selectDoc(selected);
      if (!selected && route.filters.focus) setFeedback({ status: 'error', text: 'Document unavailable. Choose a saved document.' });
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
    if (busy || loading || !editable) return;
    setBodyMarkdown((prev) => `${prev}${prev.endsWith('\n') || !prev ? '' : '\n'}${snippet}\n`);
  }

  async function handleGenerateGroundedBrief(readOnly = false) {
    if (!readOnly && !canLeave()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await ownveroRankApi.generateContentBrief(data.project.id, {
        opportunityId: prefill?.opportunityId,
        targetQuery: targetQuery.trim() || undefined,
        targetUrl: targetUrl.trim() || undefined,
      });
      setNotes({ url: readOnly ? targetUrl : res.draft.targetUrl, query: readOnly ? targetQuery : res.draft.targetQuery,
        text: res.draft.sourceEvidenceText });
      setShowNotes(true);
      if (readOnly) return;
      filter({ focus: '' });
      setSelectedId('');
      setConflict(false);
      setConnectorId('');
      setPreviewVersion('');
      setEditorMode('write');
      setTitle(res.draft.title);
      setTargetUrl(res.draft.targetUrl);
      setTargetQuery(res.draft.targetQuery);
      setBodyMarkdown(res.draft.bodyMarkdown);
      setSourceEvidence('');
      setFeedback({
        status: 'info',
        text: 'Generated evidence-grounded draft outline. Check the research notes and supply independent sources before approval.',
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
      const { document } = await ownveroRankApi.createContent(data.project.id, {
        title: title.trim(),
        targetUrl: targetUrl.trim() || `https://${data.project.primaryDomain}/`,
        targetQuery: targetQuery.trim() || title.trim(),
        bodyMarkdown,
        sourceEvidenceText: sourceEvidence.trim(),
      }) as { document: ContentDoc };
      const created = { ...document, diff: [] };
      setDocs(previous => [created, ...previous]);
      selectDoc(created);
      filter({ focus: created.id });
      setNotes(notes);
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
      const saved = await ownveroRankApi.updateContent(data.project.id, activeDoc.id, {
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

      <Stack direction="horizontal" gap={2} justify="between" align="center" wrap="wrap">
        <SegmentedControl label="Content workspace" value={calendar ? 'calendar' : review ? 'review' : 'draft'}
          onChange={tab => filter({ tab }, true)}>
          <SegmentedControlItem value="draft" label="Studio" />
          <SegmentedControlItem value="calendar" label="Editorial calendar" />
          <SegmentedControlItem value="review" label="Review & scheduling" />
        </SegmentedControl>
        {team.canWrite && <Button label="New draft" variant="secondary" size="sm" isDisabled={locked}
          onClick={() => {
            if (!canLeave()) return;
            filter({ tab: 'draft', focus: '' });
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
            setNotes(null);
          }} />}
      </Stack>

      {planning && <PlanDrawer doc={planning} team={team} projectId={data.project.id}
        onClose={() => setPlanning(null)} onSave={plan => {
          setDocs(prev => prev.map(doc => doc.id === planning.id
            ? { ...doc, briefJson: { ...doc.briefJson, editorialPlan: plan } } : doc));
          setFeedback({ status: 'info', text: 'Plan saved for ' + planning.title + '.' });
          setPlanning(null);
        }} />}
      {review ? <V21EditorialPanel projectId={data.project.id} approvals={data.approvals} /> : loading ? <Text size="sm">Loading documents…</Text> : calendar ?
        <EditorialCalendar docs={docs} team={team} locked={locked} plan={setPlanning} open={doc => {
          if (selectedId !== doc.id && !canLeave()) return;
          if (selectedId !== doc.id) selectDoc(doc);
          filter({ tab: 'draft', focus: doc.id }, true);
        }} /> :
      <Grid columns={narrow ? 1 : 3} gap={4} align="start">
        <GridSpan columns={narrow ? 1 : 2}>
          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Grid columns={{ minWidth: 195, max: 2 }} gap={2} align="end">
                <Selector label={'Documents (' + docs.length + ')'} hasSearch size="sm"
                  value={selectedId} placeholder="New content draft" isDisabled={locked || !docs.length}
                  options={docs.map(doc => ({ value: doc.id, label: doc.title,
                    description: 'v' + doc.version + ' · ' + doc.status.replaceAll('_', ' ') }))}
                  onChange={id => {
                    const next = docs.find(doc => id === doc.id);
                    if (next && next.id !== selectedId && canLeave()) {
                      selectDoc(next);
                      filter({ focus: next.id });
                    }
                  }} />
                {activeDoc && <Stack direction="horizontal" gap={2} wrap="wrap" align="center" justify="end">
                  <Text size="sm" color="secondary">{getPlan(activeDoc)?.dueOn
                    ? 'Review by ' + getPlan(activeDoc)?.dueOn : 'No deadline'}</Text>
                  {team.canWrite && <Button label="Plan dates" size="sm" isDisabled={locked} onClick={() => setPlanning(activeDoc)} />}
                </Stack>}
              </Grid>
              <Divider />
              <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
                <Text weight="medium">{activeDoc ? 'v' + activeDoc.version + ' · ' + activeDoc.status.replaceAll('_', ' ') : 'New content draft'}</Text>
                <Stack direction="horizontal" gap={2} align="center" wrap="wrap">
                  {team.canWrite && <Button label="Generate grounded draft" variant="secondary" size="sm"
                    isDisabled={locked} onClick={() => void handleGenerateGroundedBrief()} />}
                  <SegmentedControl value={editorMode} onChange={v => setEditorMode(v as 'write' | 'preview' | 'diff')} label="Editor view mode">
                    <SegmentedControlItem value="write" label="Edit" />
                    <SegmentedControlItem value="preview" label="Preview" />
                    <SegmentedControlItem value="diff" label="Diff" />
                  </SegmentedControl>
                </Stack>
              </Stack>

              <Text type="supporting" size="sm" color="secondary">
                {pendingWrite ? 'Check the result in Automation before editing.' : !team.canWrite ? 'Read-only access' :
                  autosaving ? 'Saving draft…' : !activeDoc ? 'Create v1 to start autosaving.' :
                  activeDoc.status !== 'draft' ? 'Autosave paused. Save a new revision to continue editing.' :
                  changed ? feedback?.status === 'error' ? 'Unsaved changes. Retry manually.' : 'Unsaved changes' : 'Title and body saved'}
              </Text>
              <TextInput isDisabled={busy || loading || !editable} label="Document title" value={title} onChange={setTitle} placeholder="Commercial CCTV drain survey pricing guide" />
              <Grid columns={{ minWidth: 280, max: 2 }} gap={2}>
                <TextInput isDisabled={locked || Boolean(activeDoc) || !editable} label="Target URL" value={targetUrl} onChange={setTargetUrl} />
                <TextInput isDisabled={locked || Boolean(activeDoc) || !editable} label="Target query" value={targetQuery} onChange={setTargetQuery} />
              </Grid>

              {editorMode === 'write' && editable && <Stack direction="horizontal" gap={1} wrap="wrap">
                <Button label="H2 heading" variant="ghost" size="sm" onClick={() => insertSnippet('## Section heading')} />
                <Button label="H3 heading" variant="ghost" size="sm" onClick={() => insertSnippet('### Sub-heading')} />
                <Button label="Bullet list" variant="ghost" size="sm" onClick={() => insertSnippet('- First point\n- Second point')} />
                <Button label="Pricing table" variant="ghost" size="sm" onClick={() => insertSnippet('| Tier | Scope | Price |\n| --- | --- | --- |\n| Standard | Add scope | Add verified price |')} />
                <Button label="Citation callout" variant="ghost" size="sm" onClick={() => insertSnippet('> Add the source, observation date and relevant finding.')} />
                <Button label="FAQ block" variant="ghost" size="sm" onClick={() => insertSnippet('### Frequently asked question\nAnswer the question with supporting evidence.')} />
              </Stack>}

              {editorMode === 'write' && (
                <TextArea
                  label="Structured content body (Markdown)"
                  value={bodyMarkdown}
                  isDisabled={busy || loading || !editable}
                  onChange={setBodyMarkdown}
                  rows={12}
                />
              )}
              {editorMode === 'preview' && (
                <Card padding={4}>
                  <MarkdownPreview markdown={bodyMarkdown} />
                </Card>
              )}
              {editorMode === 'diff' && (!preview || !activeDoc
                ? <Text size="sm" color="secondary">Save another revision to compare your changes.</Text>
                : <Stack direction="vertical" gap={3}>
                  <Selector label="Previous revisions" value={String(preview.version)}
                    options={history.map(item => ({ value: String(item.version), label: 'v' + item.version + ' · ' + item.title }))}
                    onChange={value => { if (value) setPreviewVersion(value); }} />
                  <Text size="sm" weight="medium">Changes from v{preview.version} to {changed ? 'your draft' : 'v' + activeDoc.version}</Text>
                  <RevisionComparison key={preview.version} before={preview} current={{ title, bodyMarkdown }} />
                  <Divider />
                  <Text size="sm" weight="medium" wordBreak="break-word">v{preview.version} · {preview.title}</Text>
                  <MarkdownPreview markdown={preview.bodyMarkdown} />
                  <Text size="sm" color="secondary">
                    Up to five previous versions fit within 512 KiB. Restoring creates a new draft and clears source notes.
                  </Text>
                  {editable && <Button label={'Restore v' + preview.version + ' as new draft'} variant="secondary"
                    isDisabled={locked || conflict} onClick={() => void handleSaveRevision(false, false, preview)} />}
                </Stack>)}
            </Stack>
          </Card>
        </GridSpan>

        <Stack gap={4}>
        <Card padding={4}>
          <Stack direction="vertical" gap={3}>
            <Stack direction="horizontal" align="center" justify="between" gap={2} wrap="wrap">
              <Text weight="medium">Research notes</Text>
              {team.canWrite && <Button label="Check evidence" variant="secondary" size="sm"
                isDisabled={locked || (!targetQuery.trim() && !targetUrl.trim())} onClick={() => void handleGenerateGroundedBrief(true)} />}
            </Stack>
            {research ? <>
              <Button variant="ghost" size="sm" label={showNotes ? 'Hide evidence' : 'Show evidence'} onClick={() => setShowNotes(!showNotes)} />
              {showNotes && research.split('\n').map((line, i) =>
                <Text key={i} size="sm" color="secondary" wordBreak="break-word">{line}</Text>)}
            </> : <Text size="sm" color="secondary">Check the target URL and query for audits, mapped terms and answer citations.</Text>}
            {!!activeDoc?.briefJson?.requiredSections?.length && <>
              <Divider />
              <Text weight="medium" size="sm">Brief checklist</Text>
              {activeDoc.briefJson.requiredSections.map(section =>
                <Text key={section} size="sm" color="secondary" wordBreak="break-word">• {section}</Text>)}
              {!!activeDoc.briefJson.requiredSchemaTypes?.length && <Text size="sm" color="secondary" wordBreak="break-word">
                Review schema · {activeDoc.briefJson.requiredSchemaTypes.join(', ')}
              </Text>}
            </>}
          </Stack>
        </Card>
        <Card padding={4}>
          <Stack direction="vertical" gap={3}>
            <Text type="large" size="base" weight="medium">Evidence and approval</Text>
            <Text type="supporting" size="sm" color="secondary">
              The gate checks percentages and flags risky claims. Review facts independently. Source notes are checked on save and stored only on approval requests.
            </Text>
            <TextArea
              label="Verified source evidence (first-party docs, quotes, specs)"
              isDisabled={busy || loading || !editable}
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

            {editable && <>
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
                label="Add publishing connector"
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
            </>}
          </Stack>
        </Card>
        </Stack>
      </Grid>}
    </Stack>
  );
}
