import React, { useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import type { ISODateString } from '@astryxdesign/core/Calendar';
import { DateInput } from '@astryxdesign/core/DateInput';
import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Grid } from '@astryxdesign/core/Grid';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';
import { Selector } from '@astryxdesign/core/Selector';
import { Stack } from '@astryxdesign/core/Stack';
import { Table, pixel, proportional, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import type { Editors, EditorialPlan, PlanFields } from '@ownvero-rank/contracts/editorial';
import { apiFetch, type ownveroRankApi } from '../api.js';
import { useMedia, useNavigation } from '../navigation.js';

type Doc = Awaited<ReturnType<typeof ownveroRankApi.listContent>>['documents'][number];
export const getPlan = (doc: Doc) => (doc.briefJson as { editorialPlan?: EditorialPlan } | null)?.editorialPlan;
const printDate = (value?: string | null) => value
  ? new Date(value).toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: 'UTC' }) : 'Unscheduled';
const person = (team: Editors, id?: string | null) =>
  id ? team.editors.find(member => member.userId === id)?.name || (team.canWrite ? 'Former editor' : 'Assigned') : 'Unassigned';

export function PlanDrawer({ doc, team, projectId, onSave, onClose }: {
  doc: Doc; team: Editors; projectId: string;
  onSave: (plan: EditorialPlan) => void; onClose: () => void;
}) {
  const plan = getPlan(doc);
  const [fields, set] = useState<PlanFields>({
    assigneeId: plan?.assigneeId ?? null, dueOn: plan?.dueOn ?? null, publishOn: plan?.publishOn ?? null,
  });
  const [busy, lock] = useState(false);
  const [error, report] = useState('');
  const [badDue, setBadDue] = useState(false);
  const [badPublish, setBadPublish] = useState(false);
  const reversed = fields.dueOn && fields.publishOn && fields.dueOn > fields.publishOn;
  const changed = fields.assigneeId !== (plan?.assigneeId ?? null)
    || fields.dueOn !== (plan?.dueOn ?? null) || fields.publishOn !== (plan?.publishOn ?? null);
  function close() {
    if (!busy && (!changed || window.confirm('Discard the unsaved plan?'))) onClose();
  }
  async function save() {
    lock(true);
    report('');
    try {
      const response = await apiFetch<{ plan: EditorialPlan }>(`/api/projects/${projectId}/content/${doc.id}/plan`, {
        method: 'PATCH', body: JSON.stringify({ ...fields, expectedVersion: doc.version, expectedPlanVersion: plan?.version ?? 0 }),
      });
      onSave(response.plan);
    } catch (err) {
      report(err instanceof Error ? err.message : 'Unable to save. Review the dates and retry.');
    } finally { lock(false); }
  }
  return <Drawer isOpen onOpenChange={open => { if (!open) close(); }} width="28rem"
    label="Editorial plan" experimental={{ isFullWidthOnMobile: true }}>
    <Layout header={<DrawerHeader title="Editorial plan" onOpenChange={close} />} content={<LayoutContent padding={5}>
      <Stack gap={4}>
        <Text weight="medium" wordBreak="break-word">{doc.title} · v{doc.version}</Text>
        <Text size="sm" color="secondary">Dates are in UTC. Publishing still requires approval and a separate action.</Text>
        <Selector label="Assigned editor" value={fields.assigneeId} hasClear hasSearch isDisabled={busy}
          placeholder="Unassigned" onChange={assigneeId => set({ ...fields, assigneeId })}
          options={team.editors.map(m => ({ value: m.userId, label: m.name }))} />
        <DateInput label="Review deadline" hasClear weekStartsOn="mon" isDisabled={busy}
          value={fields.dueOn as ISODateString || undefined} onEntryErrorChange={err => setBadDue(!!err)}
          onChange={value => set({ ...fields, dueOn: value || null })} />
        <DateInput label="Planned publication" hasClear weekStartsOn="mon" isDisabled={busy}
          value={fields.publishOn as ISODateString || undefined} onEntryErrorChange={err => setBadPublish(!!err)}
          onChange={value => set({ ...fields, publishOn: value || null })} />
        {reversed && <Text size="sm">Choose a publication date on or after the review deadline.</Text>}
        {error && <Banner status="error" title="Plan unchanged" description={error} />}
        <Stack direction="horizontal" justify="end" gap={2}>
          <Button label="Cancel" variant="ghost" isDisabled={busy} onClick={close} />
          <Button label="Save plan" variant="primary" isDisabled={!changed || busy || !!reversed || badDue || badPublish}
            onClick={() => void save()} />
        </Stack>
      </Stack>
    </LayoutContent>} />
  </Drawer>;
}

