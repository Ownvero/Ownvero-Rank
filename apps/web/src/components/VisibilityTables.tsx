import { useState } from 'react';
import { ArrowRight, ArrowLeftRight, Search } from 'lucide-react';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Grid } from '@astryxdesign/core/Grid';
import { Icon } from '@astryxdesign/core/Icon';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Selector } from '@astryxdesign/core/Selector';
import { Stack } from '@astryxdesign/core/Stack';
import { Table, pixel, proportional, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useMedia, useNavigation } from '../navigation.js';
import { dateLabel } from '../evidence.js';
import { matchesFor, pct, surface, type Answer, type EvidenceRow, type SourceRow, type visibilityEvidence } from '../visibility.js';

type Evidence = ReturnType<typeof visibilityEvidence>;
const Arrow = () => <Icon icon={ArrowRight} size="sm" />;
const perPage = 12;
function usePage<T>(rows: T[]) {
  const { route, filter } = useNavigation();
  const pages = Math.ceil(rows.length / perPage);
  const current = Math.max(1, Math.min(pages, Math.floor(Number(route.filters.page)) || 1));
  const start = (current - 1) * perPage;
  return {
    items: rows.slice(start, start + perPage),
    footer: pages > 1 && <Stack direction="horizontal" justify="between" gap={2} wrap="wrap" align="center">
      <Text size="sm" color="secondary">{start + 1}–{Math.min(start + perPage, rows.length)} of {rows.length}</Text>
      <Stack direction="horizontal" gap={1}>
        <Button label="Previous" size="sm" isDisabled={current === 1} onClick={() => filter({ page: String(current - 1) }, true)} />
        <Button label="Next" size="sm" isDisabled={current >= pages} onClick={() => filter({ page: String(current + 1) }, true)} />
      </Stack>
    </Stack>,
  };
}

export function GapPanel({ evidence, sample }: { evidence: Evidence; sample: Answer[] }) {
  const { route, filter } = useNavigation();
  const first = evidence.gaps[0]?.answer;
  const focus = first ?? evidence.rows.find(row => !row.answer.cited)?.answer ?? evidence.rows[0]?.answer;
  const pair = focus && matchesFor(focus, sample)[0];
  const same = focus ? evidence.prompts.get(focus.query) ?? [] : [];
  const cited = same.filter(row => row.answer.cited);
  const examples = same.filter(row => !first || row.gap).slice(0, 2);
  const gaps = new Set(evidence.gaps.map(row => row.answer.query)).size;
  return <Card padding={5}><Stack gap={3}>
    <Stack direction="horizontal" justify="between" wrap="wrap" align="center" gap={2}>
      <Text as="h2" size="lg" weight="semibold">{first ? 'Citation gaps' : 'Prompt evidence'}</Text>
      <Button label={route.filters.tab === 'competitors' ? 'Sources' : 'Competitors'} variant="ghost" size="sm" icon={<Arrow />}
        onClick={() => filter({ tab: route.filters.tab === 'competitors' ? 'citations' : 'competitors', page: '', metric: '', domain: '', category: '' }, true)} />
    </Stack>
    {focus ? <>
      <Text color="secondary" size="sm">{first ? `${gaps} ${gaps === 1 ? 'prompt' : 'prompts'} where a rival received a citation and you did not` : 'No competitor-only citations in this sample.'}</Text>
      <Text as="h3" size="xl" weight="semibold" textWrap="pretty" wordBreak="break-word" maxLines={3}>{focus.query}</Text>
      <Stack gap={2}>
        <Text size="sm" color="secondary">{cited.length} of {same.length} responses cited you for this prompt</Text>
        {examples.map(row => <Stack key={row.answer.id} gap={1}>
          <Divider />
          <Stack direction="horizontal" gap={2} justify="between" align="center" wrap="wrap">
            <Button size="sm" variant="ghost" label={surface(row.answer.engine)} icon={<Arrow />}
              onClick={() => filter({ answer: row.answer.id, compare: '', metric: '', domain: '', category: '' }, true)} />
            <Text size="sm" color="secondary" maxLines={2} wordBreak="break-word">{row.answer.cited ? 'Cited you'
              : row.rivals.size ? 'Cited ' + [...row.rivals].join(', ') : 'No owned citation'}</Text>
          </Stack>
        </Stack>)}
      </Stack>
      <Stack direction="horizontal" wrap="wrap" align="center" gap={2}>
        <Button label={pair ? 'Compare answers' : 'Inspect answer'} size="sm" variant="secondary"
          icon={<Icon icon={pair ? ArrowLeftRight : Search} size="sm" />}
          onClick={() => filter({ answer: focus.id, compare: pair?.id || '', metric: '', domain: '', category: '' }, true)} />
        {first && <Button label={'Review gaps (' + evidence.gaps.length + ')'} size="sm" variant="ghost"
          onClick={() => filter({ tab: 'monitor', metric: 'gap', category: '', domain: '', page: '' }, true)} />}
      </Stack>
    </> : <EmptyState title="No matching answers" description="Select a different source, change the period or import a saved response." isCompact />}
  </Stack></Card>;
}

