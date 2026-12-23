import { useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';
import { Selector } from '@astryxdesign/core/Selector';
import { Stack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { ownveroRankApi, type IntegrationStatusItem, type OverviewResponse } from '../api.js';
import { useNavigation } from '../navigation.js';
import { surface } from '../visibility.js';

export type Capture = { query: string; engine: string; mode: 'import' | 'live' };

export function VisibilityCapture({ initial, data, integrations, close, onSettings, onSaved }: {
  initial: Capture;
  data: OverviewResponse;
  integrations: IntegrationStatusItem[];
  close: () => void;
  onSettings: () => void;
  onSaved: (text: string) => void;
}) {
  const { filter } = useNavigation();
  const [query, setQuery] = useState(initial.query);
  const [engine, setEngine] = useState(initial.engine);
  const [manual, setManual] = useState(initial.mode === 'import');
  const [json, setJson] = useState(false);
  const [replay, setReplay] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const options = data.engines.filter(e => !e.engine.endsWith('_organic'));
  const selected = options.find(e => e.engine === engine);
  const ready = (key: string) => integrations.some(i => i.provider === key && i.configured);
  const supportsJson = ['gemini', 'perplexity', 'grok'].includes(engine);
  const available = !!selected && !selected.importOnlyReason && ready(selected.requiredSecretKey);
  const allowed = query.trim() && selected && (manual ? replay.trim() : available);
  const title = manual ? 'Import answer' : 'Run visibility check';

  async function run() {
    if (!allowed || busy) return;
    if (!manual && !window.confirm('Send this question to ' + selected.displayName +
      ' and reserve ' + selected.reservationCents + ' USD cents? Your provider may charge for this request.')) return;
    setBusy(true);
    setMessage('');
    try {
      // The server treats an empty replayText as a live request. Never submit
      // that field unless the user supplied real non-whitespace evidence.
      const result = await ownveroRankApi.runVisibilityProbe(data.project.id, {
        query: query.trim(), engine, ...(manual ? { replayText: replay, replayFormat: supportsJson && json ? 'json' : 'text' } : {}),
      }) as { observation?: { id: string; dataOrigin: string } | null; deduplicated: boolean; job?: { status: string } };
      if (!result.observation) {
        setMessage('No response saved yet. Job status is ' + (result.job?.status || 'unavailable') + '. Check Automation before retrying.');
        return;
      }
      filter({ tab: 'monitor', source: result.observation.dataOrigin, prompt: '', domain: '', engine: '', metric: '',
        compare: '', answer: result.observation.id, page: '' }, true);
      onSaved(manual ? 'Imported answer saved. No provider request was made.'
        : result.deduplicated ? 'Showing an existing response for this request.' : 'Live response saved.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Unable to save this answer.');
    } finally {
      setBusy(false);
    }
  }

  const dismiss = () => {
    if (!busy && (!replay || window.confirm('Discard the pasted response?'))) close();
  };
  return <Drawer isOpen onOpenChange={dismiss} label={title} width="32rem" purpose="form" experimental={{ isFullWidthOnMobile: true }}>
    <Layout header={<DrawerHeader title={title} onOpenChange={dismiss} />}
      content={<LayoutContent padding={5}><Stack gap={4}>
        <Stack gap={1}>
          <Text weight="semibold">{manual ? 'Analyse a pasted response' : 'Collect a new response'}</Text>
          <Text size="sm" color="secondary">
            {manual ? 'Extract brand mentions and linked URLs using Ownvero Rank. The text is saved as imported evidence. No key or provider spend is needed.'
              : 'Uses a connected provider. API answers and search snapshots can differ from what an individual user sees.'}
          </Text>
        </Stack>
        {message && <Banner title="Collection notice" status="error" description={message} />}
        <TextInput label="Buyer prompt" value={query} isDisabled={busy} onChange={setQuery} placeholder="Enter the exact question" />
        <Selector label="AI surface" value={engine} isDisabled={busy} onChange={v => { if (v) { setEngine(v); setJson(false); setMessage(''); } }}
          options={options.map(e => ({ value: e.engine, label: surface(e.engine) + (manual ? '' : e.importOnlyReason ? ' · Import only' : !ready(e.requiredSecretKey) ? ' · Needs key' : '') }))} />
        <Text color="secondary" size="sm">{data.project.market} · {data.project.language} · {manual ? 'Manual import' : selected?.displayName}</Text>
        {manual ? <>
          {supportsJson && <Selector label="Answer format" value={json ? 'json' : 'text'} isDisabled={busy}
            options={[{ label: 'Answer text', value: 'text' }, { label: 'Saved API response (JSON)', value: 'json' }]}
            onChange={v => setJson(v === 'json')} />}
          <TextArea label={json ? 'Saved API response' : 'Observed AI answer text'} rows={9} value={replay} isDisabled={busy} onChange={setReplay}
            placeholder={json ? 'Paste only authorised response JSON without secrets' : 'Paste the answer with its full source URLs'} />
        </> : <Card padding={3} variant="muted"><Stack gap={2}>
          <Text size="sm" weight="medium">{selected?.importOnlyReason ? 'Import only' : available ? 'Uses your provider account' : 'Provider key required'}</Text>
          <Text size="sm" color="secondary">{selected?.importOnlyReason ?? (available
            ? 'Reserve ' + selected.reservationCents + ' USD cents for this request. Matching requests within the same UTC hour may reuse a response.'
            : 'Connect ' + (selected?.requiredSecretKey || 'the provider') + ' to run this check, or import a response for free.')}</Text>
          <Text size="sm" hasTabularNumbers>Project meter · {data.project.monthlySpendCents.toFixed(2)} spent · {(data.project.monthlyReservedCents ?? 0).toFixed(2)} reserved · {data.project.monthlyBudgetCents} USD cents budget</Text>
          {!available && !selected?.importOnlyReason && <Button label="Configure AI keys" size="sm" onClick={onSettings} />}
        </Stack></Card>}
        <Button label={manual ? 'Extract mentions & citations' : 'Run live grounded probe'} variant="primary"
          isLoading={busy} isDisabled={!allowed || busy} onClick={() => void run()} />
        <Button label={manual ? 'Switch to live API probe' : 'Paste observed consumer answer'} variant="ghost" isDisabled={busy}
          onClick={() => { setManual(!manual); setMessage(''); }} />
      </Stack></LayoutContent>} />
  </Drawer>;
}
