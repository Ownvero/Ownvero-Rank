import { useMemo, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Divider } from '@astryxdesign/core/Divider';
import { Grid } from '@astryxdesign/core/Grid';
import { Selector } from '@astryxdesign/core/Selector';
import { Stack } from '@astryxdesign/core/Stack';
import { Table, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Token } from '@astryxdesign/core/Token';
import { apiFetch, downloadProtected } from '../api.js';
import { LoadState, NoticeBanner, PanelCard, fmtPct, pid, post, useAction, useCan, useV21Load } from './V21Shared.js';
import { parseCompetitorLines } from './v21-parsers.js';
export { parseCompetitorLines };

type CannibUrl = { url: string; canonicalUrl: string | null; clicks: number; impressions: number; clickSharePct: number; avgPosition: number };
type CannibFinding = {
  query: string;
  journeyStage: string;
  competingUrlCount: number;
  totalClicks: number;
  totalImpressions: number;
  severity: 'high' | 'medium' | 'low';
  dateRange: { firstDay: string; lastDay: string };
  urls: CannibUrl[];
};
type RankPoint = { id: string; rank: number | null; observedUrl: string | null; serpFeatures: string[]; aiOverviewPresent: boolean; dataOrigin: string; observedAt: string };
type RankSeries = { seriesKey: string; term: string; engine: string; market: string; device: string; language: string; location: string | null; points: RankPoint[] };

/** Research → "Rank history & cannibalisation". */
export function V21KeywordDepthPanel({ projectId }: { projectId: string }) {
  return (
    <Stack gap={4}>
      <Cannibalisation projectId={projectId} />
      <RankHistory projectId={projectId} />
    </Stack>
  );
}

function Cannibalisation({ projectId }: { projectId: string }) {
  const canRun = useCan('research:run');
  const [days, setDays] = useState('28');
  const state = useV21Load<{ windowDays: number; totalFindings: number; findings: CannibFinding[] }>(
    `${pid(projectId)}/research/cannibalisation?days=${encodeURIComponent(days)}`,
  );
  const { busy, notice, setNotice, run } = useAction();
  const review = (f: CannibFinding) =>
    run(
      () =>
        apiFetch<{ id: string; targetUrl: string }>(
          `${pid(projectId)}/research/cannibalisation/review`,
          post({ query: f.query, competingUrls: f.urls.map((u) => u.url), preferredUrl: f.urls[0]?.url }),
        ),
      (r) => `Consolidation task created in Opportunities (keeps ${r.targetUrl}).`,
    );
  const columns: TableColumn<CannibFinding>[] = [
    {
      key: 'q',
      header: 'Query',
      renderCell: (f) => (
        <Stack gap={0}>
          <Text size="sm" weight="medium">{f.query}</Text>
          <Text size="xsm" color="secondary">{f.journeyStage} · {f.dateRange.firstDay} → {f.dateRange.lastDay}</Text>
        </Stack>
      ),
    },
    { key: 'sev', header: 'Severity', renderCell: (f) => <Token size="sm" color={f.severity === 'high' ? 'red' : f.severity === 'medium' ? 'yellow' : 'default'} label={f.severity} /> },
    {
      key: 'urls',
      header: 'Competing URLs (click share)',
      renderCell: (f) => (
        <Stack gap={0}>
          {f.urls.slice(0, 3).map((u) => (
            <Text key={u.url} size="xsm" wordBreak="break-all">{fmtPct(u.clickSharePct)} · pos {u.avgPosition.toFixed(1)} · {u.url}</Text>
          ))}
        </Stack>
      ),
    },
    { key: 'clicks', header: 'Clicks', align: 'end', renderCell: (f) => <Text size="sm">{f.totalClicks.toLocaleString()}</Text> },
    { key: 'impr', header: 'Impressions', align: 'end', renderCell: (f) => <Text size="sm">{f.totalImpressions.toLocaleString()}</Text> },
    ...(canRun
      ? [{ key: 'act', header: 'Action', align: 'end' as const, renderCell: (f: CannibFinding) => <Button size="sm" variant="ghost" label="Create consolidation task" isDisabled={busy} onClick={() => void review(f)} /> }]
      : []),
  ];
  return (
    <PanelCard
      title="Keyword cannibalisation"
      description="Queries where several of your URLs shared observed Search Console clicks and impressions. Canonicalised duplicates are merged before comparison."
      actions={<Selector label="Window" value={days} onChange={(v) => typeof v === 'string' && setDays(v)} options={[{ value: '28', label: 'Last 28 days' }, { value: '90', label: 'Last 90 days' }]} />}
    >
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      <LoadState state={state} isEmpty={!state.data?.findings.length} emptyTitle="No cannibalisation found" emptyDescription="Needs imported or connected Search Console query-page rows for this window.">
        <Table idKey="query" density="compact" data={state.data?.findings ?? []} columns={columns} />
      </LoadState>
    </PanelCard>
  );
}

