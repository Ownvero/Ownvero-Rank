import { Fragment } from 'react';
import { useState } from 'react';
import { ArrowLeftRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer';
import { Grid } from '@astryxdesign/core/Grid';
import { Icon } from '@astryxdesign/core/Icon';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';
import { Link } from '@astryxdesign/core/Link';
import { Selector } from '@astryxdesign/core/Selector';
import { Stack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { OriginToken } from './SignalPrimitives.js';
import { useNavigation } from '../navigation.js';
import { citationDomain, citationLink, compareCitations, matchesFor, surface, type Answer } from '../visibility.js';

const time = (iso: string) => new Date(iso).toLocaleString('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC',
}) + ' UTC';

function AnswerText({ record, shared }: { record: Answer; shared?: Set<string> }) {
  const [expanded, setExpanded] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const raw = record.rawResponseText;
  const spans = record.brandDetection?.evidenceSpans?.filter(span => raw.includes(span)) ?? [];
  const matches = record.brandDetection?.matchedAliases ?? [];
  const method = record.collectionMethod.replaceAll('_', ' ');
  return <Stack gap={3}>
    <Stack gap={1}>
      <Stack direction="horizontal" align="center" justify="between" wrap="wrap" gap={2}>
        <Text as="h3" size="lg" weight="semibold">{surface(record.engine)}</Text>
        <OriginToken origin={record.dataOrigin} />
      </Stack>
      <Text size="sm" color="secondary">{time(record.observedAt)} · {method}</Text>
      <Text size="sm" wordBreak="break-all">Provider label · {record.providerVersion || 'Unknown'}</Text>
      <Text color="secondary" size="sm" wordBreak="break-all">Record {record.id} · {record.costCents} metered cents</Text>
    </Stack>
    <Grid columns={2} gap={2}>
      {[
        ['Brand mention', record.mentioned ? 'Yes' : 'No'],
        ['Owned citation', record.cited ? 'Yes' : 'No'],
        ['Recommended', record.recommended ? 'Yes' : 'No'],
        ['First position', record.positionRank ? '#' + record.positionRank : '—'],
      ].map(([label, value]) => <Stack key={label} gap={0.5}>
        <Text size="sm" color="secondary">{label}</Text>
        <Text size="base" color={value === 'Yes' ? 'accent' : 'primary'} weight="medium">{value}</Text>
      </Stack>)}
    </Grid>
    <Divider />
    <Text weight="semibold" size="sm">Saved response</Text>
    <Text size="base" wordBreak="break-word">{(raw.length > 1800 && !expanded ? raw.slice(0, 1800) + '…' : raw || (record.rawResponseRestricted ? 'Ask a research team member for the original answer.' : 'No saved text'))
      .split(/\r?\n/).map((line, i) => <Fragment key={i}>{i>0 && <br/>}{line}</Fragment>)}</Text>
    {raw.length > 1800 && <Button label={expanded ? 'Collapse answer' : 'Show full answer'} size="sm" variant="secondary" onClick={() => setExpanded(!expanded)} />}
    <Card variant="muted" padding={3}>
      <Stack gap={1}>
        <Text size="sm" weight="medium" wordBreak="break-word">{matches.length ? matches.join(' · ') : 'Brand sentiment'}</Text>
        <Text size="sm" color="secondary">{record.sentiment} · score {record.sentimentScore.toFixed(2)} on a −1 to +1 scale</Text>
        {spans[0] && <Text size="sm" wordBreak="break-word">“{spans[0]}”</Text>}
      </Stack>
    </Card>
    <Text weight="semibold" size="sm">Extracted citations ({record.citations.length})</Text>
    {!record.citations.length && <Text size="sm" color="secondary">No citation URLs in this record.</Text>}
    {record.citations.slice(0, showAll ? undefined : 10).map((c, i) => {
      const safe = citationLink(c.url);
      const owner = c.belongsToBrand ? 'Your domain' : c.belongsToCompetitor || c.domainCategory.replaceAll('_', ' ');
      return <Stack key={i} gap={1}>
        <Divider />
        <Text weight="medium" size="sm" wordBreak="break-word">{c.position}. {citationDomain(c)}</Text>
        <Text size="sm" color="secondary">{owner}{shared && (shared.has(c.url) ? ' · Shared URL' : ' · Only here')}</Text>
        {safe ? <Link href={safe.href} size="sm" isExternalLink><Text size="sm" color="inherit" wordBreak="break-all">{c.url}</Text></Link>
          : <Text size="sm" wordBreak="break-all">{c.url}</Text>}
      </Stack>;
    })}
    {record.citations.length > 10 && <Button label={showAll ? 'Show first ten links' : 'Show all links'} size="sm" onClick={() => setShowAll(!showAll)} />}
  </Stack>;
}

export function AnswerEvidence({ answer, sample, sequence, onCapture }: {
  answer?: Answer;
  sample: Answer[];
  sequence: Answer[];
  onCapture: (query: string, engine: string) => void;
}) {
  const { route, filter } = useNavigation();
  const choices = answer ? matchesFor(answer, sample) : [];
  const comparison = choices.find(o => o.id === route.filters.compare);
  const urls = answer && comparison ? compareCitations(answer, comparison) : null;
  const shared = urls && new Set(urls.shared);
  const close = () => filter({ answer: '', compare: '' });
  const index = sequence.findIndex(o => o.id === answer?.id);
  const step = (i: number) => filter({ answer: sequence[i]?.id, compare: '' });
  return <Drawer isOpen={Boolean(route.filters.answer)} onOpenChange={close} label="Answer evidence"
    width={comparison ? '64rem' : '36rem'} experimental={{ isFullWidthOnMobile: true }}>
    <Layout header={<DrawerHeader title={comparison ? 'Compare answers' : 'Answer evidence'} onOpenChange={close} />}
      content={<LayoutContent padding={5}>
        {!answer ? <Stack gap={3}>
          <Text>This answer is outside the current period or filters, or is no longer available.</Text>
          <Button label="Back to evidence" onClick={close} />
        </Stack> : <Stack gap={4}>
          <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={1}>
            <Text size="sm" color="secondary">{answer.market} · {answer.language || 'Language unknown'} · {index + 1} of {sequence.length}</Text>
            <Stack direction="horizontal" gap={1}>
              <Button label="Previous answer" isIconOnly size="sm" icon={<Icon icon={ChevronLeft} size="sm" />} isDisabled={index <= 0} onClick={() => step(index - 1)} />
              <Button label="Next answer" isIconOnly size="sm" icon={<Icon icon={ChevronRight} size="sm" />} isDisabled={index + 1 >= sequence.length} onClick={() => step(index + 1)} />
            </Stack>
          </Stack>
          <Text as="h3" size="xl" weight="semibold" wordBreak="break-word">{answer.query}</Text>
          {choices.length ? <Stack gap={2}>
            <Selector label="Compare the same prompt" value={comparison?.id ?? null} size="sm" hasClear hasSearch={choices.length > 6}
              placeholder="Select another answer" presentation="adaptive"
              options={choices.map((o, i) => ({ value: o.id, label: surface(o.engine) + ' · ' + time(o.observedAt) + ' · ' + (i + 1) }))}
              onChange={v => filter({ compare: v || '' }, true)} />
            {!comparison && <Button label={'Compare with ' + surface(choices[0]!.engine)} size="sm" variant="secondary"
              icon={<Icon icon={ArrowLeftRight} size="sm" />} onClick={() => filter({ compare: choices[0]!.id }, true)} />}
          </Stack> : <Text size="sm" color="secondary">No other capture matches this exact prompt, origin, market and language in the period.</Text>}
          {Boolean(route.filters.compare) && !comparison && <Text size="sm">The requested comparison does not match this prompt and sample.</Text>}
          {urls && comparison && <Card variant="muted" padding={3}><Stack gap={1}>
            <Text weight="semibold" size="sm" hasTabularNumbers>
              {urls.shared.length} shared URLs · {urls.firstOnly.length} only in the first · {urls.secondOnly.length} only in the second
            </Text>
            <Text size="sm" color="secondary">
              Same prompt, origin and locale across all surfaces in this period.
              {answer.engine !== comparison.engine && ' Different surfaces.'}
              {answer.collectionMethod !== comparison.collectionMethod && ' Collection methods differ.'}
              {answer.providerVersion !== comparison.providerVersion && ' Provider labels differ.'}
              {' '}This pair alone cannot establish a trend.
            </Text>
          </Stack></Card>}
          <Grid columns={{ minWidth: 336, max: 2 }} gap={5} align="start">
            <AnswerText key={answer.id} record={answer} shared={shared ?? undefined} />
            {comparison && <AnswerText key={comparison.id} record={comparison} shared={shared ?? undefined} />}
          </Grid>
          <Divider />
          <Text size="sm" color="secondary">
            {answer.dataOrigin === 'imported' ? 'Links were extracted from the pasted text. The surface is user-supplied.'
              : answer.dataOrigin === 'demo_seed' ? 'Fictional data for demonstration.'
                : 'Captured responses reflect the recorded API or search snapshot. Older provider labels can be pricing keys.'}
          </Text>
          <Button label="Import another answer" onClick={() => onCapture(answer.query, answer.engine)} />
        </Stack>}
      </LayoutContent>} />
  </Drawer>;
}