const states = [
  { value: 'all', label: 'All answers' }, { value: 'gap', label: 'Competitor gaps' }, { value: 'cited', label: 'Cited you' },
  { value: 'uncited', label: 'No owned citation' }, { value: 'mentioned', label: 'Mentioned you' },
  { value: 'recommended', label: 'Recommended you' }, { value: 'unlinked', label: 'Mentioned without link' },
];
export function AnswerTable({ rows, sample }: { rows: EvidenceRow[]; sample: Answer[] }) {
  const { route, filter } = useNavigation();
  const small = useMedia('(max-width: 52rem)');
  const narrow = useMedia('(max-width: 73rem)');
  const { items, footer } = usePage(rows);
  const { domain, category, metric } = route.filters;
  const columns: TableColumn<EvidenceRow>[] = [
    { key: 'query', header: 'Prompt', width: proportional(3, { minWidth: 100 }), renderCell: ({ answer: a }) =>
      <Stack gap={0.5}>
        <Text weight="medium" size="sm" wordBreak="break-word" maxLines={2}>{a.query}</Text>
        <Text size="xsm" color="secondary">{small && surface(a.engine) + ' · '}{dateLabel(a.observedAt)} · {a.market}</Text>
      </Stack> },
  ];
  if (!small) columns.push({ key: 'engine', header: 'Surface', width: proportional(1.25), renderCell: ({ answer: a }) =>
    <Stack gap={0.5}><Text size="sm">{surface(a.engine)}</Text>
      <Text color="secondary" size="xsm">{a.collectionMethod.replaceAll('_', ' ')}</Text>
    </Stack> });
  columns.push({ key: 'status', header: 'Outcome', width: proportional(1.25, { minWidth: 83 }), renderCell: ({ answer: a, gap }) =>
    <Stack gap={0.5}>
      <Text size="sm" color={a.cited ? 'accent' : 'primary'} weight="medium">{a.cited ? 'Cited' : gap ? 'Rival only' : 'Uncited'}</Text>
      <Text size="xsm" color="secondary">{a.recommended ? 'Recommended' : a.mentioned ? 'Mentioned' : 'No mention'}</Text>
    </Stack> });
  if (!narrow) columns.push(
    { key: 'rivals', header: 'Cited rivals', width: proportional(1.4), renderCell: row =>
      <Text size="sm" wordBreak="break-word" maxLines={2}>{[...row.rivals].join(', ') || '—'}</Text> },
    { key: 'links', header: 'URLs', width: pixel(75), align: 'end', renderCell: row => <Text hasTabularNumbers size="sm">{row.linkCount}</Text> },
  );
  columns.push({ key: 'actions', header: 'Open', align: 'end', width: pixel(small ? 76 : 115), renderCell: ({ answer: a }) => {
    const match = matchesFor(a, sample)[0];
    return <Stack direction="horizontal" gap={1} justify="end">
      {!small && match && <Button label={'Compare ' + surface(a.engine) + ' answers'} size="sm" variant="ghost" isIconOnly
        icon={<Icon icon={ArrowLeftRight} size="sm" />} onClick={() => filter({ answer: a.id, compare: match.id }, true)} />}
      <Button label={'Inspect ' + surface(a.engine) + ' answer'} variant="secondary" size="sm" isIconOnly icon={<Arrow />}
        onClick={() => filter({ answer: a.id, compare: '' }, true)} />
    </Stack>;
  } });
  return <Card padding={small ? 3 : 5}><Stack gap={3}>
    <Stack direction="horizontal" align="center" justify="between" wrap="wrap" gap={2}>
      <Stack gap={0.5}>
        <Text as="h2" size="lg" weight="semibold">Raw evidence inspector</Text>
        <Text size="sm" color="secondary">{rows.length} matching {rows.length === 1 ? 'record' : 'records'}{domain || category ? ' · ' + String(domain || category) : ''}</Text>
      </Stack>
      <Stack direction="horizontal" wrap="wrap" align="center" gap={2}>
        {Boolean(domain || category) && <Button label="Clear domain filter" size="sm" variant="ghost"
          onClick={() => filter({ category: '', domain: '', page: '' }, true)} />}
        <Selector label="Answer outcome" isLabelHidden value={String(metric || 'all')} size="sm" options={states}
          onChange={metric => filter({ metric, page: '' }, true)} />
      </Stack>
    </Stack>
    <Table columns={columns} data={items} idKey={row => row.answer.id} density="compact" hasHover
      emptyState={<EmptyState isCompact title="No responses match" description="Clear the outcome or source filters to see more evidence." />} />
    {footer}
  </Stack></Card>;
}

