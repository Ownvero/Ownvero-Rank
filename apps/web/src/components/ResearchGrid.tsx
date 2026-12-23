import { useEffect, useState } from 'react';
import { Columns3, Download, Search } from 'lucide-react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxList, CheckboxListItem } from '@astryxdesign/core/CheckboxList';
import { Divider } from '@astryxdesign/core/Divider';
import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Grid } from '@astryxdesign/core/Grid';
import { useMediaQuery } from '@astryxdesign/core/hooks';
import { Icon } from '@astryxdesign/core/Icon';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';
import { Selector } from '@astryxdesign/core/Selector';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { Stack } from '@astryxdesign/core/Stack';
import { Link } from '@astryxdesign/core/Link';
import { Table, proportional, useTableSelection, useTableSelectionState, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { apiFetch, type OverviewResponse } from '../api.js';
import { OriginToken } from './RankPrimitives.js';

type Row = OverviewResponse['keywords'][number] & { source: string | null; updatedAt: string; cpcCurrency: string | null };
type Result = { rows: Row[]; total: number; size: number; page: number; canEdit: boolean };
type Detail = { keyword: Row; snapshots: Array<{
  id: string; rank: number | null; engine: string; rankedUrl: string | null; dataOrigin: string;
  observedAt: string; serpFeatures: string[];
}> };
type Props = {
  data: OverviewResponse;
  filters: Record<string, unknown>;
  onChange: (patch: Record<string, string>) => void;
  onRefresh: () => Promise<void>;
  onSerp: (term: string) => void;
};

const menus = {
  intent: { label: 'Intent', options: {
    all: 'All intents', informational: 'Informational', commercial: 'Commercial', transactional: 'Transactional', navigational: 'Navigational',
  } },
  origin: { label: 'Origin', options: {
    all: 'All origins', imported: 'Imported', live_observed: 'Live', provider_estimate: 'Provider estimate',
    derived: 'Derived', demo_seed: 'Demo data', simulated: 'Simulated',
  } },
  movement: { label: 'Rank signal', options: {
    all: 'All ranks', quick: 'Quick wins', rising: 'Improving', declining: 'Declining', unknown: 'Unknown rank',
  } },
  sort: { label: 'Sort by', options: {
    volume_desc: 'Highest volume', rank_asc: 'Best rank', kd_asc: 'Lowest difficulty', term: 'Keyword A–Z', updated: 'Recently updated',
  } },
};

const displayNumber = (value: number | null) => value == null ? '—' : value.toLocaleString('en-GB');
const position = (value: number | null) => value == null ? '—' : '#' + value;
function movement(row: Row) {
  if (row.previousRank == null || row.currentRank == null || row.previousRank <= 0 || row.currentRank <= 0) return '—';
  const gain = row.previousRank - row.currentRank;
  return gain > 0 ? '+' + gain : String(gain);
}
function cpc(row: Row) {
  if (row.cpcPence == null) return '—';
  return (row.cpcCurrency ?? 'Currency unknown') + ' ' + (row.cpcPence / 100).toFixed(2);
}

const labels = {
  cluster: 'Topic', intent: 'Intent', volume: 'Volume', difficulty: 'Difficulty', cpc: 'CPC',
  rank: 'Rank', change: 'Change', overview: 'AI Overview', origin: 'Origin', updated: 'Updated',
};
const values: Record<keyof typeof labels, (row: Row) => string> = {
  cluster: row => row.cluster, intent: row => row.intent,
  volume: row => displayNumber(row.monthlyVolume), difficulty: row => displayNumber(row.difficulty), cpc,
  rank: row => position(row.currentRank), change: movement, overview: row => row.aiOverviewPresent ? 'Detected' : '—',
  origin: row => row.dataOrigin.replaceAll('_', ' '), updated: row => new Date(row.updatedAt).toLocaleDateString('en-GB'),
};
const fields = Object.keys(labels) as (keyof typeof labels)[];
const columns: TableColumn<Row>[] = fields.map(key => ({
  key, header: labels[key], align: ['volume', 'difficulty', 'rank', 'change', 'cpc'].includes(key) ? 'end' : 'start',
  renderCell: row => key === 'origin' ? <OriginToken origin={row.dataOrigin} /> :
    <Text size="sm" hasTabularNumbers wordBreak="break-word">{values[key](row)}</Text>,
}));

function Evidence({ detail, onSerp }: { detail: Detail; onSerp: Props['onSerp'] }) {
  const { keyword: row, snapshots } = detail;
  return (
    <Stack gap={4}>
      <Text weight="semibold" size="lg" wordBreak="break-word">{row.term}</Text>
      <Stack direction="horizontal" gap={2} wrap="wrap" align="center">
        <OriginToken origin={row.dataOrigin} />
        <Text size="sm" color="secondary">{row.market} · {row.source?.replaceAll('_', ' ') ?? 'Source unavailable'}</Text>
      </Stack>
      <Grid columns={{ minWidth: 120, max: 2 }} gap={3}>
        {fields.filter(key => key !== 'origin').map(key => (
          <Stack gap={0.5} key={key}>
            <Text size="xsm" color="secondary">{labels[key]}</Text>
            <Text size="sm" hasTabularNumbers wordBreak="break-word">{values[key](row)}</Text>
          </Stack>
        ))}
        <Stack gap={0.5}>
          <Text size="xsm" color="secondary">Prior rank</Text>
          <Text size="sm" hasTabularNumbers>{position(row.previousRank)}</Text>
        </Stack>
      </Grid>
      <Text size="sm" color="secondary">Rank change compares the two stored keyword positions. A positive value means a higher position.</Text>
      {row.targetUrl && <Text type="code" size="sm" wordBreak="break-all">{row.targetUrl}</Text>}
      <Divider />
      <Text weight="medium">Latest SERP captures</Text>
      {!snapshots.length && <Text color="secondary" size="sm">No matching captures for this phrase and market.</Text>}
      {snapshots.map((s, index) => {
        // A stored import and a live SERP are distinct series. Match on engine and provenance as well as market.
        const prior = snapshots.slice(index + 1).find(item => item.engine === s.engine &&
          item.dataOrigin === s.dataOrigin && item.observedAt < s.observedAt);
        const change = prior?.rank && s.rank ? prior.rank - s.rank : null;
        return (
          <Stack key={s.id} gap={1}>
            <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
              <Text size="sm" weight="medium">{s.engine.replaceAll('_', ' ')} · {position(s.rank)}</Text>
              <OriginToken origin={s.dataOrigin} />
            </Stack>
            <Text size="xsm" color="secondary">{new Date(s.observedAt).toLocaleString('en-GB')}</Text>
            {change != null && prior && (
              <Text size="sm" hasTabularNumbers>
                {change === 0 ? 'Unchanged' : (change > 0 ? 'Up ' : 'Down ') + Math.abs(change)}
                {' since '}{new Date(prior.observedAt).toLocaleString('en-GB')}
              </Text>
            )}
            {s.rankedUrl && <Text type="code" size="xsm" wordBreak="break-all">{s.rankedUrl}</Text>}
            {s.serpFeatures.length > 0 && <Text size="sm">{s.serpFeatures.join(', ')}</Text>}
          </Stack>
        );
      })}
      <Button label="Review SERP" variant="primary" onClick={() => onSerp(row.term)} />
    </Stack>
  );
}

export function ResearchGrid({ data, filters, onChange, onRefresh, onSerp }: Props) {
  const small = useMediaQuery('(max-width: 48rem)');
  const base = '/api/projects/' + encodeURIComponent(data.project.id) + '/research';
  const q = typeof filters.q === 'string' ? filters.q.slice(0, 200) : '';
  const menuValues: Record<string, string> = {};
  for (const [key, menu] of Object.entries(menus)) {
    const value = filters[key];
    menuValues[key] = typeof value === 'string' && Object.hasOwn(menu.options, value) ? value : Object.keys(menu.options)[0]!;
  }
  const pageValue = Number(filters.page);
  const page = Number.isSafeInteger(pageValue) && pageValue > 0 && pageValue <= 10_000_000 ? pageValue : 1;
  const query = { q, ...menuValues };
  const queryKey = JSON.stringify(query);
  const body = JSON.stringify({ ...query, page });
  const id = typeof filters.keywordId === 'string' && /^[a-z0-9_-]{1,128}$/i.test(filters.keywordId) ? filters.keywordId : '';
  const defaults = small ? 'rank,change' : 'cluster,intent,volume,difficulty,rank,change,origin';
  const visible = (typeof filters.columns === 'string' && filters.columns ? filters.columns : defaults).split(',');
  const [result, setResult] = useState<Result | null>(null);
  const [selected, setSelected] = useState(new Set<string>());
  const [cluster, setCluster] = useState('');
  const [editingColumns, setEditingColumns] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [issue, setIssue] = useState('');
  const [detailIssue, setDetailIssue] = useState('');
  const [action, setAction] = useState('');
  const [feedback, setFeedback] = useState<{ status: 'error' | 'success'; text: string } | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => { setSelected(new Set()); setFeedback(null); }, [base, queryKey]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setIssue('');
    setResult(null);
    const timer = window.setTimeout(() => {
      apiFetch<Result>(base + '/grid', { method: 'POST', body, signal })
        .then(value => { if (!signal.aborted) setResult(value); })
        .catch(err => { if (!signal.aborted) setIssue(err.message); });
    }, 175);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [base, body, data.keywords, retry]);

  useEffect(() => {
    setDetail(null);
    setDetailIssue('');
    if (!id) return;
    const controller = new AbortController();
    const { signal } = controller;
    apiFetch<Detail>(base + '/grid/' + encodeURIComponent(id), { signal })
      .then(value => { if (!signal.aborted) setDetail(value); })
      .catch(err => { if (!signal.aborted) setDetailIssue(err.message); });
    return () => controller.abort();
  }, [base, id, data.keywords]);

  const rows = result?.rows ?? [];
  const { selectionConfig } = useTableSelectionState({ data: rows, idKey: 'id', selectedKeys: selected, setSelectedKeys: setSelected });
  const selection = useTableSelection({ ...selectionConfig, getRowLabel: row => row.term });
  const term: TableColumn<Row> = {
    key: 'term', header: 'Keyword', width: proportional(2.4, { minWidth: small ? 156 : 210 }),
    renderCell: row => {
      const query = new URLSearchParams(location.search);
      query.set('keywordId', row.id);
      return <Link href={'?' + query.toString()} size="sm" weight="medium"
        onClick={event => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          event.preventDefault(); onChange({ keywordId: row.id });
        }}>{row.term}</Link>;
    },
  };
  function update(patch: Record<string, string>) { onChange({ page: '1', ...patch }); }

  async function download(onlySelection: boolean) {
    setAction(onlySelection ? 'selection' : 'export');
    setFeedback(null);
    try {
      const res = await fetch(base + '/export', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'x-requested-with': 'ownvero-rank', 'x-ownvero-rank-tenant': data.project.tenantId },
        body: JSON.stringify({ ...query, ids: onlySelection ? [...selected] : undefined }),
      });
      if (!res.ok || !res.headers.get('content-type')?.startsWith('text/csv')) throw new Error('Unable to download CSV (' + res.status + ').');
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = data.project.slug + (onlySelection ? '-selection.csv' : '-keywords.csv');
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setFeedback({ status: 'error', text: err instanceof Error ? err.message : 'Download failed.' });
    } finally { setAction(''); }
  }

  async function assign() {
    setAction('assign');
    setFeedback(null);
    try {
      const result = await apiFetch<{ updated: number }>(base + '/cluster', {
        method: 'PATCH', body: JSON.stringify({ ids: [...selected], cluster: cluster.trim() }),
      });
      setSelected(new Set());
      setFeedback({ status: 'success', text: 'Moved ' + result.updated + ' to ' + cluster.trim() + '.' });
      setCluster('');
      await onRefresh();
    } catch (err) {
      setFeedback({ status: 'error', text: err instanceof Error ? err.message : 'Update failed.' });
    } finally { setAction(''); }
  }

  const totalPages = result ? Math.ceil(result.total / result.size) : 0;
  const busy = Boolean(action);
  return (
    <Stack gap={3}>
      <Stack direction="horizontal" align="center" justify="between" wrap="wrap" gap={2}>
        <Text as="h2" type="large" size="base" weight="semibold" hasTabularNumbers>
          Tracked keywords · {displayNumber(data.kpis.keywordCount)}
        </Text>
        <Stack direction="horizontal" align="center" gap={1} wrap="wrap">
          <Button label="Columns" variant="ghost" size="sm" icon={<Icon icon={Columns3} size="sm" />} onClick={() => setEditingColumns(true)} />
          <Button label="Export CSV" size="sm" icon={<Icon icon={Download} size="sm" />} tooltip="All matching keywords, all columns"
            isLoading={action === 'export'} isDisabled={busy || !result?.total} onClick={() => void download(false)} />
        </Stack>
      </Stack>

      <Grid columns={{ minWidth: 144, max: 5 }} gap={2} align="end">
        <TextInput label="Filter keywords" size="sm" value={q} type="search" hasClear
          startIcon={<Icon icon={Search} size="sm" />} placeholder="Term, topic or URL" onChange={value => update({ q: value.slice(0, 200) })} />
        {Object.entries(menus).map(([key, menu]) => (
          <Selector key={key} label={menu.label} size="sm" value={menuValues[key]} presentation="adaptive"
            options={Object.entries(menu.options).map(([value, label]) => ({ value, label }))}
            onChange={value => { if (value) update({ [key]: value }); }} />
        ))}
      </Grid>

      <Stack direction="horizontal" align="center" justify="between" gap={2} wrap="wrap">
        <Text color="secondary" size="sm" hasTabularNumbers>
          {result ? displayNumber(result.total) + ' matching' : issue ? 'Results unavailable' : 'Filtering…'}
          {' · '}{menuValues.movement === 'quick' ? 'Quick wins require rank 4–10 and positive volume.' : '— means no recorded value.'}
        </Text>
        {(q || Object.values(menuValues).some(value => !['all', 'volume_desc'].includes(value))) &&
          <Button label="Reset filters" variant="ghost" size="sm" onClick={() => update({ q: '', origin: 'all', movement: 'all', intent: 'all', sort: 'volume_desc' })} />}
      </Stack>

      {selected.size > 0 && (
        <Stack direction="horizontal" align="center" gap={2} wrap="wrap">
          <Text weight="medium" size="sm">{selected.size} selected</Text>
          <Button label="Clear" size="sm" variant="ghost" onClick={() => setSelected(new Set())} />
          <Button label="Export selection" size="sm" isLoading={action === 'selection'}
            isDisabled={busy || selected.size > 250} onClick={() => void download(true)} />
          {result?.canEdit && <>
            <TextInput label="New topic cluster" isLabelHidden placeholder="New topic cluster" size="sm" value={cluster} onChange={v => setCluster(v.slice(0, 120))} />
            <Button label="Move to cluster" size="sm" isLoading={action === 'assign'}
              isDisabled={busy || !cluster.trim() || selected.size > 250} onClick={() => void assign()} />
          </>}
          {selected.size > 250 && <Text size="sm">Select up to 250 for a bulk action, or use Export CSV for all matches.</Text>}
        </Stack>
      )}

      {feedback && <Banner status={feedback.status} title={feedback.text} />}
      {issue ? <Banner status="error" title="Unable to load keywords" description={issue}
        endContent={<Button label="Retry" size="sm" onClick={() => setRetry(v => v + 1)} />} />
        : !result ? <Skeleton height={120} />
        : <Stack isScrollable paddingInline={2}>
            <Table columns={[term, ...columns.filter(col => visible.includes(col.key))]} data={rows} idKey="id"
              plugins={{ selection }} density="compact" hasHover rowCount={result.total} rowIndexStart={(result.page - 1) * result.size + 1}
              emptyState={<EmptyState title="No matching keywords" description="Change filters, add a phrase or import a CSV." />} />
          </Stack>}

      {result && totalPages > 1 && (
        <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
          <Text size="sm" color="secondary" hasTabularNumbers>Page {result.page} of {totalPages.toLocaleString('en-GB')}</Text>
          <Stack direction="horizontal" gap={2}>
            <Button label="Previous" size="sm" isDisabled={result.page <= 1} onClick={() => update({ page: String(result.page - 1) })} />
            <Button label="Next" size="sm" isDisabled={result.page >= totalPages} onClick={() => update({ page: String(result.page + 1) })} />
          </Stack>
        </Stack>
      )}

      <Drawer isOpen={editingColumns} onOpenChange={setEditingColumns} label="Visible columns">
        <Layout header={<DrawerHeader title="Visible columns" onOpenChange={setEditingColumns} />}
          content={<LayoutContent><Stack gap={4}>
            <CheckboxList label="Columns" isLabelHidden value={visible.filter(v => v !== 'none')}
              onChange={keys => onChange({ columns: keys.join(',') || 'none' })}>
              {fields.map(key => <CheckboxListItem key={key} label={labels[key]} value={key} />)}
            </CheckboxList>
            <Button label="Restore defaults" onClick={() => onChange({ columns: '' })} />
            <Button label="Done" variant="primary" onClick={() => setEditingColumns(false)} />
          </Stack></LayoutContent>} />
      </Drawer>
      <Drawer isOpen={Boolean(id)} onOpenChange={() => onChange({ keywordId: '' })} label="Keyword evidence">
        <Layout header={<DrawerHeader title="Keyword evidence" onOpenChange={() => onChange({ keywordId: '' })} />}
          content={<LayoutContent>
            {detailIssue ? <Banner status="error" title={detailIssue} /> : detail ? <Evidence detail={detail} onSerp={onSerp} /> : <Skeleton height={120} />}
          </LayoutContent>} />
      </Drawer>
    </Stack>
  );
}
