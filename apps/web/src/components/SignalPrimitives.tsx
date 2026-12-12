import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { useNavigation } from '../navigation.js';
import type { OverviewResponse } from '../api.js';
import { percentage } from '../evidence.js';
import React from 'react';
import { Card } from '@astryxdesign/core/Card';
import { Stack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { Token } from '@astryxdesign/core/Token';
import { Divider } from '@astryxdesign/core/Divider';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

/**
 * Calibrated provenance tag distinguishing live observations, imported data,
 * controlled simulations, and pilot seed datasets.
 */
export function OriginToken({ origin }: { origin: string }) {
  if (origin === 'live_observed') {
    return <Token label="Live" size="sm" />;
  }
  if (origin === 'provider_estimate') {
    return <Token label="Provider estimate" size="sm" />;
  }
  if (origin === 'imported') {
    return <Token label="Imported" size="sm" />;
  }
  if (origin === 'derived') {
    return <Token label="Derived" size="sm" />;
  }
  if (origin === 'simulated') {
    return <Token label="Simulated" size="sm" />;
  }
  if (origin === 'demo_seed') {
    return <Token label="Demo data" size="sm" />;
  }
  return <Token label="Unknown origin" size="sm" />;
}

/**
 * Unslop stat card: label, big tabular figure, comparison context.
 * Zero decorative icons, zero sparklines, zero gradients.
 */
export function StatMetric({
  label,
  value,
  comparison,
}: {
  label: string;
  value: string;
  comparison: string;
}) {
  return (
    <Card padding={4}>
      <Stack direction="vertical" gap={1.5}>
        <Text type="supporting" size="sm" color="secondary">
          {label}
        </Text>
        <Text type="display-3" size="2xl" weight="medium" hasTabularNumbers>
          {value}
        </Text>
        <Text type="supporting" size="xsm" color="secondary" hasTabularNumbers>
          {comparison}
        </Text>
      </Stack>
    </Card>
  );
}

export function EngineVisibilityChart({ data, observations = [], onInspect, embedded = false }: {
  data: Array<{ engine: string; mentionRate: number; citationRate: number; observations: number }>;
  embedded?: boolean;
  observations?: OverviewResponse['observations'];
  onInspect?: () => void;
}) {
  const { route, filter } = useNavigation();
  const daily = route.filters.chart === 'daily';
  const byDay = new Map<string, { count: number; mentions: number; citations: number }>();
  for (const o of observations) {
    const key = o.observedAt.slice(0, 10);
    const bucket = byDay.get(key) ?? { count: 0, mentions: 0, citations: 0 };
    bucket.count++; bucket.mentions += Number(o.mentioned); bucket.citations += Number(o.cited);
    byDay.set(key, bucket);
  }
  const formatted = daily
    ? [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([day, b]) => ({
      label: day.slice(5), observations: b.count, mentionRate: percentage(b.mentions, b.count)!, citationRate: percentage(b.citations, b.count)!,
    }))
    : data.map(o => ({ ...o, label: ({ chatgpt: 'ChatGPT', google_ai_overviews: 'AI Overviews', google_ai_mode: 'AI Mode',
        perplexity: 'Perplexity', claude: 'Claude', gemini: 'Gemini', copilot: 'Copilot', grok: 'Grok' } as Record<string, string>)[o.engine] ?? o.engine }));
  const bars = [
    ['mentionRate', 'Mentions', 'var(--color-icon-secondary)'],
    ['citationRate', 'Citations', 'var(--color-text-accent)'],
  ] as const;
  const chart = <Stack gap={3}>
    <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
      {!embedded && <Text as="h2" size="lg" weight="semibold">AI visibility</Text>}
      <Selector label="Chart grouping" size="sm" isLabelHidden value={daily ? 'daily' : 'engine'}
        onChange={v => filter({ chart: v }, true)} options={[{ value: 'engine', label: 'By engine' }, { value: 'daily', label: 'By day' }]} />
    </Stack>
    <Stack direction="horizontal" gap={3} wrap="wrap">
      <Text size="sm" color="secondary">● Mentions</Text><Text size="sm" color="accent">● Citations</Text>
      <Text size="sm" color="secondary">{observations.length} answers</Text>
    </Stack>
    {!formatted.length ? <Text size="sm" color="secondary">No AI answers match these dates and source. Select another range or run a visibility check.</Text> :
      <Stack height={Math.max(180, daily ? 184 : 41 * data.length)} width="100%">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={formatted} layout={daily ? 'horizontal' : 'vertical'} barGap={2} margin={{ top: 4, right: 14, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 4" horizontal={daily} vertical={!daily} stroke="var(--color-border)" />
            {daily ? <XAxis dataKey="label" tick={{fontSize: 11, fill:'var(--color-text-secondary)'}} axisLine={false} tickLine={false} /> :
              <XAxis type="number" domain={[0, 100]} tickFormatter={n => n + '%'} tick={{ fontSize: 11, fill: 'var(--color-text-secondary)' }} axisLine={false} tickLine={false} />}
            {daily ? <YAxis domain={[0, 100]} tickFormatter={n => n + '%'} width={38} axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: 'var(--color-text-secondary)' }} /> :
              <YAxis type="category" dataKey="label" width={88} axisLine={false} tickLine={false} interval={0} tick={{ fontSize: 12, fill: 'var(--color-text-secondary)' }} />}
            <Tooltip cursor={{ fill: 'var(--color-background-muted)' }} formatter={(value: number) => value + '%'}
              labelFormatter={(label, payload) => label + ' · n=' + (payload[0]?.payload.observations ?? 0)}
              contentStyle={{ background: 'var(--color-background-popover)', borderColor: 'var(--color-border)', borderRadius: 'var(--radius-element)' }}/>
            {bars.map(([key, name, color]) => <Bar key={key} dataKey={key} name={name} fill={color} isAnimationActive={false} radius={3} maxBarSize={daily ? 22 : 9} />)}
          </BarChart>
        </ResponsiveContainer>
      </Stack>}
    <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={1}>
      <Text size="sm" color="secondary">{daily ? 'Sampled days only · UTC' : 'Share of answers per engine'}</Text>
      {onInspect && <Button label="View evidence" variant="ghost" size="sm" onClick={onInspect} />}
    </Stack>
  </Stack>;
  return embedded ? chart : <Card padding={5}>{chart}</Card>;
}

/**
 * Search Knowledge Graph entity & relation summary panel (Astryx-native).
 */
export function KnowledgeGraphPanel({
  graph,
}: {
  graph: {
    nodes: Array<{ id: string; type: string; label: string }>;
    edges: Array<{ from: string; to: string; relation: string; weight: number; provenance?: string }>;
    stats: { nodeCount: number; edgeCount: number; byType: Record<string, number> };
  };
}) {
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  return (
    <Card padding={4}>
      <Stack direction="vertical" gap={3}>
        <Stack direction="vertical" gap={1.5}>
          <Stack direction="vertical" gap={0.5}>
            <Text type="large" size="base" weight="medium">
              Search knowledge graph
            </Text>
            <Text type="supporting" size="sm" color="secondary" hasTabularNumbers>
              {graph.stats.nodeCount} connected entities and {graph.stats.edgeCount} provenance edges
            </Text>
          </Stack>
          <Stack direction="horizontal" gap={1} wrap="wrap">
            {Object.entries(graph.stats.byType).map(([type, count]) => (
              <Token key={type} label={`${type.replace(/_/g, ' ')}: ${count}`} size="sm" />
            ))}
          </Stack>
        </Stack>
        <Divider />
        <Stack direction="vertical" gap={1.5}>
          {graph.edges.slice(0, 8).map((e, idx) => {
            const from = nodeById.get(e.from);
            const to = nodeById.get(e.to);
            return (
              <Stack key={`${e.from}-${e.to}-${idx}`} direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
                <Text type="body" size="sm">
                  {from?.label ?? e.from} → {to?.label ?? e.to}
                </Text>
                <Text type="code" size="xsm" color="secondary">
                  {e.relation}{e.provenance ? ` · ${e.provenance}` : ''}
                </Text>
              </Stack>
            );
          })}
        </Stack>
      </Stack>
    </Card>
  );
}

/**
 * Clean line-by-line diff viewer for Content Studio approvals and rollbacks.
 */
export function DiffViewer({
  diff,
}: {
  diff: Array<{ type: 'unchanged' | 'added' | 'removed'; text: string }>;
}) {
  if (diff.length === 0) {
    return (
      <Text type="supporting" size="sm" color="secondary">
        Initial version with no prior baseline diff
      </Text>
    );
  }
  return (
    <Card padding={3}>
      <Stack direction="vertical" gap={0.5}>
        {diff.slice(0, 32).map((line, i) => (
          <Text
            key={i}
            type="code"
            size="xsm"
            color={line.type === 'added' ? 'accent' : line.type === 'removed' ? 'secondary' : 'primary'}
          >
            {line.type === 'added' ? '+ ' : line.type === 'removed' ? '- ' : '  '}
            {line.text || ' '}
          </Text>
        ))}
      </Stack>
    </Card>
  );
}

/**
 * Astryx-native Markdown live preview renderer for the Visual Content Editor.
 * Zero raw HTML / div elements; renders headings, bullets, blockquotes, tables, and body cleanly.
 */
export function MarkdownPreview({ markdown }: { markdown: string }) {
  const lines = markdown.split('\n');
  if (!markdown.trim()) {
    return (
      <Text type="supporting" size="sm" color="secondary">
        Start writing or insert a structured section using the toolbar above.
      </Text>
    );
  }
  return (
    <Stack direction="vertical" gap={2}>
      {lines.map((raw, idx) => {
        const line = raw.trim();
        if (!line) return <Stack key={idx} height={4} />;
        if (line.startsWith('### ')) {
          return (
            <Text key={idx} type="large" size="base" weight="semibold">
              {line.slice(4)}
            </Text>
          );
        }
        if (line.startsWith('## ')) {
          return (
            <Text key={idx} type="large" size="lg" weight="medium">
              {line.slice(3)}
            </Text>
          );
        }
        if (line.startsWith('# ')) {
          return (
            <Text key={idx} type="display-3" size="xl" weight="medium">
              {line.slice(2)}
            </Text>
          );
        }
        if (line.startsWith('- ') || line.startsWith('* ')) {
          return (
            <Text key={idx} type="body" size="sm">
              • {line.slice(2)}
            </Text>
          );
        }
        if (line.startsWith('> ')) {
          return (
            <Card key={idx} padding={2}>
              <Text type="supporting" size="sm" color="secondary">
                {line.slice(2)}
              </Text>
            </Card>
          );
        }
        if (line.startsWith('|')) {
          return (
            <Text key={idx} type="code" size="xsm" hasTabularNumbers>
              {line}
            </Text>
          );
        }
        return (
          <Text key={idx} type="body" size="sm">
            {line.replace(/\*\*(.+?)\*\*/g, '$1')}
          </Text>
        );
      })}
    </Stack>
  );
}