export function EditorialCalendar({ docs, team, locked, open, plan }: {
  docs: Doc[]; team: Editors; locked: boolean; open: (doc: Doc) => void; plan: (doc: Doc) => void;
}) {
  const { route, filter } = useNavigation();
  const { q, owner, segment, page } = route.filters;
  const change = (fields: Record<string, string>) => filter({ page: '', ...fields });
  const narrow = useMedia('(max-width: 67rem)');
  const today = new Date().toISOString().slice(0, 10);
  const rows = docs.map(doc => {
    const schedule = getPlan(doc);
    const late = !!schedule?.dueOn && schedule.dueOn < today && doc.status === 'draft';
    return { doc, schedule, late, ownerId: schedule?.assigneeId || 'unassigned',
      date: schedule?.dueOn || schedule?.publishOn || '9999-12-31' };
  });
  const matches = rows.filter(({ doc, schedule, late, ownerId }) => {
    if (q && ![doc.title, doc.targetQuery, doc.targetUrl].join(' ').toLowerCase().includes(String(q).trim().toLowerCase())) return false;
    if (owner && owner !== 'all' && owner !== ownerId) return false;
    if (segment === 'late') return late;
    if (segment === 'pending') return doc.status === 'pending_approval';
    if (segment === 'undated') return !schedule?.dueOn && !schedule?.publishOn;
    if (segment === 'next') return !!schedule?.publishOn && schedule.publishOn >= today && doc.status !== 'published';
    return true;
  }).sort((a, b) => a.date.localeCompare(b.date) || a.doc.title.localeCompare(b.doc.title));
  const pages = Math.max(1, Math.ceil(matches.length / 15));
  const current = Math.max(1, Math.min(pages, Math.floor(Number(page)) || 1));
  type Row = typeof rows[number];
  const dates = (row: Row) => <Stack gap={0.5}>
    <Text size="sm" weight={row.late ? 'semibold' : 'normal'} hasTabularNumbers>
      {printDate(row.schedule?.dueOn)}
    </Text>
    {row.late && <Text size="xsm" weight="medium">Overdue</Text>}
  </Stack>;
  const columns: TableColumn<Row>[] = [
    { key: 'title', header: 'Document', width: proportional(2), renderCell: row =>
      <Stack gap={1}>
        <Text size="sm" weight="medium" wordBreak="break-word">{row.doc.title}</Text>
        <Text size="xsm" color="secondary">v{row.doc.version} · {row.doc.status.replaceAll('_', ' ')}</Text>
        {narrow && <>
          <Text size="sm" wordBreak="break-word">{person(team, row.schedule?.assigneeId)} · Review</Text>
          {dates(row)}
          <Text size="sm" color="secondary">Publication · {printDate(row.schedule?.publishOn)}</Text>
        </>}
      </Stack> },
    { key: 'owner', header: 'Editor', width: proportional(1), renderCell: row =>
      <Text size="sm" wordBreak="break-word">{person(team, row.schedule?.assigneeId)}</Text> },
    { key: 'due', header: 'Review by', width: pixel(130), renderCell: dates },
    { key: 'release', header: 'Planned publication', width: pixel(156), renderCell: row =>
      <Text size="sm" hasTabularNumbers>{printDate(row.schedule?.publishOn)}</Text> },
    { key: 'action', header: 'Actions', width: pixel(narrow ? 94 : 160), renderCell: row =>
      <Stack direction={narrow ? 'vertical' : 'horizontal'} gap={1}>
        <Button label="Open" aria-label={'Open ' + row.doc.title} size="sm" variant="secondary"
          isDisabled={locked} onClick={() => open(row.doc)} />
        {team.canWrite && <Button label="Plan" aria-label={'Plan ' + row.doc.title} size="sm" variant="ghost"
          isDisabled={locked} onClick={() => plan(row.doc)} />}
      </Stack> },
  ];
  return <Stack gap={3}>
    <Grid columns={{ minWidth: 195, max: 3 }} gap={2}>
      <TextInput label="Find a document" type="search" size="sm" hasClear value={String(q || '')}
        placeholder="Title, query or URL" onChange={value => change({ q: value.slice(0, 160) })} />
      <Selector label="Editor" size="sm" value={String(owner || 'all')} onChange={v => change({ owner: v || '' })}
        options={[{ value: 'all', label: 'All editors' }, { value: 'unassigned', label: 'Unassigned' },
          ...team.editors.map(m => ({ value: m.userId, label: m.name }))]} />
      <Selector label="Schedule" size="sm" value={String(segment || 'all')} onChange={v => change({ segment: v || '' })}
        options={[{ value: 'all', label: 'All documents' }, { value: 'late', label: 'Overdue drafts' },
          { value: 'pending', label: 'Waiting for approval' }, { value: 'next', label: 'Upcoming publication' },
          { value: 'undated', label: 'Unscheduled' }]} />
    </Grid>
    <Text size="sm" color="secondary">{matches.length} of {docs.length} documents · Earliest deadline first · UTC</Text>
    <Table columns={narrow ? columns.filter(col => ['title', 'action'].includes(col.key)) : columns}
      idKey={row => row.doc.id} data={matches.slice((current - 1) * 15, current * 15)} hasHover density="compact"
      emptyState={<EmptyState isCompact title={docs.length ? 'No documents match these filters' : 'Create a draft to start your calendar'} />} />
    {pages > 1 && <Stack direction="horizontal" justify="end" align="center" gap={2}>
      <Button label="Previous" size="sm" isDisabled={current === 1} onClick={() => change({ page: String(current - 1) })} />
      <Text size="sm">{current} / {pages}</Text>
      <Button label="Next" size="sm" isDisabled={current === pages} onClick={() => change({ page: String(current + 1) })} />
    </Stack>}
    <Text size="sm" color="secondary">Planning a date leaves publication under manual control. Check the approved version before publishing.</Text>
  </Stack>;
}
