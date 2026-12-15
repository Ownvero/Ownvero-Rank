import { useEffect, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { Grid } from '@astryxdesign/core/Grid';
import { Selector } from '@astryxdesign/core/Selector';
import { Stack } from '@astryxdesign/core/Stack';
import { Table, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Token } from '@astryxdesign/core/Token';
import { apiFetch } from '../api.js';
import { LoadState, NoticeBanner, PanelCard, fmtCents, fmtPct, pid, post, useAction, useCan, useV21Load } from './V21Shared.js';

type Annotation = { id: string; day: string; note: string; category: string };
type KpiDashboardSummary = {
  id: string;
  name: string;
  description: string | null;
  widgets: Array<{ id: string; label: string; metric: string; targetValue?: number | null }>;
  annotations: Annotation[];
};
type EvaluatedWidget = { id: string; label: string; metric: string; value: number | null; source: string; targetValue?: number | null; targetMet: boolean | null };
type KgNodeRow = { id: string; nodeType: string; nodeKey: string; label: string; authorityScore: number };
type WorkloadRow = {
  projectId: string;
  projectName: string;
  primaryDomain: string;
  monthlyBudgetCents: number;
  monthlySpendCents: number;
  openOpportunities: number;
  pendingApprovals: number;
  draftDocuments: number;
  activeSchedules: number;
  openProspects: number;
  pendingReviews: number;
};
type ProfitRow = {
  projectId: string;
  projectName: string;
  currency: string;
  monthlyRetainerCents: number | null;
  totalCostCents: number;
  grossProfitCents: number | null;
  grossMarginPct: number | null;
  targetMarginPct: number | null;
  onTarget: boolean | null;
};

export const KPI_METRIC_OPTIONS = [
  { value: 'avg_readiness', label: 'Average page readiness' },
  { value: 'pages_audited', label: 'Pages audited' },
  { value: 'total_defects', label: 'Technical defects' },
  { value: 'tracked_keywords', label: 'Tracked keywords' },
  { value: 'top10_keywords', label: 'Top-10 keywords' },
  { value: 'ai_mention_rate', label: 'AI mention rate (%)' },
  { value: 'ai_citation_rate', label: 'AI citation rate (%)' },
  { value: 'referring_domains', label: 'Referring domains' },
  { value: 'gsc_clicks_30d', label: 'GSC clicks (30d)' },
  { value: 'gsc_impressions_30d', label: 'GSC impressions (30d)' },
  { value: 'conversions_30d', label: 'Conversions (30d)' },
  { value: 'revenue_cents_30d', label: 'Revenue cents (30d)' },
  { value: 'open_opportunities', label: 'Open opportunities' },
  { value: 'published_docs', label: 'Published content docs' },
];

export function V21OverviewPanels({ projectId }: { projectId: string; canEdit?: boolean }) {
  return (
    <Stack gap={4}>
      <KpiBuilder projectId={projectId} />
      <KnowledgeGraph projectId={projectId} />
      <PortfolioIntelligence projectId={projectId} />
    </Stack>
  );
}

function KpiBuilder({ projectId }: { projectId: string }) {
  const canEdit = useCan('research:run');
  const boards = useV21Load<{ dashboards: KpiDashboardSummary[] }>(`${pid(projectId)}/kpi-dashboards`);
  const [activeId, setActiveId] = useState('');
  const [evaluated, setEvaluated] = useState<{ widgets: EvaluatedWidget[]; annotations: Annotation[]; evaluatedAt: string } | null>(null);
  const [name, setName] = useState('');
  const [metrics, setMetrics] = useState<string[]>(['avg_readiness', 'referring_domains', 'gsc_clicks_30d']);
  const [target, setTarget] = useState('');
  const [note, setNote] = useState('');
  const { busy, notice, setNotice, run } = useAction();
  const list = boards.data?.dashboards ?? [];

  useEffect(() => {
    if (list.length && !list.some((d) => d.id === activeId)) setActiveId(list[0]!.id);
    if (!list.length) setActiveId('');
  }, [list, activeId]);

  useEffect(() => {
    if (!activeId) return setEvaluated(null);
    let live = true;
    apiFetch<{ widgets: EvaluatedWidget[]; annotations: Annotation[]; evaluatedAt: string }>(`${pid(projectId)}/kpi-dashboards/${encodeURIComponent(activeId)}/evaluate`)
      .then((r) => live && setEvaluated(r))
      .catch((err: Error) => live && setNotice({ status: 'error', text: err.message }));
    return () => {
      live = false;
    };
  }, [projectId, activeId, setNotice]);

  const create = () =>
    run(async () => {
      const t = target.trim() ? Number(target) : null;
      const res = await apiFetch<{ dashboard: KpiDashboardSummary }>(
        `${pid(projectId)}/kpi-dashboards`,
        post({
          name: name.trim(),
          widgets: metrics.map((m, i) => ({
            label: KPI_METRIC_OPTIONS.find((o) => o.value === m)?.label ?? m,
            metric: m,
            targetValue: i === 0 && t !== null && Number.isFinite(t) ? t : null,
          })),
        }),
      );
      setName('');
      await boards.reload();
      setActiveId(res.dashboard.id);
      return res;
    }, (r) => `KPI board "${r.dashboard.name}" saved.`);

  const remove = () =>
    run(async () => {
      await apiFetch(`${pid(projectId)}/kpi-dashboards/${encodeURIComponent(activeId)}`, { method: 'DELETE' });
      setActiveId('');
      await boards.reload();
    }, 'KPI board deleted.');

  const annotate = () =>
    run(async () => {
      const res = await apiFetch<{ annotations: Annotation[] }>(
        `${pid(projectId)}/kpi-dashboards/${encodeURIComponent(activeId)}/annotations`,
        post({ day: new Date().toISOString().slice(0, 10), note: note.trim(), category: 'change' }),
      );
      setEvaluated((e) => (e ? { ...e, annotations: res.annotations } : e));
      setNote('');
    }, 'Annotation recorded.');

  return (
    <PanelCard
      title="Executive KPI builder"
      description="Each figure is computed from stored observations with its source shown. Metrics with no observations stay blank (—) rather than estimated."
      actions={
        list.length > 0 ? (
          <Selector label="KPI board" value={activeId} onChange={(v) => typeof v === 'string' && setActiveId(v)} options={list.map((d) => ({ value: d.id, label: d.name }))} />
        ) : undefined
      }
    >
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      <LoadState state={boards} isEmpty={!list.length && !canEdit} emptyTitle="No KPI boards yet" emptyDescription="An editor or analyst can build the first board.">
        {canEdit && (
          <Grid columns={{ minWidth: 180, max: 4 }} gap={2} align="end">
            <TextInput label="Board name" value={name} onChange={setName} placeholder="Quarterly executive KPIs" />
            {[0, 1, 2].map((i) => (
              <Selector
                key={i}
                label={i === 0 ? 'Primary metric' : `Metric ${i + 1}`}
                value={metrics[i] ?? ''}
                onChange={(v) => typeof v === 'string' && setMetrics((m) => m.map((x, j) => (j === i ? v : x)))}
                options={KPI_METRIC_OPTIONS}
              />
            ))}
            <TextInput label="Primary target (optional)" value={target} onChange={setTarget} placeholder="85" />
            <Button label="Save KPI board" variant="secondary" isLoading={busy} isDisabled={!name.trim()} onClick={() => void create()} />
          </Grid>
        )}
        {!list.length && canEdit && <Text size="sm" color="secondary">No boards yet. Name a board and choose up to three metrics.</Text>}
        {evaluated && (
          <Grid columns={{ minWidth: 180, max: 4 }} gap={2}>
            {evaluated.widgets.map((w) => (
              <Card key={w.id} padding={3}>
                <Stack gap={1}>
                  <Text size="xsm" color="secondary">{w.label}</Text>
                  <Text size="lg" weight="semibold">{w.value === null ? '—' : w.value.toLocaleString()}</Text>
                  <Stack direction="horizontal" justify="between" align="center" gap={1} wrap="wrap">
                    <Text size="xsm" color="secondary">{w.source}</Text>
                    {w.targetMet !== null && <Token size="sm" color={w.targetMet ? 'green' : 'yellow'} label={w.targetMet ? 'On target' : 'Below target'} />}
                  </Stack>
                </Stack>
              </Card>
            ))}
          </Grid>
        )}
        {activeId && canEdit && (
          <>
            <Divider />
            <Stack direction="horizontal" align="end" wrap="wrap" gap={2}>
              <TextInput label="Timeline annotation" value={note} onChange={setNote} placeholder="Launched the relining service hub" />
              <Button label="Record annotation" variant="ghost" isDisabled={busy || !note.trim()} onClick={() => void annotate()} />
              <Button label="Delete board" variant="destructive" isDisabled={busy} onClick={() => void remove()} />
            </Stack>
          </>
        )}
        {evaluated && evaluated.annotations.length > 0 && (
          <Stack gap={1}>
            {evaluated.annotations.slice(-5).map((a) => (
              <Text key={a.id} size="xsm" color="secondary">{a.day} · {a.category}: {a.note}</Text>
            ))}
          </Stack>
        )}
      </LoadState>
    </PanelCard>
  );
}

function KnowledgeGraph({ projectId }: { projectId: string }) {
  const canRebuild = useCan('research:run');
  const kg = useV21Load<{ nodeCount: number; edgeCount: number; countsByType: Record<string, number>; nodes: KgNodeRow[] }>(`${pid(projectId)}/intelligence/knowledge-graph`);
  const { busy, notice, setNotice, run } = useAction();
  const rebuild = () =>
    run(async () => {
      const r = await apiFetch<{ nodeCount: number; edgeCount: number }>(`${pid(projectId)}/intelligence/knowledge-graph/rebuild`, post());
      await kg.reload();
      return r;
    }, (r) => `Knowledge graph rebuilt: ${r.nodeCount} entities, ${r.edgeCount} relationships.`);
  const columns: TableColumn<KgNodeRow>[] = [
    { key: 'type', header: 'Entity type', renderCell: (r) => <Token size="sm" label={r.nodeType.replaceAll('_', ' ')} /> },
    { key: 'label', header: 'Entity', renderCell: (r) => <Text size="sm" weight="medium" wordBreak="break-all">{r.label}</Text> },
    { key: 'score', header: 'Graph weight', align: 'end', renderCell: (r) => <Text size="sm">{r.authorityScore.toFixed(1)}</Text> },
  ];
  return (
    <PanelCard
      title="Strategy knowledge graph"
      description="Relationships between pages, keywords, topics, referring domains, AI citations and actions, rebuilt from stored evidence."
      actions={canRebuild ? <Button label="Rebuild graph" variant="secondary" isLoading={busy} onClick={() => void rebuild()} /> : undefined}
    >
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      <LoadState state={kg} isEmpty={!kg.data?.nodeCount} emptyTitle="Graph not built yet" emptyDescription="Rebuild the graph after crawls, keyword research or AI visibility checks.">
        {kg.data && (
          <Stack gap={2}>
            <Stack direction="horizontal" gap={1.5} wrap="wrap">
              <Token size="sm" label={`${kg.data.nodeCount} entities`} />
              <Token size="sm" label={`${kg.data.edgeCount} relationships`} />
              {Object.entries(kg.data.countsByType).map(([k, v]) => (
                <Token key={k} size="sm" label={`${k.replaceAll('_', ' ')}: ${v}`} />
              ))}
            </Stack>
            <Table idKey="id" density="compact" data={kg.data.nodes.slice(0, 15)} columns={columns} />
          </Stack>
        )}
      </LoadState>
    </PanelCard>
  );
}

function PortfolioIntelligence({ projectId }: { projectId: string }) {
  const workload = useV21Load<{ projectCount: number; totals: Record<string, number>; projects: WorkloadRow[] }>('/api/agency/workload');
  const profit = useV21Load<{ projects: ProfitRow[]; totalsByCurrency: Record<string, { retainerCents: number; totalCostCents: number; grossProfitCents: number }> }>('/api/agency/profitability');
  const margins = new Map((profit.data?.projects ?? []).map((p) => [p.projectId, p]));
  const columns: TableColumn<WorkloadRow>[] = [
    {
      key: 'name',
      header: 'Project',
      renderCell: (r) => (
        <Stack gap={0}>
          <Text size="sm" weight={r.projectId === projectId ? 'semibold' : 'medium'}>{r.projectName}</Text>
          <Text size="xsm" color="secondary">{r.primaryDomain}</Text>
        </Stack>
      ),
    },
    { key: 'opps', header: 'Open actions', align: 'end', renderCell: (r) => <Text size="sm">{r.openOpportunities}</Text> },
    { key: 'appr', header: 'Approvals', align: 'end', renderCell: (r) => <Text size="sm">{r.pendingApprovals}</Text> },
    { key: 'docs', header: 'Drafts', align: 'end', renderCell: (r) => <Text size="sm">{r.draftDocuments}</Text> },
    { key: 'pr', header: 'Prospects', align: 'end', renderCell: (r) => <Text size="sm">{r.openProspects}</Text> },
    { key: 'rev', header: 'Reviews', align: 'end', renderCell: (r) => <Text size="sm">{r.pendingReviews}</Text> },
    { key: 'spend', header: 'Spend / budget', align: 'end', renderCell: (r) => <Text size="sm">{fmtCents(r.monthlySpendCents)} / {fmtCents(r.monthlyBudgetCents)}</Text> },
    {
      key: 'margin',
      header: 'Gross margin',
      align: 'end',
      renderCell: (r) => {
        const m = margins.get(r.projectId);
        if (!m || m.grossMarginPct === null) return <Text size="sm" color="secondary">No billing profile</Text>;
        return <Token size="sm" color={m.onTarget === false ? 'yellow' : 'green'} label={fmtPct(m.grossMarginPct)} />;
      },
    },
  ];
  return (
    <PanelCard title="Portfolio intelligence" description="Workload and profitability across every project you can access. Margins appear only where a billing profile is recorded.">
      <LoadState state={workload} isEmpty={!workload.data?.projects.length} emptyTitle="No projects in your portfolio">
        {workload.data && (
          <Stack gap={2}>
            <Stack direction="horizontal" gap={1.5} wrap="wrap">
              <Token size="sm" label={`${workload.data.projectCount} projects`} />
              {Object.entries(workload.data.totals).map(([k, v]) => (
                <Token key={k} size="sm" label={`${k.replace(/([A-Z])/g, ' $1').toLowerCase()}: ${v}`} />
              ))}
            </Stack>
            <Table idKey="projectId" density="compact" data={workload.data.projects} columns={columns} />
          </Stack>
        )}
      </LoadState>
    </PanelCard>
  );
}