export function SourceTable({ evidence, publishers }: { evidence: Evidence; publishers: boolean }) {
  const { filter } = useNavigation();
  const [search, setSearch] = useState('');
  const small = useMedia('(max-width: 52rem)');
  const items = publishers ? [evidence.owned, ...evidence.competitors] : evidence.domains;
  const filtered = items.filter(item => [item.name, item.owner, item.category, ...item.domains].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  const page = usePage(filtered);
  const drill = (row: SourceRow, gaps: boolean) => filter({
    tab: 'monitor', page: '', domain: publishers ? '' : row.name,
    category: publishers && row !== evidence.owned ? row.name : '',
    metric: gaps ? (publishers ? 'gap' : 'uncited') : row === evidence.owned ? 'cited' : 'all',
  }, true);
  const columns: TableColumn<SourceRow>[] = [
    { key: 'name', header: publishers ? 'Publisher' : 'Domain', width: proportional(2.1), renderCell: row => <Stack gap={0.5}>
      <Text weight="medium" size="sm" wordBreak="break-all">{row.name}</Text>
      <Text size="xsm" color="secondary" wordBreak="break-word" maxLines={2}>{publishers
        ? [...row.domains].join(', ') || row.owner : row.owner + ' · ' + row.category.replaceAll('_', ' ')}</Text>
    </Stack> },
    { key: 'share', header: 'Link share', width: proportional(1.4), renderCell: row => <Stack gap={1}>
      <Text hasTabularNumbers size="sm">{pct(row.links, evidence.totalLinks)} · {row.links}</Text>
      {small && <Text size="xsm" color="secondary">{row.answers.size} reached</Text>}
      {!!evidence.totalLinks && <ProgressBar label={row.name + ' link share'} isLabelHidden variant={row.owner === 'Owned' ? 'accent' : 'neutral'}
        value={row.links} max={evidence.totalLinks} />}
    </Stack> },
  ];
  if (!small) columns.push(
    { key: 'reach', header: 'Answer reach', align: 'end', renderCell: row => <Text size="sm" hasTabularNumbers>{pct(row.answers.size, evidence.rows.length)} · {row.answers.size}</Text> },
    { key: 'shared', header: 'With you', align: 'end', renderCell: row => <Text size="sm" hasTabularNumbers>{row.owner === 'Owned' ? '—' : row.shared.size}</Text> },
    { key: 'gap', header: 'Without you', align: 'end', renderCell: row => row.gaps.size
      ? <Button size="sm" variant="ghost" label={String(row.gaps.size)} onClick={() => drill(row, true)} />
      : <Text size="sm" color="secondary">{row.owner === 'Owned' ? '—' : '0'}</Text> },
  );
  columns.push({ key: 'open', header: 'Open', align: 'end', width: pixel(78), renderCell: row =>
    <Button size="sm" label={'View answers for ' + row.name} isIconOnly icon={<Arrow />} isDisabled={!row.answers.size}
      onClick={() => drill(row, false)} /> });
  return <Card padding={small ? 3 : 5}><Stack gap={3}>
    <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
      <Text as="h2" size="lg" weight="semibold">{publishers ? 'Competitor share of voice' : 'Citation sources'}</Text>
      <TextInput label="Search sources" isLabelHidden size="sm" placeholder="Find a source" value={search} onChange={v => { setSearch(v); filter({ page: '' }); }} />
    </Stack>
    <Text color="secondary" size="sm">Link share uses {evidence.totalLinks} URLs, counted once per answer. Answer reach uses {evidence.rows.length} records, including those without links.
      {publishers && ' Untracked publishers remain in the denominator.'}</Text>
    <Table columns={columns} data={page.items} idKey="name" density="compact" hasHover
      emptyState={<EmptyState isCompact title="No cited domains" description="Change your filters or import an answer with source URLs." />} />
    {page.footer}
  </Stack></Card>;
}
