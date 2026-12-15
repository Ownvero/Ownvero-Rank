import { useEffect, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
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

type KpiDashboardSummary = {
  id: string;
  name: string;
  description: string | null;
  widgets: Array<{ id: string; label: string; metric: string; targetValue?: number | null }>;
  annotations: Array<{ id: string; day: string; note: string; category: string }>;
};

type EvaluatedWidget = {
  id: string;
  label: string;
  metric: string;
  value: number | null;
  source: string;
  targetValue?: number | null;
  targetMet: boolean | null;
};

type KgNodeRow = {
  id: string;
  nodeType: string;
  nodeKey: string;
  label: string;
  authorityScore: number;
};

const KPI_METRIC_OPTIONS = [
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

export function V21OverviewPanels({
  projectId,
  canEdit,
}: {
  projectId: string;
  canEdit: boolean;
}) {
  const [dashboards, setDashboards] = useState<KpiDashboardSummary[]>([]);
  const [activeDashId, setActiveDashId] = useState<string>('');
  const [evalWidgets, setEvalWidgets] = useState<EvaluatedWidget[]>([]);
  const [annotations, setAnnotations] = useState<Array<{ id: string; day: string; note: string; category: string }>>([]);
  const [newName, setNewName] = useState('');
  const [newMetric, setNewMetric] = useState('avg_readiness');
  const [newTarget, setNewTarget] = useState('85');
  const [noteText, setNoteText] = useState('');
  const [kg, setKg] = useState<{ nodeCount: number; edgeCount: number; countsByType: Record<string, number>; nodes: KgNodeRow[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ status: 'info' | 'error'; text: string } | null>(null);

  const loadDashboards = async () => {
    try {
      const res = await apiFetch<{ dashboards: KpiDashboardSummary[] }>(`/api/projects/${encodeURIComponent(projectId)}/kpi-dashboards`);
      setDashboards(res.dashboards);
      if (res.dashboards.length && !res.dashboards.some((d) => d.id === activeDashId)) {
        setActiveDashId(res.dashboards[0]!.id);
      }
    } catch {
      // keep silent if unavailable
    }
  };

  const loadKg = async () => {
    try {
      const res = await apiFetch<{ nodeCount: number; edgeCount: number; countsByType: Record<string, number>; nodes: KgNodeRow[] }>(
        `/api/projects/${encodeURIComponent(projectId)}/intelligence/knowledge-graph`,
      );
      setKg(res);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadDashboards();
    void loadKg();
  }, [projectId]);

  useEffect(() => {
    if (!activeDashId) {
      setEvalWidgets([]);
      setAnnotations([]);
      return;
    }
    void apiFetch<{ widgets: EvaluatedWidget[]; annotations: Array<{ id: string; day: string; note: string; category: string }> }>(
      `/api/projects/${encodeURIComponent(projectId)}/kpi-dashboards/${encodeURIComponent(activeDashId)}/evaluate`,
    )
      .then((res) => {
        setEvalWidgets(res.widgets);
        setAnnotations(res.annotations);
      })
      .catch(() => {});
  }, [projectId, activeDashId]);

  async function createDashboard() {
    if (!newName.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const parsedTarget = newTarget.trim() ? Number(newTarget) : null;
      const metricLabel = KPI_METRIC_OPTIONS.find((o) => o.value === newMetric)?.label ?? newMetric;
      const res = await apiFetch<{ dashboard: KpiDashboardSummary }>(`/api/projects/${encodeURIComponent(projectId)}/kpi-dashboards`, {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          widgets: [
            { label: metricLabel, metric: newMetric, targetValue: Number.isFinite(parsedTarget) ? parsedTarget : null },
            { label: 'Referring domains', metric: 'referring_domains' },
            { label: 'GSC clicks (30d)', metric: 'gsc_clicks_30d' },
          ],
        }),
      });
      setNewName('');
      await loadDashboards();
      setActiveDashId(res.dashboard.id);
      setNotice({ status: 'info', text: `KPI dashboard "${res.dashboard.name}" saved.` });
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to save KPI dashboard.' });
    } finally {
      setBusy(false);
    }
  }

  async function addAnnotation() {
    if (!activeDashId || !noteText.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await apiFetch<{ annotations: Array<{ id: string; day: string; note: string; category: string }> }>(
        `/api/projects/${encodeURIComponent(projectId)}/kpi-dashboards/${encodeURIComponent(activeDashId)}/annotations`,
        {
          method: 'POST',
          body: JSON.stringify({ day: new Date().toISOString().slice(0, 10), note: noteText.trim(), category: 'change' }),
        },
      );
      setAnnotations(res.annotations);
      setNoteText('');
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to add annotation.' });
    } finally {
      setBusy(false);
    }
  }

  async function rebuildKg() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await apiFetch<{ nodeCount: number; edgeCount: number }>(
        `/api/projects/${encodeURIComponent(projectId)}/intelligence/knowledge-graph/rebuild`,
        { method: 'POST' },
      );
      await loadKg();
      setNotice({ status: 'info', text: `Knowledge graph rebuilt (${res.nodeCount} nodes, ${res.edgeCount} edges).` });
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to rebuild knowledge graph.' });
    } finally {
      setBusy(false);
    }
  }

  const kgColumns: TableColumn<KgNodeRow>[] = [
    { key: 'type', header: 'Entity type', renderCell: (r) => <Token size="sm" label={r.nodeType.replaceAll('_', ' ')} /> },
    { key: 'label', header: 'Entity', renderCell: (r) => <Text size="sm" weight="medium">{r.label}</Text> },
    { key: 'score', header: 'Authority', align: 'end', renderCell: (r) => <Text size="sm">{r.authorityScore.toFixed(1)}</Text> },
  ];

  return (
    <Stack gap={4}>
      {notice && <Banner status={notice.status} title={notice.status === 'error' ? 'Overview tool error' : 'Updated'} description={notice.text} />}
      <Card padding={4}>
        <Stack gap={3}>
          <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
            <Stack gap={1}>
              <Text size="base" weight="semibold">Executive KPI builder & annotations</Text>
              <Text size="sm" color="secondary">
                Build custom SQL-evaluated KPI views with explicit source provenance. Missing observations remain blank (—).
              </Text>
            </Stack>
            {dashboards.length > 0 && (
              <Selector
                label="Active KPI board"
                value={activeDashId}
                onChange={(v) => { if (typeof v === 'string') setActiveDashId(v); }}
                options={dashboards.map((d) => ({ value: d.id, label: d.name }))}
              />
            )}
          </Stack>
          {canEdit && (
            <Grid columns={{ minWidth: 160, max: 4 }} gap={2} align="end">
              <TextInput label="Board name" value={newName} onChange={setNewName} placeholder="Q1 Executive KPIs" />
              <Selector
                label="Primary metric"
                value={newMetric}
                onChange={(v) => { if (typeof v === 'string') setNewMetric(v); }}
                options={KPI_METRIC_OPTIONS}
              />
              <TextInput label="Target threshold" value={newTarget} onChange={setNewTarget} placeholder="85" />
              <Button label="Save KPI board" variant="secondary" isDisabled={busy || !newName.trim()} onClick={() => void createDashboard()} />
            </Grid>
          )}
          {evalWidgets.length > 0 && (
            <Grid columns={{ minWidth: 180, max: 4 }} gap={2}>
              {evalWidgets.map((w) => (
                <Card key={w.id} padding={3}>
                  <Stack gap={1}>
                    <Text size="xsm" color="secondary">{w.label}</Text>
                    <Text size="lg" weight="semibold">{w.value === null ? '—' : w.value.toLocaleString()}</Text>
                    <Stack direction="horizontal" justify="between" align="center" gap={1}>
                      <Text size="xsm" color="secondary">{w.source}</Text>
                      {w.targetMet !== null && (
                        <Token size="sm" color={w.targetMet ? 'green' : 'yellow'} label={w.targetMet ? 'On target' : 'Below target'} />
                      )}
                    </Stack>
                  </Stack>
                </Card>
              ))}
            </Grid>
          )}
          {activeDashId && canEdit && (
            <>
              <Divider />
              <Stack direction="horizontal" align="end" wrap="wrap" gap={2}>
                <TextInput label="Add timeline annotation" value={noteText} onChange={setNoteText} placeholder="Launched relining service hub" />
                <Button label="Record annotation" variant="ghost" isDisabled={busy || !noteText.trim()} onClick={() => void addAnnotation()} />
              </Stack>
            </>
          )}
          {annotations.length > 0 && (
            <Stack gap={1}>
              {annotations.slice(-5).map((a) => (
                <Text key={a.id} size="xsm" color="secondary">{a.day} · {a.category}: {a.note}</Text>
              ))}
            </Stack>
          )}
        </Stack>
      </Card>

      <Card padding={4}>
        <Stack gap={3}>
          <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
            <Stack gap={1}>
              <Text size="base" weight="semibold">Strategy knowledge graph</Text>
              <Text size="sm" color="secondary">
                Indexed relationships across pages, keywords, topics, referring domains, AI citations, and recommended actions.
              </Text>
            </Stack>
            {canEdit && (
              <Button label="Rebuild knowledge graph" variant="secondary" isDisabled={busy} onClick={() => void rebuildKg()} />
            )}
          </Stack>
          {kg && (
            <Stack direction="horizontal" gap={1.5} wrap="wrap">
              <Token size="sm" label={`${kg.nodeCount} nodes`} />
              <Token size="sm" label={`${kg.edgeCount} edges`} />
              {Object.entries(kg.countsByType).map(([k, v]) => (
                <Token key={k} size="sm" label={`${k.replaceAll('_', ' ')}: ${v}`} />
              ))}
            </Stack>
          )}
          {kg && kg.nodes.length > 0 && (
            <Table idKey="id" density="compact" data={kg.nodes.slice(0, 12)} columns={kgColumns} />
          )}
        </Stack>
      </Card>
    </Stack>
  );
}
