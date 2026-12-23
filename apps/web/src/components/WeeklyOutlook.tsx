import { useEffect, useState } from 'react';
import { Area, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Divider } from '@astryxdesign/core/Divider';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { Stack } from '@astryxdesign/core/Stack';
import { Table, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import type { ClickWeek, WeeklyClickOutlook } from '@ownvero-rank/contracts';
import { apiFetch } from '../api.js';
import { dateLabel } from '../evidence.js';

const number = (value: number) => value.toLocaleString('en-GB');
const band = (value: { low: number; high: number }) => number(value.low) + '–' + number(value.high);
const accent = 'var(--color-text-accent)';
const secondary = 'var(--color-text-secondary)';
const tick = { fontSize: 11, fill: secondary };
const withheld = {
  incomplete: 'The import has gaps.',
  flat: 'Recent errors give a range with no width.',
  unstable: 'Fewer than three test weeks fell inside the range.',
  weaker_than_baseline: 'Repeating the previous week produced smaller errors.',
};
const columns: TableColumn<ClickWeek>[] = [
  { key: 'to', header: 'Week ending', renderCell: w => <Text size="sm" hasTabularNumbers>{dateLabel(w.to)}</Text> },
  { key: 'clicks', header: 'Clicks', align: 'end', renderCell: w => <Text weight="medium" size="sm" hasTabularNumbers>{number(w.clicks)}</Text> },
  { key: 'estimate', header: 'Estimate', align: 'end', renderCell: w => <Text size="sm" hasTabularNumbers>{w.prediction ? number(w.prediction.estimate) : '—'}</Text> },
  { key: 'range', header: 'Range', align: 'end', renderCell: w => <Text size="sm" hasTabularNumbers>{w.prediction ? band(w.prediction) : '—'}</Text> },
];

function Forecast({ data, inspect }: { data: WeeklyClickOutlook; inspect: (focus: string) => void }) {
  const { weeks, next, reason, backtest, anomaly } = data;
  const latest = weeks.at(-1);
  if (!backtest || !latest) return <EmptyState title="More history needed"
    description={data.observedDays + ' of ' + data.daysRequired + ' dates reported. Import 16 uninterrupted weeks up to the last reporting date to estimate weekly clicks.'} />;
  const points = weeks.map(w => ({ to: w.to, clicks: w.clicks, prediction: w.prediction }));
  const series = [...points, ...next ? [{ to: next.to, clicks: null, prediction: next }] : []].map(w => ({
    to: w.to, clicks: w.clicks, estimate: w.prediction?.estimate, interval: w.prediction ? [w.prediction.low, w.prediction.high] : null,
  }));
  return <Stack gap={4}>
    <Stack gap={1}>
      <Text size="sm" color="secondary">Search Console CSV · 16 weeks through {dateLabel(latest.to)}</Text>
      {next && <>
        <Text size="xl" weight="semibold" hasTabularNumbers>{number(next.estimate)} estimated clicks</Text>
        <Text size="sm" hasTabularNumbers>{next.from} – {next.to} · Range {band(next)}</Text>
        {next.to < new Date().toISOString().slice(0, 10) && <Text size="sm" color="secondary">This estimate covers a past week. Import recent dates for a current outlook.</Text>}
      </>}
      {reason && <Text size="sm" weight="medium">Estimate withheld. {withheld[reason]}</Text>}
    </Stack>
    <Stack gap={1}>
      <Stack height={156} width="100%">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={series} margin={{ top: 6, right: 16, bottom: 0, left: 0 }}>
            <XAxis dataKey="to" axisLine={false} tickLine={false} minTickGap={12} tick={tick}
              tickFormatter={v => dateLabel(String(v)).slice(0, -5)} />
            <YAxis width={36} axisLine={false} tickLine={false} tick={tick} allowDecimals={false}
              tickFormatter={v => Number(v).toLocaleString('en-GB', { notation: 'compact' })} />
            <Tooltip contentStyle={{ background: 'var(--color-background-popover)', borderColor: 'var(--color-border)' }}
              labelFormatter={v => 'Week ending ' + dateLabel(String(v))}
              formatter={v => Array.isArray(v) ? v.map(Number).map(number).join('–') : number(Number(v))} />
            <Area name="Range" dataKey="interval" stroke="none" fill={accent} fillOpacity={0.15} isAnimationActive={false} />
            <Line name="Imported" dataKey="clicks" stroke={accent} strokeWidth={2} dot={{ r: 2 }} isAnimationActive={false} />
            <Line name="Estimate" dataKey="estimate" stroke={secondary} strokeDasharray="4 4" dot={{ r: 2 }} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </Stack>
      <Text size="xsm" color="secondary">Solid line · Imported clicks. Dashed line · Estimates. Shading shows the empirical range.</Text>
    </Stack>
    {anomaly && latest.prediction && <Stack gap={2} align="start">
      <Text weight="medium">Latest week {anomaly} range</Text>
      <Text size="sm">{number(latest.clicks)} clicks against a range of {band(latest.prediction)}. Check export coverage and page changes before drawing conclusions.</Text>
      <Button label={anomaly === 'above' ? 'Inspect weekly gains' : 'Inspect weekly losses'} size="sm"
        onClick={() => inspect(anomaly === 'above' ? 'gains' : 'declines')} />
    </Stack>}
    <Divider />
    <Stack gap={2}>
      <Text weight="semibold">{backtest.covered} of {backtest.trials} test weeks inside the range</Text>
      <Text size="sm">Mean absolute error was {number(backtest.meanAbsoluteError)} clicks. Repeating the previous week gave {number(backtest.baselineError)}.</Text>
      <Text size="sm" color="secondary">Each estimate uses the median of the previous three weeks. The range uses the eighth smallest of nine earlier absolute errors. Four tests cannot establish reliable 80% coverage.</Text>
    </Stack>
    <Stack gap={1}>
      <Text weight="semibold">Weekly evidence</Text>
      <Text size="sm" color="secondary">Across all imported query and page pairs. The first 12 weeks establish the baseline and range.</Text>
      <Stack isScrollable ref={el => { if (el) el.tabIndex = 0; }}>
        <Table data={[...weeks].reverse()} columns={columns} density="compact" idKey="to" />
      </Stack>
    </Stack>
  </Stack>;
}

export function WeeklyOutlook({ base, inspect }: { base: string; inspect: (focus: string) => void }) {
  const [data, setData] = useState<WeeklyClickOutlook>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setFailed(false);
    apiFetch<{ outlook: WeeklyClickOutlook }>(base + '/summary?range=7d', { signal: abort.signal })
      .then(summary => { if (!abort.signal.aborted) setData(summary.outlook); })
      .catch(() => { if (!abort.signal.aborted) setFailed(true); });
    return () => abort.abort();
  }, [base, retry]);
  if (failed) return <Banner status="error" title="Weekly outlook unavailable"
    endContent={<Button size="sm" label="Retry" onClick={() => setRetry(n => n + 1)} />} />;
  return data ? <Forecast data={data} inspect={inspect} /> : <Skeleton height={200} />;
}
