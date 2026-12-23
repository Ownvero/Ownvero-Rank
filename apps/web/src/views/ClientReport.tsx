import { useEffect, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Card } from '@astryxdesign/core/Card';
import { Button } from '@astryxdesign/core/Button';
import { HStack, Layout, LayoutContent, VStack } from '@astryxdesign/core/Layout';
import { MetadataList, MetadataListItem } from '@astryxdesign/core/MetadataList';
import { Table, type TableColumn } from '@astryxdesign/core/Table';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Theme } from '@astryxdesign/core/theme';
import type { PeriodMetrics } from '@ownvero-rank/contracts';
import { themes, defaultThemeSlug } from '../astryx-themes.js';
import { useAppearance, useMedia } from '../navigation.js';

type Period = Omit<PeriodMetrics, 'conversionValue'>;
type Report = {
  domain: string; name: string; brand: string | null; footer: string | null;
  source: string; asOf: string; expiresAt: string; current: Period; previous: Period;
};

const date = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
const count = (n: number | null) => n == null ? '—' : n.toLocaleString('en-GB');
const metrics: [string, (p: Period) => number | null][] = [
  ['AI answers sampled', p => p.observations || null],
  ['Brand mentions', p => p.observations ? p.mentions : null],
  ['Brand citations', p => p.observations ? p.citations : null],
  ['Recommendations', p => p.observations ? p.recommendations : null],
  ['Pages audited', p => p.pages || null],
  ['Mean readiness / 100', p => p.readiness],
  ['Conversions', p => p.events ? p.conversions : null],
];

function Comparison({ report }: { report: Report }) {
  const compact = useMedia('(max-width: 38rem)');
  const rows = metrics.map(([label, select]) => ({
    label: compact && label === 'Recommendations' ? 'Recommended' : label, current: count(select(report.current)), previous: count(select(report.previous)),
  }));
  const columns: TableColumn<typeof rows[number]>[] = [
    { key: 'label', header: 'Evidence' },
    { key: 'current', header: compact ? 'Last 30d' : 'Last 30 days', align: 'end',
      renderCell: row => <Text hasTabularNumbers weight="semibold">{row.current}</Text> },
    { key: 'previous', header: compact ? 'Prior 30d' : 'Previous 30 days', align: 'end',
      renderCell: row => <Text hasTabularNumbers color="secondary">{row.previous}</Text> },
  ];
  return <VStack gap={3}>
    <Table columns={columns} idKey="label" data={rows} textOverflow="wrap" />
    <Text size="sm" color="secondary">
      A dash means no evidence was recorded for that measure. Answer counts include repeated prompts.
      Readiness uses the latest audit of each URL in the period.
    </Text>
  </VStack>;
}

// Astryx table-page frame. Client codes never enter the URL, saved views or browser storage.
export default function ClientReport() {
  const { mode } = useAppearance();
  const [code, setCode] = useState('');
  const [report, setReport] = useState<Report>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!report) return;
    const close = () => setReport(undefined);
    const timeout = window.setTimeout(close, Math.min(15 * 60_000, +new Date(report.expiresAt) - Date.now()));
    window.addEventListener('pagehide', close);
    return () => { window.clearTimeout(timeout); window.removeEventListener('pagehide', close); };
  }, [report]);

  async function openReport() {
    if (!code.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/client/report', {
        headers: { authorization: 'Bearer ' + code.trim() }, credentials: 'omit', cache: 'no-store', redirect: 'error',
      });
      if (response.status === 401) setError('Check your code or ask the project owner for a fresh one.');
      else if (response.status === 429) setError('Too many attempts. Wait a minute before trying again.');
      else if (!response.ok) throw new Error();
      else setReport(await response.json());
    } catch { setError('The report is unavailable. Try again shortly.'); }
    finally { setBusy(false); setCode(''); }
  }

  return <Theme theme={themes[defaultThemeSlug]} mode={mode}>
    <Layout height="fill" contentWidth={report ? 960 : 480} content={<LayoutContent role="main" padding={0}>
      <Card padding={4}>
      <VStack gap={8}>
        {!report ? <VStack gap={4} paddingBlockStart={10}>
          <Text weight="semibold" color="accent">Ownvero Rank</Text>
          <Heading level={1}>Client report</Heading>
          <Text color="secondary">Enter the code shared by your project team to compare the last 30 days with the previous period.</Text>
          <TextInput label="Access code" type="password" value={code} onChange={setCode} autoComplete="off"
            isDisabled={busy} onEnter={() => void openReport()} />
          {error && <Banner status="error" title="Unable to open report" description={error} />}
          <Button label="Open report" variant="primary" isLoading={busy} isDisabled={!code.trim()} onClick={() => void openReport()} />
        </VStack> : <>
          <VStack gap={6} paddingBlockEnd={4}>
            <HStack gap={3} vAlign="center" justify="between" wrap="wrap">
              <Text color="accent" weight="semibold">{report.brand || 'Ownvero Rank'}</Text>
              <Button label="Close report" onClick={() => setReport(undefined)} />
            </HStack>
            <Heading level={1}>{report.name}</Heading>
            <MetadataList columns="multi" orientation="vertical" label={{ position: 'top' }}>
              <MetadataListItem label="Website">{report.domain}</MetadataListItem>
              <MetadataListItem label="Report date">{date(report.asOf)}</MetadataListItem>
              <MetadataListItem label="Latest evidence">
                {report.current.lastEvidence ? date(report.current.lastEvidence) : 'None this period'}
              </MetadataListItem>
              <MetadataListItem label="Source">{report.source === 'demo_seed' ? 'Fictional demo data' : 'Live observations'}</MetadataListItem>
            </MetadataList>
          </VStack>
          {report.current.lastEvidence || report.previous.lastEvidence
            ? <Comparison report={report} />
            : <Banner status="info" title="No evidence in either period" description="Your team has no recorded observations to share yet." />}
          <VStack gap={2}>
            {report.footer && <Text color="secondary">{report.footer}</Text>}
            <Text size="sm" color="secondary">This view closes after 15 minutes or when the code expires.</Text>
          </VStack>
        </>}
      </VStack>
      </Card>
    </LayoutContent>} />
  </Theme>;
}
