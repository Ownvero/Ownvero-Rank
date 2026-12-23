import React, { useMemo, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Stack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { computeLineDiff } from '@ownvero-rank/contracts/editorial';

type Snapshot = { title: string; bodyMarkdown: string };

export function RevisionComparison({ before, current }: { before: Snapshot; current: Snapshot }) {
  const [offset, setOffset] = useState(0);
  const lines = useMemo(() => computeLineDiff(before.bodyMarkdown, current.bodyMarkdown),
    [before.bodyMarkdown, current.bodyMarkdown]);
  const changes = lines.filter(line => line.type !== 'unchanged');
  const size = 32;
  const start = offset < changes.length ? offset : 0;
  return <Stack gap={2}>
    {before.title !== current.title && <Stack gap={0.5}>
      <Text size="sm" wordBreak="break-word" color="secondary">− Title · {before.title}</Text>
      <Text size="sm" wordBreak="break-word" color="accent">+ Title · {current.title}</Text>
    </Stack>}
    {!changes.length && <Text size="sm" color="secondary">Body unchanged</Text>}
    {changes.slice(start, start + size).map((line, index) =>
      <Text key={index} type="code" size="sm" wordBreak="break-word" color={line.type === 'added' ? 'accent' : 'secondary'}>
        {line.type === 'added' ? '+ ' : '− '}{line.text || '(empty line)'}
      </Text>)}
    {changes.length > size && <Stack direction="horizontal" align="center" gap={2} wrap="wrap">
      <Button label="Previous changes" size="sm" isDisabled={!start} onClick={() => setOffset(start - size)} />
      <Text size="sm">{start + 1}–{Math.min(start + size, changes.length)} of {changes.length}</Text>
      <Button label="Next changes" size="sm" isDisabled={start + size >= changes.length} onClick={() => setOffset(start + size)} />
    </Stack>}
  </Stack>;
}
