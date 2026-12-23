import { useEffect, useState } from 'react';
import { Search, Upload, ScanSearch } from 'lucide-react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Divider } from '@astryxdesign/core/Divider';
import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { FileInput } from '@astryxdesign/core/FileInput';
import { Grid } from '@astryxdesign/core/Grid';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';
import { Link } from '@astryxdesign/core/Link';
import { Selector } from '@astryxdesign/core/Selector';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { Stack } from '@astryxdesign/core/Stack';
import { Table, proportional, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import type { ClickChange, WeeklyClickOutlook, WindowKey } from '@ownvero-rank/contracts';
import { apiFetch, type ProjectRecord } from '../api.js';
import { WeeklyOutlook } from './WeeklyOutlook.js';
import { routeQuery, useMedia, useNavigation, validRange } from '../navigation.js';

type Metrics = { clicks: number; impressions: number; ctr: number; position: number };
type Daily = { date: string; clicks: number; impressions: number };
type Period = Metrics & { from: string; to: string; days: number; observedDays: number };
export type SearchPerformanceSummary = {
  source: 'gsc_csv'; dataOrigin: 'imported'; latestDate: string | null; lastImportedAt: string | null;
  current: Period | null; previous: Period | null; comparable: boolean;
  change: ClickChange | null; outlook?: WeeklyClickOutlook;
  trend: (Daily & { prior: Daily | null })[];
};
type Row = Metrics & {
  label: string; observedDays: number; sharedDays: number | null; prior: Metrics | null;
  pageKey: string | null; change: ClickChange | null;
  baseline: { from: string; to: string; clicks: number } | null;
};
type Paged = { size: number; page: number; total: number };
type Results = Paged & { canImport: boolean; rows: Row[]; summary: SearchPerformanceSummary };
type Evidence = Paged & { rows: {
  date: string; query: string; page: string; page_key: string; clicks: number; impressions: number; position: number; imported_at: string;
}[] };
type Props = { project: ProjectRecord; filters: Record<string, unknown>; onChange: (patch: Record<string, string>) => void };
const headings = 'date,query,page,clicks,impressions,position';
const periods = [
  { value: '7d', label: '7 days' }, { value: '30d', label: '30 days' },
  { value: '90d', label: '90 days' }, { value: 'all', label: 'All dates' },
];
const focuses = [
  { value: 'clicks', label: 'Most clicks' }, { value: 'declines', label: 'Biggest declines' },
  { value: 'gains', label: 'Biggest gains' }, { value: 'decay', label: 'Sustained declines' },
  { value: 'ctr', label: 'CTR opportunities' }, { value: 'overlap', label: 'Page overlap' },
];
const number = (value: number) => value.toLocaleString('en-GB');
const rate = (value: number) => (100 * value).toFixed(2) + '%';
const delta = (value: number) => (value > 0 ? '+' : '') + number(value).replace('-', '−');
const date = (value: string) => new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const periodLabel = (p: Period) => p.from + ' – ' + p.to;
const message = (err: unknown) => err instanceof Error ? err.message : 'Request failed. Try again.';
const metrics = [
  { key: 'clicks', label: 'Clicks', format: number }, { key: 'impressions', label: 'Impressions', format: number },
  { key: 'ctr', label: 'CTR', format: rate }, { key: 'position', label: 'Avg. position', format: (v: number) => v.toFixed(1) },
] as const;

function ClickBreakdown({ change }: { change: ClickChange }) {
  return <Stack direction="horizontal" wrap="wrap" gap={2} align="center">
    <Text size="sm" weight="semibold" hasTabularNumbers>{delta(change.net)} clicks</Text>
    <Text size="sm" color="secondary" hasTabularNumbers>{delta(change.fromImpressions)} from impressions · {delta(change.fromCtr)} from CTR</Text>
  </Stack>;
}

function Summary({ summary, openOutlook }: { summary: SearchPerformanceSummary; openOutlook: () => void }) {
  const [metric, setMetric] = useState<'clicks' | 'impressions'>('clicks');
  const compact = useMedia('(max-width: 54rem)');
  const current = summary.current!;
  const prior = summary.previous;
  const days = Math.min(current.days, 90);
  const lookup = new Map(summary.trend.map(d => [d.date, d]));
  const series = Array.from({ length: days }, (_, i) => {
    const day = new Date(Date.parse(current.to) - (days - i - 1) * 86400000).toISOString().slice(0, 10);
    const point = lookup.get(day);
    return { date: day, current: point?.[metric] ?? null, prior: point?.prior?.[metric] ?? null, previousDate: point?.prior?.date };
  });
  return <Stack gap={3}>
    <Grid columns={compact ? 2 : 4} gap={3}>
      {metrics.map(m => <Stack gap={1} key={m.key}>
        <Text color="secondary" size="sm">{m.label}</Text>
        <Text size="xl" weight="semibold" hasTabularNumbers>{m.format(current[m.key])}</Text>
        <Text size="xsm" color="secondary" hasTabularNumbers>
          {summary.comparable && prior ? 'Previously ' + m.format(prior[m.key]) : 'No comparison'}
        </Text>
      </Stack>)}
    </Grid>
    <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
      <Stack gap={1}>
        <Text size="sm" weight="medium" hasTabularNumbers>{periodLabel(current)} · {current.observedDays} of {current.days} dates reported</Text>
        <Text size="xsm" color="secondary">{summary.comparable && prior ? 'Compared with ' + periodLabel(prior)
          : 'Comparisons require every date in two adjacent periods.'}{current.days > 90 ? ' Chart shows the latest 90 days.' : ''}</Text>
      </Stack>
      <Selector label="Daily metric" isLabelHidden value={metric} size="sm"
        options={[{ value: 'clicks', label: 'Daily clicks' }, { value: 'impressions', label: 'Daily impressions' }]}
        onChange={v => setMetric(v === 'impressions' ? v : 'clicks')} />
    </Stack>
    <Stack height={124} width="100%">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={series} margin={{ left: 0, right: 8, top: 2, bottom: 0 }}>
          <XAxis dataKey="date" tickFormatter={date} axisLine={false} tickLine={false} minTickGap={28}
            tick={{ fontSize: 11, fill: 'var(--color-text-secondary)' }} />
          <YAxis width={40} axisLine={false} tickLine={false} allowDecimals={false}
            tickFormatter={v => Number(v).toLocaleString('en-GB', { notation: 'compact' })}
            tick={{ fontSize: 11, fill: 'var(--color-text-secondary)' }} />
          <Tooltip labelFormatter={(value, payload) => {
            const previous = payload[0]?.payload.previousDate;
            return String(value) + (previous ? ' vs ' + previous : '');
          }} cursor={{ fill: 'var(--color-background-muted)' }} filterNull={false}
            contentStyle={{ background: 'var(--color-background-popover)', borderColor: 'var(--color-border)' }}
            formatter={(value: number) => value == null ? 'Unreported' : number(value)} />
          {summary.comparable && <Bar name={'Prior ' + metric} dataKey="prior" fill="var(--color-text-secondary)" fillOpacity={0.55}
            isAnimationActive={false} maxBarSize={32} radius={2} />}
          <Bar name={'Current ' + metric} dataKey="current" fill="var(--color-text-accent)" isAnimationActive={false} maxBarSize={32} radius={2} />
        </BarChart>
      </ResponsiveContainer>
    </Stack>
    <Stack direction="horizontal" wrap="wrap" justify="between" align="center" gap={2}>
      <Stack gap={1}>
        {summary.change && <ClickBreakdown change={summary.change} />}
        <Text size="xsm" color="secondary">{summary.comparable ? 'Grey bars show the prior period. ' : 'Missing dates stay blank. '}
          Imported pairs can differ from property totals.</Text>
      </Stack>
      <Button label="Weekly outlook" size="sm" onClick={openOutlook} />
    </Stack>
  </Stack>;
}

function Pager({ data, onPage }: { data: Paged; onPage: (page: number) => void }) {
  const pages = Math.ceil(data.total / data.size);
  if (pages <= 1) return null;
  return <Stack direction="horizontal" align="center" justify="between" gap={2} wrap="wrap">
    <Text size="sm" color="secondary">Page {data.page} of {number(pages)}</Text>
    <Stack direction="horizontal" gap={2}>
      <Button size="sm" label="Previous" isDisabled={data.page === 1} onClick={() => onPage(data.page - 1)} />
      <Button size="sm" label="Next" isDisabled={data.page === pages} onClick={() => onPage(data.page + 1)} />
    </Stack>
  </Stack>;
}

function Inspection({ row, range, base, from, priorFrom }: {
  row: Row; range: WindowKey; base: string; from: string; priorFrom?: string;
}) {
  const { route } = useNavigation();
  const pageLink = (pageKey: string) => routeQuery({ ...route, range, section: 'pages', filters: { source: 'imported', pageKey } });
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Evidence>();
  const [error, setError] = useState('');
  const query = row.sharedDays !== null;
  useEffect(() => {
    const abort = new AbortController();
    setData(undefined);
    setError('');
    apiFetch<Evidence>(base + '/evidence', { method: 'POST', signal: abort.signal,
      body: JSON.stringify({ range, dimension: query ? 'query' : 'page', label: row.label, page, periods: row.baseline ? 3 : 2 }) })
      .then(r => { if (!abort.signal.aborted) setData(r); })
      .catch(err => { if (!abort.signal.aborted) setError(message(err)); });
    return () => abort.abort();
  }, [base, page, range, query, row.label, row.baseline]);
  return <Stack gap={4}>
    <Text as="h3" weight="semibold" size="lg" wordBreak="break-all">{row.label}</Text>
    <Grid columns={2} gap={3}>{metrics.map(m => <Stack gap={1} key={m.key}>
      <Text size="sm" color="secondary">{m.label}</Text>
      <Text size="base" weight="medium" hasTabularNumbers>{m.format(row[m.key])}</Text>
      {row.prior && <Text size="sm" color="secondary">Prior {m.format(row.prior[m.key])}</Text>}
    </Stack>)}</Grid>
    {row.change && <Stack gap={1}>
      {row.baseline && <Text size="sm" hasTabularNumbers>Earlier · {row.baseline.from} – {row.baseline.to} · {number(row.baseline.clicks)} clicks</Text>}
      <ClickBreakdown change={row.change} />
      <Text size="sm" color="secondary">Compared with the prior period. The split averages both orders of changing impressions and CTR. It cannot identify a cause.</Text>
    </Stack>}
    {row.pageKey && <Link size="sm" weight="medium" hasUnderline href={pageLink(row.pageKey)}>Investigate this page</Link>}
    {row.sharedDays != null && row.sharedDays >= 2 &&
      <Text size="sm">Multiple pages each drew at least 10 impressions on {row.sharedDays} shared dates. Review their intent and canonical URLs before considering consolidation. Overlap alone cannot prove cannibalisation.</Text>}
    <Text size="sm" color="secondary">CTR divides clicks by impressions. Average position weights each row by impressions. Comparisons need a row on every date in both periods.</Text>
    <Divider />
    <Text size="base" weight="semibold">Imported Search Console rows{data ? ' · ' + number(data.total) : ''}</Text>
    {error ? <Banner status="error" title={error} /> : !data ? <Skeleton height={100} /> : <>
      <Pager data={data} onPage={setPage} />
      {data.rows.map((r, i) => <Stack key={i} gap={1}>
        <Text size="sm" color="secondary">{r.date} · {priorFrom && r.date < priorFrom ? 'Earlier' : r.date < from ? 'Prior' : 'Current'}</Text>
        {query ? <Link hasUnderline href={pageLink(r.page_key)}><Text size="sm" color="inherit" wordBreak="break-all">{r.page}</Text></Link>
          : <Text size="sm" weight="medium" wordBreak="break-all">{r.query}</Text>}
        <Text size="sm" hasTabularNumbers>{number(r.clicks)} {r.clicks === 1 ? 'click' : 'clicks'} · {number(r.impressions)} {r.impressions === 1 ? 'impression' : 'impressions'} · {rate(r.clicks / r.impressions)} CTR · Position {r.position}</Text>
        <Text size="xsm" color="secondary">Imported {new Date(r.imported_at).toLocaleString('en-GB')}</Text>
        <Divider />
      </Stack>)}
    </>}
  </Stack>;
}

function ImportForm({ base, project, done }: { base: string; project: ProjectRecord; done: (text: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [csv, setCsv] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit() {
    setBusy(true);
    setError('');
    try {
      const result = await apiFetch<{ written: number; unchanged: number; duplicates: number; from: string; to: string }>(base + '/import', {
        method: 'POST', body: JSON.stringify({ csv: file ? await file.text() : csv }),
      });
      done(`${number(result.written)} added or updated · ${number(result.unchanged)} unchanged · ${number(result.duplicates)} duplicates · ${result.from} – ${result.to}`);
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }
  return <Stack gap={4}>
    <Text size="base" weight="semibold" wordBreak="break-all">{project.primaryDomain}</Text>
    <Text size="sm">Request final web results from the <Link href="https://developers.google.com/webmaster-tools/v1/searchanalytics/query"
      isExternalLink referrerPolicy="no-referrer" hasUnderline>Search Analytics API</Link> grouped by date, query and page together. Leave country and device filters off.</Text>
    <Text size="sm" color="secondary">Separate Search Console summaries cannot reconstruct those rows. Fill the template with YYYY-MM-DD dates, absolute project URLs, whole counts and average position.</Text>
    <Stack gap={1}>
      <Link isStandalone size="sm" weight="medium" hasUnderline href="/templates/search-console-daily.csv"
        download="search-console-daily.csv">Download template</Link>
      <Text size="xsm" color="secondary">Headers only · UTF-8 CSV · Up to 5,000 data rows and 512 KiB per file</Text>
    </Stack>
    <FileInput label="CSV file" value={file} accept=".csv,text/csv" maxSize={524288} isDisabled={busy || Boolean(csv)}
      onChange={v => setFile(Array.isArray(v) ? v[0] ?? null : v)} />
    {!file && <TextArea label="Or paste CSV" rows={5} placeholder={headings} value={csv} onChange={setCsv} isDisabled={busy} />}
    <Text size="sm" weight="medium">Importing replaces figures for matching dates, queries and pages. Other records stay unchanged.</Text>
    {error && <Banner status="error" title="Import failed" description={error} />}
    <Button label="Import rows" variant="primary" isDisabled={busy || (!file && !csv.trim())} isLoading={busy} onClick={() => void submit()} />
  </Stack>;
}

export function SearchPerformance({ project, filters, onChange }: Props) {
  const { route } = useNavigation();
  const small = useMedia('(max-width: 68rem)');
  const base = '/api/projects/' + encodeURIComponent(project.id) + '/search-performance';
  const range = validRange(filters.period || route.range);
  const dimension = filters.dimension === 'page' ? 'page' : 'query';
  const options = focuses.filter(f => f.value !== (dimension === 'query' ? 'decay' : 'overlap'));
  const showOutlook = filters.panel === 'weekly';
  const closeOutlook = () => onChange({ panel: '' });
  const focus = options.find(f => f.value === filters.focus)?.value ?? 'clicks';
  const term = typeof filters.term === 'string' ? filters.term.slice(0, 512) : '';
  const page = Math.min(10_000_000, Math.max(1, parseInt(String(filters.offsetPage), 10) || 1));
  const body = JSON.stringify({ range, dimension, term, focus, page });
  const [result, setResult] = useState<Results>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [inspect, setInspect] = useState<Row>();
  const [showImport, setShowImport] = useState(false);
  function change(patch: Record<string, string>) { onChange({ offsetPage: '', ...patch }); }
  useEffect(() => {
    const abort = new AbortController();
    setInspect(undefined);
    setLoading(true);
    setError('');
    const timer = window.setTimeout(() => {
      apiFetch<Results>(base, { method: 'POST', signal: abort.signal, body }).then(r => {
        if (!abort.signal.aborted) { setResult(r); setLoading(false); }
      }).catch(err => { if (!abort.signal.aborted) { setError(message(err)); setLoading(false); } });
    }, term ? 220 : 0);
    return () => { abort.abort(); window.clearTimeout(timer); };
  }, [base, body, version, term, project]);
  const summary = result?.summary;
  const columns: TableColumn<Row>[] = [
    { key: 'label', header: dimension === 'query' ? 'Query' : 'Landing page', width: proportional(3, { minWidth: small ? 135 : 194 }),
      renderCell: row => <Stack gap={1}>
        <Text size="sm" weight="medium" wordBreak="break-all" maxLines={2}>{row.label}</Text>
        {row.baseline && row.prior && <Text size="xsm" color="secondary" hasTabularNumbers>{number(row.baseline.clicks)} → {number(row.prior.clicks)} → {number(row.clicks)} clicks</Text>}
      </Stack> },
    { key: 'clicks', header: 'Clicks', width: proportional(1, { minWidth: 69 }), align: 'end', renderCell: r => <Stack align="end" gap={1}>
      <Text size="sm" hasTabularNumbers>{number(r.clicks)}</Text>
      {small && r.prior && <Text size="xsm" color="secondary" hasTabularNumbers>{delta(r.clicks - r.prior.clicks)}</Text>}
    </Stack> },
    { key: 'change', header: 'Click change', align: 'end', renderCell: r => <Text size="sm" hasTabularNumbers>{r.prior ? delta(r.clicks - r.prior.clicks) : '—'}</Text> },
    { key: 'impressions', header: 'Impressions', align: 'end', renderCell: r => <Text size="sm" hasTabularNumbers>{number(r.impressions)}</Text> },
    { key: 'ctr', header: 'CTR', align: 'end', renderCell: r => <Stack gap={1} align="end">
      <Text size="sm" hasTabularNumbers>{rate(r.ctr)}</Text>
      {focus === 'ctr' && r.prior && <Text size="xsm" color="secondary" hasTabularNumbers>{((r.ctr - r.prior.ctr) * 100).toFixed(2)} pp</Text>}
    </Stack> },
    { key: 'position', header: 'Avg. position', align: 'end', renderCell: r => <Text size="sm" hasTabularNumbers>{r.position.toFixed(1)}</Text> },
    { key: 'shared', header: 'Shared days', align: 'end', renderCell: r => <Text size="sm" hasTabularNumbers>{r.sharedDays}</Text> },
    { key: 'view', header: small ? 'View' : 'Evidence', width: proportional(1, { minWidth: small ? 62 : 102 }), align: 'end',
      renderCell: row => small
        ? <IconButton label="Inspect" size="sm" variant="ghost" icon={<Icon icon={ScanSearch} size="sm" />} onClick={() => setInspect(row)} />
        : <Button size="sm" label="Inspect" variant="ghost" onClick={() => setInspect(row)} /> },
  ];
  const compare = !['clicks', 'overlap'].includes(focus);
  return <Stack gap={4}>
    <Stack direction="horizontal" justify="between" align="center" gap={2} wrap="wrap">
      <Stack gap={1}>
        <Text as="h2" size="lg" weight="semibold">Google Search Console</Text>
        <Text size="sm" color="secondary">{summary?.latestDate ? 'Imported web results through ' + summary.latestDate : 'First-party web search data'}</Text>
      </Stack>
      <Stack direction="horizontal" gap={2} wrap="wrap">
        <Selector label="Reporting period" isLabelHidden value={range} size="sm" options={periods}
          onChange={v => change({ period: validRange(v) })} />
        {result?.canImport && <Button label="Import CSV" size="sm" variant="primary" icon={<Icon icon={Upload} size="sm" />} onClick={() => setShowImport(true)} />}
      </Stack>
    </Stack>
    {notice && <Banner status="success" title="Search data imported" description={notice} />}
    {error ? <Banner status="error" title="Search performance unavailable" description={error}
      endContent={<Button size="sm" label="Retry" onClick={() => setVersion(n => n + 1)} />} />
      : !result ? <Skeleton height={200} /> : !summary?.current ?
        <EmptyState title="No daily search data" description={result.canImport
          ? 'Import dates, queries, landing pages, clicks, impressions and position. Two complete weeks unlock a 7-day comparison.'
          : 'Ask someone with research access to import daily Search Console rows for this project.'} />
      : <>
        <Summary summary={summary} openOutlook={() => onChange({ panel: 'weekly' })} />
        <Divider />
        <Grid columns={{ minWidth: 164, max: 3 }} gap={2}>
          <Selector label="Group by" size="sm" value={dimension} options={[{ value: 'query', label: 'Queries' }, { value: 'page', label: 'Landing pages' }]}
            onChange={v => change({ dimension: String(v), term: '', focus: ['overlap', 'decay'].includes(focus) ? 'clicks' : focus })} />
          <Selector label="Show" size="sm" value={focus} options={options} onChange={v => change({ focus: String(v) })} />
          <TextInput label={dimension === 'query' ? 'Filter queries' : 'Filter landing pages'} value={term} size="sm"
            startIcon={<Icon icon={Search} size="sm" />} type="search" hasClear onChange={v => change({ term: v.slice(0, 512) })} />
        </Grid>
        <Text size="sm" color="secondary">{focus === 'overlap' ? 'Two or more pages each received at least 10 impressions on at least two shared days. Check intent before changing pages.'
          : focus === 'ctr' ? 'CTR fell by at least 1 percentage point with 100+ impressions per period and position within one place. Sorted by the CTR drop weighted by current impressions.'
          : focus === 'decay' ? 'Clicks fell in two successive periods. Pages need daily rows in all three periods. Largest total losses first.'
          : focus === 'gains' ? 'Largest click gains first. Only groups with rows on every date in both periods qualify.'
          : focus === 'declines' ? 'Largest click losses first. Only groups with rows on every date in both periods qualify.'
          : 'Click changes require daily rows in both periods. Filters apply to the table only.'}</Text>
        {loading ? <Skeleton height={100} /> : <>
          <Text size="sm" weight="medium">{number(result.total)} matching {result.total === 1 ? dimension : dimension === 'query' ? 'queries' : 'pages'}</Text>
          <Stack isScrollable>
            <Table data={result.rows} columns={columns.filter(c => (c.key !== 'shared' || focus === 'overlap') &&
              (!small || ['label', 'clicks', 'view'].includes(c.key)))} density="compact" idKey="label" hasHover
              emptyState={<EmptyState title={compare && !summary.comparable ? 'Incomplete comparison' : 'No matching rows'}
                description={compare && !summary.comparable ? 'Choose a shorter period or import uninterrupted daily history.' : 'Try another filter or date range.'} />} />
          </Stack>
          <Pager data={result} onPage={n => change({ offsetPage: String(n) })} />
        </>}
      </>}
    <Drawer label="Weekly outlook" isOpen={showOutlook} onOpenChange={closeOutlook}>
      <Layout header={<DrawerHeader title="Weekly outlook" onOpenChange={closeOutlook} />}
        content={<LayoutContent role="region" label="Weekly outlook evidence" ref={el => { if (el) el.tabIndex = 0; }}>
          {showOutlook && <WeeklyOutlook base={base} inspect={value => change({ panel: '', period: '7d', focus: value, dimension: 'page', term: '' })} />}
        </LayoutContent>} />
    </Drawer>
    <Drawer label="Search evidence" isOpen={Boolean(inspect)} onOpenChange={() => setInspect(undefined)}>
      <Layout header={<DrawerHeader title="Search evidence" onOpenChange={() => setInspect(undefined)} />}
        content={<LayoutContent role="region" label="Imported search evidence" ref={el => { if (el) el.tabIndex = 0; }}>{inspect && summary?.current && <Inspection row={inspect} range={range} base={base} from={summary.current.from} priorFrom={summary.previous?.from} />}</LayoutContent>} />
    </Drawer>
    <Drawer label="Import Search Console" isOpen={showImport} onOpenChange={setShowImport}>
      <Layout header={<DrawerHeader title="Import Search Console" onOpenChange={setShowImport} />}
        content={<LayoutContent>{showImport && <ImportForm project={project} base={base} done={text => {
          setShowImport(false); setNotice(text); setVersion(n => n + 1); change({ term: '', focus: 'clicks' });
        }} />}</LayoutContent>} />
    </Drawer>
  </Stack>;
}
