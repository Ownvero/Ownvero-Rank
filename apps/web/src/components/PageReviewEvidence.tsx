import { useEffect, useMemo, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Link } from '@astryxdesign/core/Link';
import { Stack } from '@astryxdesign/core/Stack';
import { Table, proportional, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import type { PageInvestigation, PageRecord } from '@ownvero-rank/contracts';
import { apiFetch, type OverviewResponse } from '../api.js';
import { dateLabel, money, sources } from '../evidence.js';
import { routeQuery, useNavigation } from '../navigation.js';
import { pageCapture, type Priority } from '../worklist.js';

type Row = { name: string; captured: string; current: string };
const columns: TableColumn<Row>[] = [
  { key: 'name', header: 'Evidence', width: proportional(1.3), renderCell: r => <Text size="sm">{r.name}</Text> },
  { key: 'captured', header: 'At start', align: 'end', renderCell: r => <Text size="sm" hasTabularNumbers wordBreak="break-word">{r.captured}</Text> },
  { key: 'current', header: 'Latest', align: 'end', renderCell: r => <Text size="sm" weight="medium" hasTabularNumbers wordBreak="break-word">{r.current}</Text> },
];
const num = (n: number | null) => typeof n === 'number' ? n.toLocaleString('en-GB') : '—';

function codes(page: PageRecord, saved?: string[], truncated = false) {
  if (!page.auditId) return 'No matching audit';
  if (page.issues === 0) return 'None';
  if (!saved?.length) return 'Codes unavailable';
  return [...new Set(saved)].join(', ') + (truncated ? ' (partial list)' : '');
}

export function PageReviewEvidence({ opportunity, data }: { opportunity: Priority; data: OverviewResponse }) {
  const { route, go } = useNavigation();
  const capture = useMemo(() => pageCapture(opportunity), [opportunity]);
  const [latest, setLatest] = useState<PageInvestigation>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const project = data.project.id;
  useEffect(() => {
    setLatest(undefined);
    setError('');
    if (!capture) return;
    const abort = new AbortController();
    const { page, range, source } = capture;
    const path = '/api/projects/' + encodeURIComponent(project) + '/pages/' + page.key + '?' + new URLSearchParams({ range, source });
    void apiFetch<PageInvestigation>(path, { signal: abort.signal }).then(result => {
      if (abort.signal.aborted) return;
      if (result.page.key !== page.key || result.page.url !== page.url) throw new Error('The page no longer matches the captured URL.');
      setLatest(result);
    }).catch(err => { if (!abort.signal.aborted) setError(err.message || 'Page evidence unavailable.'); });
    return () => abort.abort();
  }, [project, capture, retry]);
  if (!capture) return <Banner status="warning" title="Review snapshot unavailable"
    description="Open Pages to find the URL and inspect its current evidence."
    endContent={<Button label="Reopen in Pages" onClick={() => go('pages')} />} />;
  const { page, range, source } = capture;
  const fields: [string, (p: PageRecord) => string][] = [
    ['Audit', p => typeof p.audited === 'string' ? dateLabel(p.audited) : '—'],
    ['HTTP', p => num(p.status)],
    ['Readiness', p => num(p.readiness)],
    ['Issues', p => num(p.issues)],
    ['Rank losses', p => num(p.losing)],
    ['Ranks 4–10', p => num(p.near)],
    ['Citing answers', p => num(p.citations)],
    ['Conversions', p => num(p.conversions)],
    ['Value', p => typeof p.revenue === 'number' ? money(p.revenue, data.project.currency) : '—'],
  ];
  const now = latest?.page.key === page.key ? latest : undefined;
  if (page.clicks != null || now?.page.clicks != null) {
    fields.push(['Imported clicks', p => num(p.clicks)], ['Impressions', p => num(p.impressions)]);
  }
  const rows = fields.map(([name, show]) => ({ name, captured: show(page), current: now ? show(now.page) : '—' }));
  if (page.clicks != null || now?.page.clicks != null) rows.push({
    name: 'Import through', captured: capture.latestImport ? dateLabel(capture.latestImport) : '—',
    current: now && latest?.latestImport ? dateLabel(latest.latestImport) : '—',
  });
  const filters = { pageKey: page.key, source };
  return <Stack gap={2}>
    <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
      <Text weight="semibold">Page review evidence</Text>
      <Link href={routeQuery({ ...route, section: 'pages', range, filters })} onClick={e => {
        if (route.range !== range || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
        e.preventDefault();
        go('pages', filters);
      }}>Reopen in Pages</Link>
    </Stack>
    <Text size="sm" wordBreak="break-word">{page.url}</Text>
    <Text size="sm" color="secondary">Captured {dateLabel(capture.captured)} · {sources.find(s => s.value === source)?.label} · {range === 'all' ? 'All time' : 'Rolling ' + parseInt(range, 10) + ' days'}</Text>
    {error ? <Banner status="error" title="Latest evidence unavailable" description={error}
      endContent={<Button label="Retry" onClick={() => setRetry(retry + 1)} />} /> : !now && <Text size="sm">Loading latest evidence…</Text>}
    <Table columns={columns} data={rows} idKey="name" density="compact" />
    <Text size="sm" weight="medium">Issue codes</Text>
    <Text size="sm" wordBreak="break-word">At start · {codes(page, capture.issueCodes, capture.issuesTruncated)}</Text>
    {now && <Text size="sm" wordBreak="break-word">Latest · {codes(now.page, now.issues.map(i => i.code), (now.page.issues ?? 0) > now.issues.length)}</Text>}
    <Text size="sm" color="secondary">{now && page.auditId && now.page.auditId === page.auditId ? 'Same audit in both columns. ' : ''}
      Latest uses stored evidence and current keyword ranks. A dash means unavailable. Changes in a rolling window can reflect older records dropping out.</Text>
  </Stack>;
}
