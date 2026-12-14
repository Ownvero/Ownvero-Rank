import { useEffect, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Stack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { apiFetch } from '../api.js';

interface Hold {
  id: string;
  type: string;
  reservedCents: number;
  startedAt: string;
}

export function BillingReviews({ projectId, refresh }: { projectId: string; refresh: () => Promise<void> }) {
  const url = '/api/projects/' + encodeURIComponent(projectId) + '/billing/reviews';
  const [holds, setHolds] = useState<Hold[]>([]);
  const [message, setMessage] = useState('');
  const [selected, select] = useState('');
  const [cost, setCost] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    void apiFetch<{ reviews: Hold[] }>(url).then(result => {
      if (active) setHolds(result.reviews);
    }).catch(() => { if (active) setMessage('Unable to load provider charges. Reload to try again.'); });
    return () => { active = false; };
  }, [url, revision]);

  const valid = /^\d{1,9}(\.\d{1,6})?$/.test(cost) && /^[a-zA-Z0-9._:-]{3,120}$/.test(reference);
  async function settle(hold: Hold) {
    if (!valid || busy || hold.id !== selected) return;
    if (!window.confirm('Record ' + cost + ' USD cents against ' + reference + '? This settles the reservation once.')) return;
    setBusy(true);
    try {
      await apiFetch(url + '/' + encodeURIComponent(hold.id), {
        method: 'POST', body: JSON.stringify({ actualCostCents: Number(cost), reference }),
      });
      setHolds(current => current.filter(h => h.id !== hold.id));
      setMessage('Charge recorded. No new request was sent.');
      select('');
      setRevision(r => r + 1);
      await refresh().catch(() => setMessage('Charge recorded. Reload to see the updated project meter.'));
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Unable to save the charge.');
    } finally { setBusy(false); }
  }

  if (!holds.length && !message) return null;
  return <Stack gap={3}>
    <Text as="h2" weight="semibold">Provider charges to review</Text>
    {message && <Text size="sm">{message}</Text>}
    {holds.length > 0 && <Text size="sm" color="secondary">
      These requests may have been billed. Match the time and job to your provider records. Enter zero only for a confirmed free request.
    </Text>}
    {holds.map(h => <Stack key={h.id} gap={2}>
      <Text size="sm" weight="medium">{h.type.replaceAll('_', ' ')} · {h.reservedCents} USD cents reserved</Text>
      <Text size="sm" color="secondary">{new Date(h.startedAt).toLocaleString('en-GB')} · {h.id}</Text>
      {selected === h.id ? <>
        <TextInput label="Confirmed charge in USD cents" value={cost} onChange={setCost} isDisabled={busy} />
        <TextInput label="Invoice or usage reference" value={reference} onChange={setReference} isDisabled={busy}
          description="Enter 3–120 letters, numbers, dots, colons, underscores or hyphens. Keep account secrets out." />
        <Stack direction="horizontal" gap={2} wrap="wrap">
          <Button label="Settle charge" size="sm" variant="primary" isDisabled={busy || !valid} onClick={() => void settle(h)} />
          <Button label="Cancel" size="sm" isDisabled={busy} onClick={() => select('')} />
        </Stack>
      </> : <Button label="Review charge" size="sm" isDisabled={busy}
        onClick={() => { select(h.id); setCost(''); setReference(''); setMessage(''); }} />}
    </Stack>)}
  </Stack>;
}
