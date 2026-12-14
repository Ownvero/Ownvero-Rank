import { useEffect, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Divider } from '@astryxdesign/core/Divider';
import { Selector } from '@astryxdesign/core/Selector';
import { Stack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { apiFetch, type ProjectRecord } from '../api.js';

type Grant = { id: string; label: string; expiresAt: string; lastViewedAt: string | null };

export function ClientAccess({ project }: { project: ProjectRecord }) {
  const url = '/api/projects/' + encodeURIComponent(project.id) + '/client-grants';
  const [label, setLabel] = useState('');
  const [days, setDays] = useState('7');
  const [rows, setRows] = useState<Grant[]>();
  const [issued, setIssued] = useState<{ id: string; code: string }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    apiFetch<{ grants: Grant[] }>(url)
      .then(r => { if (current) setRows(r.grants); })
      .catch(() => { if (current) setError('Could not load client access. Reopen this tab to retry.'); });
    return () => { current = false; };
  }, [url]);

  async function update(id?: string) {
    setBusy(true);
    setError('');
    try {
      if (id) {
        await apiFetch(url + '/' + id, { method: 'DELETE' });
        setRows(rows?.filter(grant => grant.id !== id));
        if (issued?.id === id) setIssued(undefined);
      } else {
        const { code, ...grant } = await apiFetch<Omit<Grant, 'lastViewedAt'> & { code: string }>(url, {
          method: 'POST', body: JSON.stringify({ label, days: Number(days) }),
        });
        setRows([{ ...grant, lastViewedAt: null }, ...(rows ?? [])]);
        setLabel('');
        setIssued({ id: grant.id, code });
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not update access.'); }
    finally { setBusy(false); }
  }

  return <Stack gap={3}>
    <Text as="h2" weight="semibold">Client report · {project.primaryDomain}</Text>
    <Text color="secondary">
      Anyone with a code can compare two 30-day periods of AI visibility, audit results and conversion counts
      for this website. Revenue, raw answers and workspace access stay private.
    </Text>
    {error && <Banner status="error" title="Client access" description={error} />}
    {!rows && !error && <Text>Loading client access…</Text>}
    {rows && <>
      {issued ? <Stack gap={2}>
        <TextInput label="Report address" value={location.origin + '/?client=report'} isReadOnly onChange={() => {}} />
        <TextInput label="Access code" value={issued.code} isReadOnly onChange={() => {}}
          description="Copy this code now. Share it privately, separately from the address." />
        <Button label="Hide code" onClick={() => setIssued(undefined)} />
      </Stack> : <Stack direction="horizontal" align="end" gap={3} wrap="wrap">
        <TextInput label="Private label" placeholder="Client review" value={label} onChange={setLabel} />
        <Selector label="Expires after" value={days} onChange={value => value && setDays(value)}
          options={['1', '7', '14', '30'].map(value => ({ value, label: value === '1' ? '1 day' : value + ' days' }))} />
        <Button label="Create client code" variant="primary" isDisabled={busy || !label.trim() || label.length > 80}
          onClick={() => void update()} />
      </Stack>}
      {rows.length === 0 && <Text size="sm" color="secondary">No active client codes</Text>}
      {rows.map(row => <Stack key={row.id} direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
        <Stack gap={0.5}>
          <Text weight="medium">{row.label}</Text>
          <Text size="sm" color="secondary">Expires {new Date(row.expiresAt).toLocaleString('en-GB')} · {row.lastViewedAt
            ? 'Last viewed ' + new Date(row.lastViewedAt).toLocaleString('en-GB') : 'Unopened'}</Text>
        </Stack>
        <Button label="Revoke code" size="sm" isDisabled={busy} onClick={() => void update(row.id)} />
      </Stack>)}
    </>}
    <Divider />
  </Stack>;
}
