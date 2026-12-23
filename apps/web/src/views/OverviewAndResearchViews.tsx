import { ResearchSnapshots } from '../components/ResearchSnapshots.js';
import { V21AuthorityPanel, V21KeywordDepthPanel } from '../components/V21ResearchPanels.js';
import { useMediaQuery } from '@astryxdesign/core/hooks';
import { SearchPerformance } from '../components/SearchPerformance.js';
import { ResearchGrid } from '../components/ResearchGrid.js';
import React, { useEffect, useMemo, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Grid } from '@astryxdesign/core/Grid';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Selector } from '@astryxdesign/core/Selector';
import { Stack, StackItem } from '@astryxdesign/core/Stack';
import { Table, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Token } from '@astryxdesign/core/Token';
import {
  formatCostPence,
  ownveroRankApi,
  type OverviewResponse,
} from '../api.js';
import {
  OriginToken,
  StatMetric,
} from '../components/RankPrimitives.js';

export type { WindowKey as DateRangeKey } from '@ownvero-rank/contracts';
// 2. RESEARCH SECTION (Domain Explorer, Keywords, SERP/Ranks, Backlinks & Gaps, First-Party & CSV)
// ============================================================================

const researchTabs = [
  { value: 'keywords', label: 'Keyword explorer' },
  { value: 'performance', label: 'Search performance' },
  { value: 'domain', label: 'Domain explorer' },
  { value: 'serp', label: 'Rank tracker & SERP' },
  { value: 'backlinks', label: 'Backlinks & gaps' },
  { value: 'imports', label: 'First-party & CSV' },
  { value: 'snapshots', label: 'Inventories' },
  { value: 'depth', label: 'Rank history & cannibalisation' },
  { value: 'authority', label: 'Authority & outreach' },
];
const dollars = (cents: number) => 'US$' + Number((cents / 100).toFixed(4)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });

type BacklinkRow = {
  id: string;
  sourceDomain: string;
  sourceUrl: string;
  targetUrl: string;
  anchorText: string | null;
  domainRank: number | null;
  isDofollow: boolean;
  isLost?: boolean;
  dataOrigin: string;
};

type RankSnapshotRow = {
  id: string;
  term: string;
  engine: string;
  market: string;
  rank: number | null;
  rankedUrl: string | null;
  aiOverviewPresent: boolean;
  serpFeatures: string[];
  observedAt: string;
};

