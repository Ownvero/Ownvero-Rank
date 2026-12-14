import { useEffect, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Grid } from '@astryxdesign/core/Grid';
import { Link } from '@astryxdesign/core/Link';
import { Selector } from '@astryxdesign/core/Selector';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { Stack } from '@astryxdesign/core/Stack';
import { Table, proportional, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { apiFetch, type ProjectRecord } from '../api.js';
import { dateLabel } from '../evidence.js';
import { routeQuery, useMedia, useNavigation } from '../navigation.js';
import type { SearchPerformanceSummary } from './SearchPerformance.js';

type RecordSummary = Pick<SearchPerformanceSummary, 'current' | 'previous' | 'comparable'> & { projectId: string };
type Row = RecordSummary & { project: ProjectRecord; level: number | null; delta: number | null };
const options = [
  { value: 'clicks', label: 'Clicks' }, { value: 'impressions', label: 'Impressions' },
  { value: 'ctr', label: 'CTR' }, { value: 'position', label: 'Average position' },
] as const;
const sorting = [
  { value: 'level', label: 'Best result' }, { value: 'losses', label: 'Biggest declines' },
  { value: 'gains', label: 'Biggest gains' }, { value: 'recent', label: 'Newest data' },
];

export function SearchPortfolio({ projects }: { projects: ProjectRecord[] }) {
  const { route, filter, go } = useNavigation();
  const { range, filters } = route;
  const small = useMedia('(max-width: 58rem)');
  const term = String(filters.q ?? '');
  const metric = options.find(o => o.value === filters.chart) ?? options[0];
  const order = sorting.find(o => o.value === filters.sort)?.value ?? 'level';
  const [results, setResults] = useState<RecordSummary[]>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setFailed(false);
    setResults(undefined);
    apiFetch<{ projects: RecordSummary[] }>('/api/portfolio/search?range=' + range, { signal: abort.signal })
      .then(response => { if (!abort.signal.aborted) setResults(response.projects); })
      .catch(() => { if (!abort.signal.aborted) setFailed(true); });
    return () => abort.abort();
  }, [range, retry, projects]);

  if (failed) return <Banner status="error" title="Organic search unavailable" endContent={
    <Button label="Retry" size="sm" onClick={() => setRetry(n => n + 1)} />} />;
  if (!results) return <Skeleton height={140} />;
  const key = metric.value;
  const format = (value: number | null, delta = false) => {
    if (value == null) return '—';
    const shown = key === 'ctr' ? value * 100 : value;
    const units = key === 'ctr' ? delta ? ' pp' : '%' : '';
    return shown.toLocaleString('en-GB', { maximumFractionDigits: 2, signDisplay: delta ? 'exceptZero' : 'auto' }) + units;
  };
  const byId = new Map(projects.map(project => [project.id, project]));
  const matching = results.flatMap(item => {
    const project = byId.get(item.projectId);
    if (!project || !(project.name + ' ' + project.primaryDomain).toLowerCase().includes(term.trim().toLowerCase())) return [];
    const level = item.current?.[key] ?? null;
    const delta = item.comparable && level !== null && item.previous ? level - item.previous[key] : null;
    return [{ ...item, project, level, delta }];
  });
  function score(row: Row) {
    const direction = key === 'position' ? -1 : 1;
    if (order === 'recent') return row.current ? Date.parse(row.current.to) : -Infinity;
    if (order === 'level') return row.level == null ? -Infinity : row.level * direction;
    return row.delta == null ? -Infinity : row.delta * direction * (order === 'losses' ? -1 : 1);
  }
  matching.sort((a, b) => score(b) - score(a) || a.project.name.localeCompare(b.project.name));
  const target = { tab: 'performance', period: range };
  const cols: TableColumn<Row>[] = [
    { key: 'project', header: 'Project', width: proportional(2), renderCell: r => <Stack gap={1}>
      <Link href={routeQuery({ ...route, project: r.projectId, section: 'research', filters: target })}
        onClick={e => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); go('research', target, r.projectId); }}
        size="sm" weight="semibold"><Text size="sm" wordBreak="break-word" color="inherit">{r.project.name}</Text></Link>
      <Text size="xsm" color="secondary" wordBreak="break-all">{r.project.primaryDomain}</Text>
      {small && <Text size="xsm" color="secondary">{r.current ? dateLabel(r.current.to) + ' · ' + r.current.observedDays + '/' + r.current.days + ' days' : 'No import'}</Text>}
    </Stack> },
    { key: 'dates', header: 'Latest date', renderCell: r => <Text size="sm">{r.current ? dateLabel(r.current.to) : 'No import'}</Text> },
    { key: 'coverage', header: 'Days', align: 'end', renderCell: r => <Text size="sm" hasTabularNumbers>{r.current ? r.current.observedDays + ' / ' + r.current.days : '—'}</Text> },
    { key: 'level', header: metric.label, align: 'end', renderCell: r => <Stack align="end" gap={1}>
      <Text size="sm" weight="medium" hasTabularNumbers>{format(r.level)}</Text>
      {small && r.delta != null && <Text size="xsm" color="secondary" hasTabularNumbers>{format(r.delta, true)} vs prior</Text>}
    </Stack> },
    { key: 'prior', header: 'Previous', align: 'end', renderCell: r => <Text size="sm" hasTabularNumbers>{format(r.comparable ? r.previous![key] : null)}</Text> },
    { key: 'change', header: 'Change', align: 'end', renderCell: r => <Text size="sm" hasTabularNumbers>{format(r.delta, true)}</Text> },
  ];
  return <Stack gap={3}>
    <Grid columns={{ minWidth: 164, max: 3 }} gap={2}>
      <TextInput type="search" size="sm" label="Filter projects" hasClear value={term} onChange={v => filter({ q: v.slice(0, 160) })} />
      <Selector size="sm" label="Search metric" options={[...options]} value={key} onChange={v => filter({ chart: v })} />
      <Selector size="sm" label="Sort projects" options={sorting} value={order} onChange={v => filter({ sort: v })} />
    </Grid>
    <Stack gap={1}>
      <Text weight="medium" size="sm">{matching.length} {matching.length === 1 ? 'project' : 'projects'} in view · {matching.filter(r => r.comparable).length} with comparisons</Text>
      <Text size="sm" color="secondary">Each project ends on its last imported Search Console date. Changes require every day in both periods. Open a project to inspect its imported rows.{key === 'position' ? ' Lower positions are better.' : ''}</Text>
    </Stack>
    <Stack isScrollable>
      <Table density="compact" data={matching} columns={cols.filter(c => !small || ['project', 'level'].includes(c.key))}
        idKey="projectId" hasHover emptyState={<EmptyState title="No matching projects" description="Try a different name or domain." />} />
    </Stack>
  </Stack>;
}