function RankHistory({ projectId }: { projectId: string }) {
  const canRun = useCan('research:run');
  const [device, setDevice] = useState('');
  const state = useV21Load<{ series: RankSeries[]; totalRows: number }>(`${pid(projectId)}/research/rank-snapshots${device ? `?device=${device}` : ''}`);
  const [term, setTerm] = useState('');
  const [rank, setRank] = useState('');
  const [url, setUrl] = useState('');
  const [snapDevice, setSnapDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [location, setLocation] = useState('');
  const { busy, notice, setNotice, run } = useAction();
  const record = () =>
    run(async () => {
      const parsed = rank.trim() ? Number(rank) : null;
      if (parsed !== null && (!Number.isInteger(parsed) || parsed < 1)) throw new Error('Rank must be a whole number from 1, or blank when not ranking.');
      const r = await apiFetch<{ inserted: number }>(
        `${pid(projectId)}/research/rank-snapshots`,
        post({ snapshots: [{ term: term.trim(), device: snapDevice, rank: parsed, observedUrl: url.trim() || null, location: location.trim() || null, dataOrigin: 'imported' }] }),
      );
      setTerm('');
      setRank('');
      setUrl('');
      await state.reload();
      return r;
    }, 'Imported rank observation stored.');
  const columns: TableColumn<RankSeries>[] = [
    {
      key: 'term',
      header: 'Keyword',
      renderCell: (s) => (
        <Stack gap={0}>
          <Text size="sm" weight="medium">{s.term}</Text>
          <Text size="xsm" color="secondary">{[s.engine, s.market, s.device, s.language, s.location].filter(Boolean).join(' · ')}</Text>
        </Stack>
      ),
    },
    { key: 'latest', header: 'Latest', align: 'end', renderCell: (s) => <Text size="sm" weight="semibold">{s.points.at(-1)?.rank ?? 'Not ranking'}</Text> },
    {
      key: 'change',
      header: 'Change',
      align: 'end',
      renderCell: (s) => {
        const a = s.points.at(-2)?.rank;
        const b = s.points.at(-1)?.rank;
        if (a == null || b == null) return <Text size="sm" color="secondary">—</Text>;
        const d = a - b;
        return <Token size="sm" color={d > 0 ? 'green' : d < 0 ? 'red' : 'default'} label={d === 0 ? 'No change' : `${d > 0 ? '+' : ''}${d}`} />;
      },
    },
    { key: 'hist', header: 'History (oldest → newest)', renderCell: (s) => <Text size="xsm" color="secondary">{s.points.slice(-8).map((p) => p.rank ?? '–').join(' → ')}</Text> },
    { key: 'src', header: 'Source', renderCell: (s) => <Token size="sm" label={s.points.at(-1)?.dataOrigin.replaceAll('_', ' ') ?? '—'} /> },
  ];
  return (
    <PanelCard
      title="Rank history by device and location"
      description="Each series keeps engine, market, device, language and location separate so desktop and mobile positions are never blended."
      actions={<Selector label="Device" value={device} onChange={(v) => typeof v === 'string' && setDevice(v)} options={[{ value: '', label: 'All devices' }, { value: 'desktop', label: 'Desktop' }, { value: 'mobile', label: 'Mobile' }]} />}
    >
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      <LoadState state={state} isEmpty={!state.data?.series.length} emptyTitle="No rank history yet" emptyDescription="Rank checks and imported rank observations appear here as separate series.">
        <Table idKey="seriesKey" density="compact" data={state.data?.series ?? []} columns={columns} />
      </LoadState>
      {canRun && (
        <>
          <Divider />
          <Text size="sm" weight="medium">Import one observed position</Text>
          <Grid columns={{ minWidth: 160, max: 6 }} gap={2} align="end">
            <TextInput label="Keyword" value={term} onChange={setTerm} placeholder="drain jetting leeds" />
            <TextInput label="Rank (blank = not ranking)" value={rank} onChange={setRank} placeholder="4" />
            <TextInput label="Ranking URL" value={url} onChange={setUrl} placeholder="https://…" />
            <Selector label="Device" value={snapDevice} onChange={(v) => (v === 'desktop' || v === 'mobile') && setSnapDevice(v)} options={[{ value: 'desktop', label: 'Desktop' }, { value: 'mobile', label: 'Mobile' }]} />
            <TextInput label="Location (optional)" value={location} onChange={setLocation} placeholder="Leeds" />
            <Button label="Store observation" variant="secondary" isLoading={busy} isDisabled={!term.trim()} onClick={() => void record()} />
          </Grid>
        </>
      )}
    </PanelCard>
  );
}

type DomainGraphRow = { domain: string; activeLinks: number; lostLinks: number; dofollowLinks: number; maxDomainRank: number | null; uniqueTargets: number };
type IntersectRow = { referringDomain: string; competitorCount: number; competitorsLinked: string[]; sampleUrls: string[]; maxDomainRank: number | null };
type MentionRow = { observationId: string; engine: string; query: string; observedAt: string; dataOrigin: string; thirdPartyCitedDomains: string[]; excerpt: string };
type ProspectRow = { id: string; kind: string; referringDomain: string; referringUrl: string | null; targetUrl: string; status: string; draftPitch: string | null; approvedAt: string | null; notes: string | null };

/** Research → "Authority & digital PR". */
export function V21AuthorityPanel({ projectId, primaryDomain }: { projectId: string; primaryDomain?: string }) {
  const [prospectsVersion, setProspectsVersion] = useState(0);
  return (
    <Stack gap={4}>
      <BacklinkGraph projectId={projectId} />
      <LinkIntersect projectId={projectId} primaryDomain={primaryDomain} onProspect={() => setProspectsVersion((v) => v + 1)} />
      <UnlinkedMentions projectId={projectId} onProspect={() => setProspectsVersion((v) => v + 1)} />
      <Prospects key={prospectsVersion} projectId={projectId} />
    </Stack>
  );
}

function BacklinkGraph({ projectId }: { projectId: string }) {
  const state = useV21Load<{
    summary: { totalActiveLinks: number; totalLostLinks: number; referringDomains: number; dofollowRatioPct: number | null };
    topReferringDomains: DomainGraphRow[];
  }>(`${pid(projectId)}/authority/backlink-graph`);
  const columns: TableColumn<DomainGraphRow>[] = [
    { key: 'domain', header: 'Referring domain', renderCell: (r) => <Text size="sm" weight="medium">{r.domain}</Text> },
    { key: 'active', header: 'Active links', align: 'end', renderCell: (r) => <Text size="sm">{r.activeLinks}</Text> },
    { key: 'lost', header: 'Lost', align: 'end', renderCell: (r) => <Text size="sm">{r.lostLinks}</Text> },
    { key: 'df', header: 'Followed', align: 'end', renderCell: (r) => <Text size="sm">{r.dofollowLinks}</Text> },
    { key: 'targets', header: 'Pages linked', align: 'end', renderCell: (r) => <Text size="sm">{r.uniqueTargets}</Text> },
    { key: 'rank', header: 'Domain rank (provider)', align: 'end', renderCell: (r) => <Text size="sm">{r.maxDomainRank ?? '—'}</Text> },
  ];
  const s = state.data?.summary;
  return (
    <PanelCard title="Backlink graph" description="Built only from stored backlink records. Domain rank is shown exactly as the provider reported it, or — when unknown.">
      <LoadState state={state} isEmpty={!state.data?.topReferringDomains.length} emptyTitle="No backlinks recorded" emptyDescription="Run backlink research or import a backlink export to build the graph.">
        {s && (
          <Stack direction="horizontal" gap={1.5} wrap="wrap">
            <Token size="sm" label={`${s.referringDomains} referring domains`} />
            <Token size="sm" label={`${s.totalActiveLinks} active links`} />
            <Token size="sm" label={`${s.totalLostLinks} lost`} />
            <Token size="sm" label={`Followed ${fmtPct(s.dofollowRatioPct)}`} />
          </Stack>
        )}
        <Table idKey="domain" density="compact" data={state.data?.topReferringDomains ?? []} columns={columns} />
      </LoadState>
    </PanelCard>
  );
}


function LinkIntersect({ projectId, primaryDomain, onProspect }: { projectId: string; primaryDomain?: string; onProspect: () => void }) {
  const canRun = useCan('research:run');
  const [text, setText] = useState('');
  const [min, setMin] = useState('2');
  const [result, setResult] = useState<{ ownActiveReferringDomains: number; intersectCount: number; domains: IntersectRow[] } | null>(null);
  const { busy, notice, setNotice, run } = useAction();
  const parsed = useMemo(() => parseCompetitorLines(text), [text]);
  const analyse = () =>
    run(async () => {
      const r = await apiFetch<{ ownActiveReferringDomains: number; intersectCount: number; domains: IntersectRow[] }>(
        `${pid(projectId)}/authority/link-intersect`,
        post({ minCompetitors: Number(min), competitorBacklinks: parsed }),
      );
      setResult(r);
      return r;
    }, (r) => `${r.intersectCount} domains link to competitors but not to you.`);
  const addProspect = (row: IntersectRow) =>
    run(async () => {
      await apiFetch(
        `${pid(projectId)}/authority/prospects`,
        post({ kind: 'link_intersect', referringDomain: row.referringDomain, referringUrl: row.sampleUrls[0], targetUrl: primaryDomain ? `https://${primaryDomain}/` : row.sampleUrls[0] ?? `https://${row.referringDomain}/`, evidence: { competitorsLinked: row.competitorsLinked } }),
      );
      onProspect();
    }, `${row.referringDomain} added to prospects for human review.`);
  const columns: TableColumn<IntersectRow>[] = [
    { key: 'd', header: 'Referring domain', renderCell: (r) => <Text size="sm" weight="medium">{r.referringDomain}</Text> },
    { key: 'c', header: 'Links to', renderCell: (r) => <Text size="xsm">{r.competitorsLinked.join(', ')}</Text> },
    { key: 'r', header: 'Domain rank (provider)', align: 'end', renderCell: (r) => <Text size="sm">{r.maxDomainRank ?? '—'}</Text> },
    ...(canRun ? [{ key: 'a', header: 'Action', align: 'end' as const, renderCell: (r: IntersectRow) => <Button size="sm" variant="ghost" label="Add prospect" isDisabled={busy} onClick={() => void addProspect(r)} /> }] : []),
  ];
  return (
    <PanelCard title="Link intersect" description="Paste referring domains from your own competitor backlink exports. Ownvero Rank compares them with your stored active backlinks; nothing is fetched or estimated.">
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      <Grid columns={{ minWidth: 220, max: 3 }} gap={2} align="end">
        <TextArea label="Competitor referring domains" description="One competitor per line: competitor.com: domain-a.com, domain-b.com" value={text} onChange={setText} rows={4} />
        <Selector label="Minimum competitors" value={min} onChange={(v) => typeof v === 'string' && setMin(v)} options={[{ value: '1', label: '1 or more' }, { value: '2', label: '2 or more' }, { value: '3', label: '3 or more' }]} />
        <Button label="Find gaps" variant="secondary" isLoading={busy} isDisabled={!parsed.length} onClick={() => void analyse()} />
      </Grid>
      {result && (
        <Table
          idKey="referringDomain"
          density="compact"
          data={result.domains}
          columns={columns}
        />
      )}
    </PanelCard>
  );
}

function UnlinkedMentions({ projectId, onProspect }: { projectId: string; onProspect: () => void }) {
  const canRun = useCan('research:run');
  const state = useV21Load<{ primaryDomain: string; unlinkedMentionCount: number; mentions: MentionRow[] }>(`${pid(projectId)}/authority/unlinked-mentions`);
  const { busy, notice, setNotice, run } = useAction();
  const add = (m: MentionRow, domain: string) =>
    run(async () => {
      await apiFetch(
        `${pid(projectId)}/authority/prospects`,
        post({ kind: 'unlinked_mention', referringDomain: domain, targetUrl: `https://${state.data?.primaryDomain ?? ''}/`, evidence: { observationId: m.observationId, engine: m.engine, query: m.query } }),
      );
      onProspect();
    }, `${domain} added to prospects for human review.`);
  const columns: TableColumn<MentionRow>[] = [
    {
      key: 'q',
      header: 'AI answer',
      renderCell: (m) => (
        <Stack gap={0}>
          <Text size="sm" weight="medium">{m.query}</Text>
          <Text size="xsm" color="secondary">{m.engine} · {m.observedAt.slice(0, 10)} · {m.dataOrigin.replaceAll('_', ' ')}</Text>
        </Stack>
      ),
    },
    { key: 'e', header: 'Excerpt', renderCell: (m) => <Text size="xsm" maxLines={2}>{m.excerpt}</Text> },
    {
      key: 'd',
      header: 'Cited instead',
      renderCell: (m) =>
        m.thirdPartyCitedDomains.length ? (
          <Stack direction="horizontal" gap={1} wrap="wrap">
            {m.thirdPartyCitedDomains.slice(0, 4).map((d) =>
              canRun ? <Button key={d} size="sm" variant="ghost" label={`Prospect ${d}`} isDisabled={busy} onClick={() => void add(m, d)} /> : <Token key={d} size="sm" label={d} />,
            )}
          </Stack>
        ) : (
          <Text size="xsm" color="secondary">No third-party citation</Text>
        ),
    },
  ];
  return (
    <PanelCard title="Unlinked brand mentions in AI answers" description="Answers that mention your brand without citing your site, with the domains cited instead.">
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      <LoadState state={state} isEmpty={!state.data?.mentions.length} emptyTitle="No unlinked mentions" emptyDescription="Appears after AI visibility checks record answers that mention you without a citation.">
        <Table idKey="observationId" density="compact" data={state.data?.mentions ?? []} columns={columns} />
      </LoadState>
    </PanelCard>
  );
}

function Prospects({ projectId }: { projectId: string }) {
  const canResearch = useCan('research:run');
  const canWrite = useCan('content:write');
  const canApprove = useCan('content:approve');
  const state = useV21Load<{ prospects: ProspectRow[] }>(`${pid(projectId)}/authority/prospects`);
  const [domain, setDomain] = useState('');
  const [target, setTarget] = useState('');
  const [kind, setKind] = useState('unlinked_mention');
  const [pitchFor, setPitchFor] = useState<ProspectRow | null>(null);
  const [pitch, setPitch] = useState('');
  const [endpoint, setEndpoint] = useState('');
  const { busy, notice, setNotice, run } = useAction();
  const patch = (id: string, body: Record<string, unknown>, text: string) =>
    run(async () => {
      await apiFetch(`${pid(projectId)}/authority/prospects/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) });
      await state.reload();
    }, text);
  const create = () =>
    run(async () => {
      await apiFetch(`${pid(projectId)}/authority/prospects`, post({ kind, referringDomain: domain.trim(), targetUrl: target.trim() }));
      setDomain('');
      setTarget('');
      await state.reload();
    }, 'Prospect recorded for human review.');
  const handoff = (id: string) =>
    run(async () => {
      await apiFetch(`${pid(projectId)}/integrations/ownvero-leads/handoff`, post({ prospectId: id, endpointUrl: endpoint.trim() }));
      await state.reload();
    }, 'Approved prospect delivered with a signed receipt.');
  const exportCsv = () => run(() => downloadProtected(`${pid(projectId)}/integrations/ownvero-leads/export.csv`, 'ownvero-rank-ownvero-leads.csv'), 'Ownvero Leads import file downloaded. Import it in Ownvero Leads → Import.');
  const columns: TableColumn<ProspectRow>[] = [
    {
      key: 'd',
      header: 'Prospect',
      renderCell: (r) => (
        <Stack gap={0}>
          <Text size="sm" weight="medium">{r.referringDomain}</Text>
          <Text size="xsm" color="secondary" wordBreak="break-all">→ {r.targetUrl}</Text>
        </Stack>
      ),
    },
    { key: 'k', header: 'Source', renderCell: (r) => <Token size="sm" label={r.kind.replaceAll('_', ' ')} /> },
    { key: 's', header: 'Status', renderCell: (r) => <Token size="sm" color={r.status === 'approved' || r.status === 'reclaimed' ? 'green' : r.status === 'dismissed' ? 'default' : 'blue'} label={r.status.replaceAll('_', ' ')} /> },
    { key: 'p', header: 'Pitch', renderCell: (r) => <Text size="xsm" color="secondary" maxLines={2}>{r.draftPitch ?? 'No draft yet'}</Text> },
    {
      key: 'a',
      header: 'Actions',
      align: 'end',
      renderCell: (r) => (
        <Stack direction="horizontal" gap={1} justify="end" wrap="wrap">
          {canWrite && ['identified', 'in_review'].includes(r.status) && (
            <Button size="sm" variant="ghost" label="Edit pitch" isDisabled={busy} onClick={() => { setPitchFor(r); setPitch(r.draftPitch ?? ''); }} />
          )}
          {canApprove && ['identified', 'in_review'].includes(r.status) && (
            <Button size="sm" variant="secondary" label="Approve" isDisabled={busy} onClick={() => void patch(r.id, { status: 'approved' }, 'Prospect approved for outreach.')} />
          )}
          {canApprove && r.status === 'approved' && (
            <Button size="sm" variant="ghost" label="Mark contacted" isDisabled={busy} onClick={() => void patch(r.id, { status: 'sent_manual' }, 'Manual outreach recorded.')} />
          )}
          {canApprove && r.status === 'approved' && endpoint.trim() && (
            <Button size="sm" variant="secondary" label="Send via relay" isDisabled={busy} onClick={() => void handoff(r.id)} />
          )}
          {canWrite && !['dismissed', 'reclaimed'].includes(r.status) && (
            <Button size="sm" variant="ghost" label="Dismiss" isDisabled={busy} onClick={() => void patch(r.id, { status: 'dismissed' }, 'Prospect dismissed.')} />
          )}
        </Stack>
      ),
    },
  ];
  return (
    <PanelCard
      title="Digital PR prospects"
      description="Every prospect needs human approval before outreach. Approved prospects export to Ownvero Leads as an import file, or go to a signed relay endpoint you control."
      actions={canApprove ? <Button label="Export for Ownvero Leads" variant="secondary" isLoading={busy} onClick={() => void exportCsv()} /> : undefined}
    >
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      <LoadState state={state} isEmpty={!state.data?.prospects.length && !canResearch} emptyTitle="No prospects yet">
        {canResearch && (
          <Grid columns={{ minWidth: 180, max: 4 }} gap={2} align="end">
            <TextInput label="Referring domain" value={domain} onChange={setDomain} placeholder="trade-journal.example" />
            <TextInput label="Your target URL" value={target} onChange={setTarget} placeholder="https://…" />
            <Selector label="Source" value={kind} onChange={(v) => typeof v === 'string' && setKind(v)} options={[
              { value: 'unlinked_mention', label: 'Unlinked mention' },
              { value: 'link_intersect', label: 'Link intersect' },
              { value: 'broken_backlink', label: 'Broken backlink' },
              { value: 'lost_link', label: 'Lost link' },
            ]} />
            <Button label="Add prospect" variant="secondary" isLoading={busy} isDisabled={!domain.trim() || !target.trim()} onClick={() => void create()} />
          </Grid>
        )}
        {pitchFor && (
          <Stack gap={2}>
            <TextArea label={`Outreach pitch for ${pitchFor.referringDomain}`} value={pitch} onChange={setPitch} rows={4} />
            <Stack direction="horizontal" gap={2}>
              <Button label="Save pitch" variant="secondary" isDisabled={busy || !pitch.trim()} onClick={() => void patch(pitchFor.id, { draftPitch: pitch.trim(), status: 'in_review' }, 'Pitch saved for review.').then(() => setPitchFor(null))} />
              <Button label="Cancel" variant="ghost" onClick={() => setPitchFor(null)} />
            </Stack>
          </Stack>
        )}
        {canApprove && (
          <TextInput label="Signed relay endpoint (optional)" description="HTTPS endpoint you operate that verifies x-ownvero-rank-signature. Leave blank to use the Ownvero Leads import file." value={endpoint} onChange={setEndpoint} placeholder="https://relay.example/ownvero-leads" />
        )}
        <Table idKey="id" density="compact" data={state.data?.prospects ?? []} columns={columns} emptyState={false} />
      </LoadState>
    </PanelCard>
  );
}