export function ResearchSection({
  data,
  onRefresh,
  onNavigate,
  filters,
  onFiltersChange,
}: {
  data: OverviewResponse;
  onRefresh: () => Promise<void>;
  onNavigate: (section: string) => void;
  filters?: Record<string, unknown>;
  onFiltersChange?: (filters: Record<string, unknown>) => void;
}) {
  const [local, setLocal] = useState<Record<string, unknown>>({});
  const active = filters ?? local;
  const compact = useMediaQuery('(max-width: 84rem)');
  const tab = researchTabs.find(t => t.value === active.tab)?.value ?? 'keywords';
  function change(patch: Record<string, string>) {
    const values = { ...active, ...patch };
    if (onFiltersChange) onFiltersChange(values);
    else setLocal(values);
  }
  function setTab(value: string) { change({ tab: value, keywordId: '' }); }
  const [statusMsg, setStatusMsg] = useState<{ status: 'info' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Keyword Explorer state
  const [seedQuery, setSeedQuery] = useState('');
  const seeds = [...new Set(seedQuery.split(',').map(term => term.trim().toLowerCase()).filter(Boolean))];
  const validSeeds = seeds.length > 0 && seeds.length <= 5 && seeds.every(seed => seed.length <= 160);
  const [topics, setTopics] = useState(false);
  const [manualTerm, setManualTerm] = useState('');
  const [manualCluster, setManualCluster] = useState('Core services');
  const [manualRank, setManualRank] = useState('');

  // Domain Explorer state
  const [domainQuery, setDomainQuery] = useState(data.project.primaryDomain);
  const [domainResult, setDomainResult] = useState<Awaited<ReturnType<typeof ownveroRankApi.exploreDomain>>['domainExplorer'] | null>(null);

  // SERP & Rank Tracker state
  const [serpTerm, setSerpTerm] = useState(data.keywords[0]?.term ?? '');
  const [serpEngine, setSerpEngine] = useState<'google' | 'bing'>('google');
  const [serpResult, setSerpResult] = useState<Awaited<ReturnType<typeof ownveroRankApi.analyzeSerp>>['serp'] | null>(null);

  // Summary (rank snapshots, backlinks, content gaps)
  const [summary, setSummary] = useState<Awaited<ReturnType<typeof ownveroRankApi.getResearchSummary>> | null>(null);
  const [backlinkDomain, setBacklinkDomain] = useState(data.project.primaryDomain);

  // First-Party & CSV state
  const [csvKind, setCsvKind] = useState<'keywords' | 'backlinks'>('keywords');
  const [csvText, setCsvText] = useState('');
  const [fpProvider, setFpProvider] = useState<'gsc' | 'ga4' | 'bing_webmaster' | 'gbp'>('gsc');
  const [fpIdentifier, setFpIdentifier] = useState(`https://${data.project.primaryDomain}/`);
  const [fpOutput, setFpOutput] = useState<string | null>(null);

  async function loadSummary() {
    try {
      const res = await ownveroRankApi.getResearchSummary(data.project.id);
      setSummary(res);
    } catch (err) {
      setStatusMsg({ status: 'error', text: err instanceof Error ? err.message : 'Research summary unavailable.' });
    }
  }

  useEffect(() => {
    setDomainQuery(data.project.primaryDomain);
    setBacklinkDomain(data.project.primaryDomain);
    setFpIdentifier(`https://${data.project.primaryDomain}/`);
    setSummary(null);
    void loadSummary();
  }, [data.project.id]);

  async function handleExploreKeywords() {
    if (!validSeeds) return;
    setBusy(true);
    setStatusMsg(null);
    let inserted = 0;
    let completed = 0;
    let cost = 0;
    try {
      // The Live endpoint accepts one task per call. Each seed retains its own budget and retry boundary.
      for (const seed of seeds) {
        const res = await ownveroRankApi.exploreKeywords(data.project.id, seed);
        inserted += res.inserted;
        completed++;
        cost += res.costCents;
      }
      setStatusMsg({ status: 'info', text: `Added ${inserted} new terms from ${completed} seed(s). Provider cost for these results was ${dollars(cost)}.` });
      setSeedQuery('');
    } catch (err) {
      setSeedQuery(seeds.slice(completed).join(', '));
      const progress = completed ? `Stopped after ${completed} seed(s), ${inserted} additions and ${dollars(cost)} in completed calls. ` : '';
      setStatusMsg({ status: 'error', text: progress + (err instanceof Error ? err.message : 'Keyword discovery unavailable.') });
    } finally {
      setBusy(false);
      if (completed) await onRefresh();
    }
  }

  async function handleAddManualKeyword() {
    if (!manualTerm.trim()) return;
    if (manualRank.trim() && (!/^\d+$/.test(manualRank.trim()) || Number(manualRank) < 1 || Number(manualRank) > 100000)) {
      setStatusMsg({ status: 'error', text: 'Enter a positive rank up to 100,000 or leave it blank.' });
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      await ownveroRankApi.addKeyword(data.project.id, {
        term: manualTerm.trim(),
        cluster: manualCluster.trim() || 'Core services',
        currentRank: manualRank.trim() ? Number(manualRank) : null,
      });
      setManualTerm('');
      setManualRank('');
      setStatusMsg({ status: 'info', text: 'Tracking “' + manualTerm.trim() + '”. Volume and difficulty remain unknown.' });
      await onRefresh();
    } catch (err) {
      setStatusMsg({ status: 'error', text: err instanceof Error ? err.message : 'Failed to add keyword.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleExploreDomain() {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await ownveroRankApi.exploreDomain(data.project.id, domainQuery.trim() || data.project.primaryDomain);
      setDomainResult(res.domainExplorer);
      setStatusMsg({ status: 'info', text: `Loaded live domain intelligence for ${res.domainExplorer.domain}.` });
    } catch (err) {
      setStatusMsg({ status: 'error', text: err instanceof Error ? err.message : 'Domain explorer unavailable.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleAnalyzeSerp() {
    if (!serpTerm.trim()) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await ownveroRankApi.analyzeSerp(data.project.id, serpTerm.trim(), serpEngine);
      setSerpResult(res.serp);
      setStatusMsg({ status: 'info', text: `Recorded live ${serpEngine} SERP snapshot for "${res.serp.term}".` });
      await loadSummary();
    } catch (err) {
      setStatusMsg({ status: 'error', text: err instanceof Error ? err.message : 'SERP check unavailable.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleFetchBacklinks() {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await ownveroRankApi.fetchBacklinks(data.project.id, backlinkDomain.trim() || data.project.primaryDomain);
      setStatusMsg({ status: 'info', text: `Fetched ${res.backlinks.length} backlinks (${dollars(res.costCents)}).` });
      await Promise.all([loadSummary(), onRefresh()]);
    } catch (err) {
      setStatusMsg({ status: 'error', text: err instanceof Error ? err.message : 'Backlink lookup unavailable.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleImportCsv() {
    if (!csvText.trim()) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await ownveroRankApi.importCsv(data.project.id, csvKind, csvText);
      setStatusMsg({ status: 'info', text: `Imported ${res.imported} of ${res.parsed} ${res.kind} rows. Missing metrics were preserved as unknown.` });
      await Promise.all([loadSummary(), onRefresh()]);
    } catch (err) {
      setStatusMsg({ status: 'error', text: err instanceof Error ? err.message : 'CSV import failed.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncFirstParty() {
    setBusy(true);
    setStatusMsg(null);
    setFpOutput(null);
    try {
      const res = await ownveroRankApi.syncFirstParty(data.project.id, {
        provider: fpProvider,
        siteUrl: fpProvider === 'gsc' || fpProvider === 'bing_webmaster' ? fpIdentifier : undefined,
        propertyId: fpProvider === 'ga4' ? fpIdentifier : undefined,
        locationId: fpProvider === 'gbp' ? fpIdentifier : undefined,
      });
      setFpOutput(JSON.stringify(res, null, 2));
      setStatusMsg({ status: 'info', text: `Synced first-party telemetry from ${fpProvider.toUpperCase()}.` });
      if (fpProvider === 'gsc' || fpProvider === 'bing_webmaster') await onRefresh();
    } catch (err) {
      setStatusMsg({ status: 'error', text: err instanceof Error ? err.message : 'First-party sync unavailable.' });
    } finally {
      setBusy(false);
    }
  }

  const blColumns: TableColumn<BacklinkRow>[] = [
    { key: 'sourceDomain', header: 'Referring domain', renderCell: (row) => <Text type="body" size="sm">{row.sourceDomain}</Text> },
    { key: 'isLost', header: 'Status', renderCell: (row) => <Text size="sm">{row.isLost ? 'Lost' : 'Recorded'}</Text> },
    { key: 'anchorText', header: 'Anchor', renderCell: (row) => <Text type="body" size="sm">{row.anchorText ?? '—'}</Text> },
    { key: 'domainRank', header: 'Source score', align: 'end', renderCell: (row) => <Text type="body" size="sm" hasTabularNumbers>{row.domainRank != null ? String(row.domainRank) : '—'}</Text> },
    { key: 'isDofollow', header: 'Link type', renderCell: (row) => <Token label={row.isDofollow ? 'Dofollow' : 'Nofollow'} size="sm" /> },
    { key: 'targetUrl', header: 'Target URL', renderCell: (row) => <Text type="code" size="xsm">{row.targetUrl}</Text> },
    { key: 'dataOrigin', header: 'Source', renderCell: (row) => <OriginToken origin={row.dataOrigin} /> },
  ];

  const snapColumns: TableColumn<RankSnapshotRow>[] = [
    { key: 'term', header: 'Query', renderCell: (row) => <Text type="body" size="sm">{row.term}</Text> },
    { key: 'engine', header: 'Engine', renderCell: (row) => <Text type="body" size="sm">{row.engine}</Text> },
    { key: 'rank', header: 'Rank', align: 'end', renderCell: (row) => <Text type="body" size="sm" hasTabularNumbers>{row.rank != null ? `#${row.rank}` : '—'}</Text> },
    { key: 'aiOverviewPresent', header: 'AI overview', renderCell: (row) => <Token label={row.aiOverviewPresent ? 'Yes' : 'No'} size="sm" /> },
    { key: 'serpFeatures', header: 'SERP features', renderCell: (row) => <Text type="supporting" size="xsm" color="secondary">{row.serpFeatures.join(', ') || '—'}</Text> },
    { key: 'observedAt', header: 'Observed', renderCell: (row) => <Text type="supporting" size="xsm" color="secondary">{new Date(row.observedAt).toLocaleDateString('en-GB')}</Text> },
  ];

  return (
    <Stack direction="vertical" gap={5}>
      <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={3}>
        {compact ?
          <Selector size="sm" label="Research tools" isLabelHidden presentation="adaptive" value={tab}
            onChange={v => { if (v) setTab(v); }} options={researchTabs} />
          : <SegmentedControl size="sm" value={tab} onChange={setTab} label="Research tools">
              {researchTabs.map(t => <SegmentedControlItem key={t.value} value={t.value} label={t.label} />)}
            </SegmentedControl>}
        <Button label="Integrations" variant="ghost" size="sm" onClick={() => onNavigate('settings')} />
      </Stack>

      {statusMsg && (
        <Banner
          status={statusMsg.status}
          title={statusMsg.status === 'error' ? 'Provider or input notice' : 'Research updated'}
          description={statusMsg.text}
        />
      )}

      {tab === 'depth' && <V21KeywordDepthPanel key={data.project.id} projectId={data.project.id} />}
      {tab === 'authority' && <V21AuthorityPanel key={data.project.id} projectId={data.project.id} primaryDomain={data.project.primaryDomain} />}
      {tab === 'snapshots' && <ResearchSnapshots key={data.project.id} project={data.project} filters={active} change={change} refresh={onRefresh} />}

      {tab === 'performance' && (
        <SearchPerformance key={data.project.id} project={data.project} filters={active} onChange={change} />
      )}

      {tab === 'keywords' && (
        <Stack direction="vertical" gap={4}>
          <ResearchGrid key={data.project.id} data={data} filters={active} onChange={change} onRefresh={onRefresh}
            onSerp={term => { setSerpTerm(term); setSerpResult(null); setTab('serp'); }} />

          {data.keywordClusters.length > 0 && (
            <Stack gap={2}>
              <Stack direction="horizontal" align="center" wrap="wrap" gap={2}>
                <Button label={topics ? 'Hide topics' : 'Explore topics'} size="sm" variant="ghost" onClick={() => setTopics(!topics)} />
                <Text size="sm" color="secondary">Based on {data.keywords.length.toLocaleString('en-GB')} of {data.kpis.keywordCount.toLocaleString('en-GB')} tracked keywords</Text>
              </Stack>
              {topics && <Stack isScrollable>
                <Table idKey="cluster" density="compact" data={data.keywordClusters} columns={[
                  {key: 'cluster', header: 'Topic', renderCell: row => <Button size="sm" variant="ghost" label={row.cluster} onClick={() => change({ q: row.cluster, page: '1' })} />},
                  {key: 'keywordCount', header: 'Terms', align: 'end'},
                  {key: 'totalMonthlyVolume', header: 'Known volume', align: 'end', renderCell: row => row.totalMonthlyVolume?.toLocaleString('en-GB') ?? '—'},
                  {key: 'avgDifficulty', header: 'Avg. difficulty', align: 'end', renderCell: row => row.avgDifficulty?.toFixed(1) ?? '—'},
                  {key: 'avgRank', header: 'Avg. rank', align: 'end', renderCell: row => row.avgRank?.toFixed(1) ?? '—'},
                ]} />
              </Stack>}
            </Stack>
          )}

          <Divider />
          <Grid columns={{ minWidth: 320, max: 2 }} gap={5}>
            <Stack gap={2}>
              <Text as="h2" type="large" size="base" weight="medium">Track a keyword manually</Text>
              <Text size="sm" color="secondary">Add a phrase now or import a list in First-party &amp; CSV.</Text>
              <Grid columns={{ minWidth: 140, max: 2 }} gap={2}>
                <TextInput label="Keyword" value={manualTerm} onChange={setManualTerm} placeholder="Keyword phrase" size="sm" />
                <TextInput label="Topic cluster" value={manualCluster} onChange={setManualCluster} size="sm" />
              </Grid>
              <Stack direction="horizontal" gap={2} align="end">
                <StackItem size="fill">
                  <TextInput label="Rank" value={manualRank} onChange={setManualRank} placeholder="Optional" size="sm" inputMode="numeric" />
                </StackItem>
                <Button label="Add" variant="primary" size="sm" isDisabled={busy || !manualTerm.trim()} onClick={() => void handleAddManualKeyword()} />
              </Stack>
            </Stack>

            <Stack gap={2}>
              <Text as="h2" type="large" size="base" weight="medium">Live keyword discovery (DataForSEO)</Text>
              <Text size="sm" color="secondary">Enter up to five comma-separated phrases for {data.project.market} ({data.project.language}).</Text>
              <TextInput label="Seed topics" size="sm" value={seedQuery} onChange={setSeedQuery}
                placeholder="e.g. drain repairs, emergency drainage" isDisabled={busy}
                status={seedQuery && !validSeeds ? { type: 'error', message: 'Use 1–5 phrases of up to 160 characters each.' } : undefined} />
              <Stack direction="horizontal" justify="between" align="center" gap={2} wrap="wrap">
                <Text size="sm" color="secondary">
                  {validSeeds ? seeds.length + ' metered call(s) · ' + dollars(10 * seeds.length) + ' budget reservation in total' : 'Metered · US$0.10 reserved per phrase'}
                </Text>
                <Button label="Discover keywords" size="sm" isDisabled={busy || !validSeeds} onClick={() => void handleExploreKeywords()} />
              </Stack>
            </Stack>
          </Grid>
        </Stack>
      )}

      {tab === 'domain' && (
        <Stack direction="vertical" gap={4}>
          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Text type="large" size="base" weight="medium">
                Domain explorer and competitor discovery
              </Text>
              <Text size="sm" color="secondary">DataForSEO reserves US$0.15 of the project budget for this request.</Text>
              <Stack direction="horizontal" gap={2} align="end" wrap="wrap">
                <StackItem size="fill">
                  <TextInput
                    label="Domain to inspect"
                    value={domainQuery}
                    onChange={setDomainQuery}
                    placeholder="example.co.uk"
                  />
                </StackItem>
                <Button
                  label={busy ? 'Exploring…' : 'Explore domain'}
                  variant="primary"
                  isDisabled={busy}
                  onClick={() => void handleExploreDomain()}
                />
              </Stack>
            </Stack>
          </Card>

          {domainResult ? (
            <Stack direction="vertical" gap={4}>
              <Grid columns={{ minWidth: 240, max: 3 }} gap={4}>
                <StatMetric
                  label="Organic keywords"
                  value={domainResult.organicKeywordsCount != null ? domainResult.organicKeywordsCount.toLocaleString('en-GB') : '—'}
                  comparison={`Market ${data.project.market}`}
                />
                <StatMetric
                  label="Estimated monthly traffic (ETV)"
                  value={domainResult.estimatedTrafficEtv != null ? Math.round(domainResult.estimatedTrafficEtv).toLocaleString('en-GB') : '—'}
                  comparison="Live DataForSEO Labs estimate"
                />
                <StatMetric
                  label="Overlapping competitors"
                  value={String(domainResult.competitors.length)}
                  comparison="Discovered by shared SERP keywords"
                />
              </Grid>
              <Grid columns={{ minWidth: 280, max: 2 }} gap={4}>
                <Card padding={4}>
                  <Stack direction="vertical" gap={2}>
                    <Text type="large" size="base" weight="medium">Discovered competitors</Text>
                    <Divider />
                    {domainResult.competitors.map((c) => (
                      <Stack key={c.domain} direction="horizontal" justify="between" align="center">
                        <Text type="body" size="sm">{c.domain}</Text>
                        <Text type="supporting" size="xsm" color="secondary" hasTabularNumbers>
                          {c.intersections} shared keywords · avg #{c.avgPosition != null ? c.avgPosition.toFixed(1) : '—'}
                        </Text>
                      </Stack>
                    ))}
                  </Stack>
                </Card>
                <Card padding={4}>
                  <Stack direction="vertical" gap={2}>
                    <Text type="large" size="base" weight="medium">Pages in the ranked keyword sample</Text>
                    <Divider />
                    {domainResult.topPages.length === 0 && <Text size="sm" color="secondary">No page URLs in this sample.</Text>}
                    {domainResult.topPages.map((p) => (
                      <Stack key={p.url} direction="horizontal" justify="between" align="center">
                        <Text type="code" size="xsm">{p.url}</Text>
                        <Text type="supporting" size="xsm" color="secondary" hasTabularNumbers>
                          {p.organicKeywords ?? '—'} kws
                        </Text>
                      </Stack>
                    ))}
                  </Stack>
                </Card>
              </Grid>
            </Stack>
          ) : (
            <Card padding={4}>
              <Stack direction="vertical" gap={2}>
                <Text type="large" size="base" weight="medium">Configured project competitors</Text>
                <Text type="supporting" size="sm" color="secondary">
                  Run Domain Explorer with a DataForSEO credential to fetch live domain keyword counts, top pages, and newly discovered rivals.
                </Text>
                <Divider />
                {data.project.competitors.length === 0 ? (
                  <Text type="supporting" size="sm" color="secondary">No competitors configured for this project yet.</Text>
                ) : (
                  <Stack direction="horizontal" gap={2} wrap="wrap">
                    {data.project.competitors.map((c) => (
                      <Token key={c.name + c.domain} label={c.domain ? `${c.name} (${c.domain})` : c.name} size="sm" />
                    ))}
                  </Stack>
                )}
              </Stack>
            </Card>
          )}
        </Stack>
      )}

      {tab === 'serp' && (
        <Stack direction="vertical" gap={4}>
          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Text type="large" size="base" weight="medium">
                Live SERP analysis and rank tracking
              </Text>
              <Text size="sm" color="secondary">A live check reserves US$0.15 of the project budget.</Text>
              <Stack direction="horizontal" gap={2} align="end" wrap="wrap">
                <StackItem size="fill">
                  <TextInput label="Search query" value={serpTerm} onChange={setSerpTerm} placeholder="Enter keyword to check live SERP" />
                </StackItem>
                <Selector
                  label="Engine"
                  value={serpEngine}
                  onChange={(v) => { if (v === 'google' || v === 'bing') setSerpEngine(v); }}
                  options={[
                    { value: 'google', label: 'Google organic & AI Overviews' },
                    { value: 'bing', label: 'Bing organic' },
                  ]}
                />
                <Button label={busy ? 'Checking…' : 'Check live SERP'} variant="primary" isDisabled={busy || !serpTerm.trim()} onClick={() => void handleAnalyzeSerp()} />
              </Stack>
            </Stack>
          </Card>

          {serpResult && (
            <Card padding={4}>
              <Stack direction="vertical" gap={3}>
                <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
                  <Text type="large" size="base" weight="medium">
                    SERP snapshot: {serpResult.term}
                  </Text>
                  <Stack direction="horizontal" gap={1.5}>
                    <Token label={serpResult.brandRank ? `Brand rank #${serpResult.brandRank}` : 'Not in top 20'} size="sm" />
                    <Token label={serpResult.aiOverviewPresent ? 'AI Overview present' : 'No AI Overview'} size="sm" />
                  </Stack>
                </Stack>
                {serpResult.peopleAlsoAsk.length > 0 && (
                  <Stack direction="vertical" gap={1}>
                    <Text type="supporting" size="sm" weight="semibold">People also ask</Text>
                    {serpResult.peopleAlsoAsk.map((q) => (
                      <Text key={q} type="supporting" size="sm" color="secondary">• {q}</Text>
                    ))}
                  </Stack>
                )}
                <Divider />
                {serpResult.organicResults.slice(0, 10).map((r) => (
                  <Stack key={r.rank + r.url} direction="horizontal" justify="between" align="center" gap={2}>
                    <Text type="body" size="sm" hasTabularNumbers>
                      #{r.rank} {r.title}
                    </Text>
                    <Text type="code" size="xsm" color="secondary">{r.domain}</Text>
                  </Stack>
                ))}
              </Stack>
            </Card>
          )}

          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Text type="large" size="base" weight="medium">Recorded rank snapshot history</Text>
              <Table
                columns={snapColumns}
                data={summary?.rankSnapshots ?? []}
                idKey="id"
                density="compact"
                emptyState={<EmptyState title="No rank snapshots yet" description="Run a live SERP check above to build ranking history over time." />}
              />
            </Stack>
          </Card>
        </Stack>
      )}

      {tab === 'backlinks' && (
        <Stack direction="vertical" gap={4}>
          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Text type="large" size="base" weight="medium">Backlink profile lookup (DataForSEO)</Text>
              <Text size="sm" color="secondary">A lookup reserves US$0.15 of the project budget.</Text>
              <Stack direction="horizontal" gap={2} align="end">
                <StackItem size="fill">
                  <TextInput label="Target domain" value={backlinkDomain} onChange={setBacklinkDomain} />
                </StackItem>
                <Button label={busy ? 'Fetching…' : 'Fetch live backlinks'} variant="primary" isDisabled={busy} onClick={() => void handleFetchBacklinks()} />
              </Stack>
            </Stack>
          </Card>

          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Text type="large" size="base" weight="medium">
                Referring domains and backlinks ({summary?.backlinks.length ?? 0})
              </Text>
              <Table
                columns={blColumns}
                data={summary?.backlinks ?? []}
                idKey="id"
                density="compact"
                emptyState={<EmptyState title="No backlinks stored yet" description="Fetch live backlinks with DataForSEO or import a backlink CSV from Ahrefs/GSC." />}
              />
            </Stack>
          </Card>

          <Card padding={4}>
            <Stack direction="vertical" gap={2}>
              <Text type="large" size="base" weight="medium">
                Competitor content gaps ({summary?.contentGaps.length ?? 0})
              </Text>
              <Text type="supporting" size="sm" color="secondary">
                Recent captures where {data.project.primaryDomain} is outside the top 10 and {data.project.competitors.length ? 'a configured competitor' : 'another domain'} is inside it.
              </Text>
              <Divider />
              {(summary?.contentGaps.length ?? 0) === 0 ? (
                <Text type="supporting" size="sm" color="secondary">
                  Run SERP checks on target queries to compute live competitor content gaps.
                </Text>
              ) : (
                summary!.contentGaps.map((g, index) => (
                  <Stack key={g.term + index} wrap="wrap" direction="horizontal" justify="between" align="center">
                    <Text type="body" size="sm">{g.term}</Text>
                    <Text type="supporting" size="xsm" color="secondary" hasTabularNumbers>
                      {g.leadingCompetitor} #{g.competitorBestRank} vs brand {g.brandRank ? `#${g.brandRank}` : 'unranked'} · vol {g.monthlyVolume ?? '—'}
                    </Text>
                  </Stack>
                ))
              )}
            </Stack>
          </Card>
        </Stack>
      )}

      {tab === 'imports' && (
        <Grid columns={{ minWidth: 280, max: 2 }} gap={4}>
          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Text type="large" size="base" weight="medium">CSV import (Keywords & backlinks)</Text>
              <Text type="supporting" size="sm" color="secondary">
                Paste a CSV with headers and up to 500 records. Missing metrics stay unknown. Impressions are separate from market volume.
              </Text>
              <Selector
                label="Dataset type"
                value={csvKind}
                onChange={(v) => {
                  if (v === 'keywords' || v === 'backlinks') {
                    setCsvKind(v);
                    setCsvText('');
                  }
                }}
                options={[
                  { value: 'keywords', label: 'Keywords' },
                  { value: 'backlinks', label: 'Backlinks' },
                ]}
              />
              <TextArea label="CSV content" placeholder={csvKind === 'keywords' ? 'term,cluster,monthly_volume,difficulty,rank,cpc_usd' : 'source_url,target_url,anchor,domain_rank,dofollow'} value={csvText} onChange={setCsvText} rows={7} />
              <Button label={busy ? 'Importing…' : 'Import CSV rows'} variant="primary" isDisabled={busy || !csvText.trim()} onClick={() => void handleImportCsv()} />
            </Stack>
          </Card>

          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Text type="large" size="base" weight="medium">First-party search and analytics sync</Text>
              <Text type="supporting" size="sm" color="secondary">
                Connect OAuth tokens or API keys in Settings → Integration centre to pull verified first-party data.
              </Text>
              <Selector
                label="Provider"
                value={fpProvider}
                onChange={(v) => {
                  if (v === 'gsc' || v === 'ga4' || v === 'bing_webmaster' || v === 'gbp') setFpProvider(v);
                }}
                options={[
                  { value: 'gsc', label: 'Google Search Console (clicks, impressions, CTR, position)' },
                  { value: 'ga4', label: 'Google Analytics 4 (organic & AI referral sessions/conversions)' },
                  { value: 'bing_webmaster', label: 'Bing Webmaster Tools (query performance)' },
                  { value: 'gbp', label: 'Google Business Profile (local search & call actions)' },
                ]}
              />
              <TextInput
                label={fpProvider === 'ga4' ? 'GA4 property ID' : fpProvider === 'gbp' ? 'GBP location ID' : 'Verified site URL'}
                value={fpIdentifier}
                onChange={setFpIdentifier}
              />
              <Button label={busy ? 'Syncing…' : 'Sync now'} variant="secondary" isDisabled={busy} onClick={() => void handleSyncFirstParty()} />
              {fpOutput && (
                <Card padding={2}>
                  <Text type="code" size="xsm">{fpOutput.slice(0, 1200)}</Text>
                </Card>
              )}
            </Stack>
          </Card>
        </Grid>
      )}
    </Stack>
  );
}
