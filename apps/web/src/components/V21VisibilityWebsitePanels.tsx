import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Divider } from '@astryxdesign/core/Divider';
import { Grid } from '@astryxdesign/core/Grid';
import { Selector } from '@astryxdesign/core/Selector';
import { Stack } from '@astryxdesign/core/Stack';
import { Table, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Token } from '@astryxdesign/core/Token';
import { apiFetch, downloadProtected, type OverviewResponse } from '../api.js';
import { LoadState, NoticeBanner, PanelCard, fmtPct, pid, post, useAction, useCan, useV21Load } from './V21Shared.js';
import { parseExtractionRules } from './v21-parsers.js';
export { parseExtractionRules };

type Clustered = {
  evidenceOrigin: string;
  engineFilter: string;
  observationCount: number;
  promptClusterCount: number;
  answersMentioningBrand: number;
  visibilityRatePct: number | null;
  visibilityCiPct: { low: number; high: number } | null;
  shareOfVoicePct: number | null;
  displayedCitationRatePct: number | null;
  displayedCitationCiPct: { low: number; high: number } | null;
  retrievedOnlyCitationsExcluded: number;
};
type FactKey = 'price' | 'founded_year' | 'warranty_years' | 'service_area' | 'metric' | 'claim';
type Fact = { id: string; key: FactKey; label: string; value: string; currency?: string; revision?: string };
type Conflict = { factLabel: string; approvedValue: string; observedClaim: string; quotedSentence: string; severity: 'high' | 'medium'; reason: string };
type ReconcileResult = { observationId: string; engine: string; query: string; conflicts: Conflict[] };

const FACT_KEYS: Array<{ value: FactKey; label: string }> = [
  { value: 'price', label: 'Price' },
  { value: 'founded_year', label: 'Founded year' },
  { value: 'warranty_years', label: 'Warranty (years)' },
  { value: 'service_area', label: 'Service area' },
  { value: 'metric', label: 'Metric' },
  { value: 'claim', label: 'Claim' },
];

/** Visibility → "Evidence quality & approved facts". */
export function V21AiEvidencePanel({ projectId, observations }: { projectId: string; observations: OverviewResponse['observations'] }) {
  return (
    <Stack gap={4}>
      <ClusteredMetrics projectId={projectId} engines={[...new Set(observations.map((o) => o.engine))]} />
      <ApprovedFacts projectId={projectId} />
      <SurfaceEvidence projectId={projectId} observations={observations} />
      <LocalModelProbe projectId={projectId} />
    </Stack>
  );
}

function ClusteredMetrics({ projectId, engines }: { projectId: string; engines: string[] }) {
  const [source, setSource] = useState('live_observed');
  const [engine, setEngine] = useState('');
  const state = useV21Load<Clustered>(`${pid(projectId)}/visibility/clustered-metrics?source=${source}${engine ? `&engine=${encodeURIComponent(engine)}` : ''}`);
  const d = state.data;
  const ci = (c: { low: number; high: number } | null) => (c ? `95% CI ${c.low.toFixed(1)}–${c.high.toFixed(1)}%` : 'Too few answers for an interval');
  return (
    <PanelCard
      title="Prompt-clustered visibility"
      description="Rates count each prompt cluster once, with bootstrap confidence intervals. Citations an engine retrieved but did not display are excluded."
      actions={
        <Stack direction="horizontal" gap={2} wrap="wrap">
          <Selector label="Evidence" value={source} onChange={(v) => typeof v === 'string' && setSource(v)} options={[{ value: 'live_observed', label: 'Live observations' }, { value: 'imported', label: 'Imported' }, { value: 'demo_seed', label: 'Fictional demo' }]} />
          <Selector label="Engine" value={engine} onChange={(v) => typeof v === 'string' && setEngine(v)} options={[{ value: '', label: 'All engines' }, ...engines.map((e) => ({ value: e, label: e }))]} />
        </Stack>
      }
    >
      <LoadState state={state} isEmpty={!d?.observationCount} emptyTitle="No AI answers for this evidence type" emptyDescription="Run an AI visibility check or import answers to measure clustered visibility.">
        {d && (
          <Grid columns={{ minWidth: 200, max: 4 }} gap={2}>
            <Metric label="Brand visibility" value={fmtPct(d.visibilityRatePct)} detail={ci(d.visibilityCiPct)} />
            <Metric label="Displayed citation rate" value={fmtPct(d.displayedCitationRatePct)} detail={ci(d.displayedCitationCiPct)} />
            <Metric label="Share of voice" value={fmtPct(d.shareOfVoicePct)} detail="Brand vs tracked competitor mentions" />
            <Metric label="Answers / prompt clusters" value={`${d.observationCount} / ${d.promptClusterCount}`} detail={`${d.retrievedOnlyCitationsExcluded} retrieved-only citations excluded`} />
          </Grid>
        )}
      </LoadState>
    </PanelCard>
  );
}

function Metric({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <Stack gap={0.5}>
      <Text size="xsm" color="secondary">{label}</Text>
      <Text size="lg" weight="semibold">{value}</Text>
      <Text size="xsm" color="secondary">{detail}</Text>
    </Stack>
  );
}

function ApprovedFacts({ projectId }: { projectId: string }) {
  const canRun = useCan('research:run');
  const [facts, setFacts] = useState<Fact[]>([]);
  const [key, setKey] = useState<FactKey>('price');
  const [label, setLabel] = useState('');
  const [value, setValue] = useState('');
  const [openTasks, setOpenTasks] = useState(true);
  const [result, setResult] = useState<{ inspectedObservations: number; totalConflicts: number; createdTasks: number; results: ReconcileResult[] } | null>(null);
  const { busy, notice, setNotice, run } = useAction();
  const addFact = () => {
    setFacts((f) => [...f, { id: `fact_${Date.now()}`, key, label: label.trim(), value: value.trim(), revision: new Date().toISOString().slice(0, 10) }]);
    setLabel('');
    setValue('');
  };
  const reconcile = () =>
    run(async () => {
      const r = await apiFetch<{ inspectedObservations: number; totalConflicts: number; createdTasks: number; results: ReconcileResult[] }>(
        `${pid(projectId)}/visibility/reconcile-facts`,
        post({ approvedFacts: facts.length ? facts : undefined, openReviewTasks: openTasks }),
      );
      setResult(r);
      return r;
    }, (r) => `Checked ${r.inspectedObservations} answers: ${r.totalConflicts} conflicts${r.createdTasks ? `, ${r.createdTasks} review tasks opened` : ''}.`);
  const rows = (result?.results ?? []).flatMap((r) => r.conflicts.map((c, i) => ({ id: `${r.observationId}_${i}`, engine: r.engine, query: r.query, ...c })));
  return (
    <PanelCard title="Approved facts vs AI answers" description="Compares stored AI answers with facts you approve. Uses the facts saved on the project profile when none are entered here.">
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      {canRun ? (
        <>
          <Grid columns={{ minWidth: 160, max: 4 }} gap={2} align="end">
            <Selector label="Fact type" value={key} onChange={(v) => typeof v === 'string' && setKey(v as FactKey)} options={FACT_KEYS} />
            <TextInput label="Label" value={label} onChange={setLabel} placeholder="Standard jetting call-out" />
            <TextInput label="Approved value" value={value} onChange={setValue} placeholder="£95" />
            <Button label="Add fact" variant="ghost" isDisabled={!label.trim() || !value.trim()} onClick={addFact} />
          </Grid>
          {facts.length > 0 && (
            <Stack direction="horizontal" gap={1} wrap="wrap">
              {facts.map((f) => <Token key={f.id} size="sm" label={`${f.label}: ${f.value}`} />)}
            </Stack>
          )}
          <Stack direction="horizontal" gap={2} align="end" wrap="wrap">
            <Selector label="On conflict" value={openTasks ? 'yes' : 'no'} onChange={(v) => setOpenTasks(v === 'yes')} options={[{ value: 'yes', label: 'Open a review task' }, { value: 'no', label: 'Report only' }]} />
            <Button label="Check answers" variant="secondary" isLoading={busy} onClick={() => void reconcile()} />
          </Stack>
        </>
      ) : (
        <Text size="sm" color="secondary">Analysts and above can check answers against approved facts.</Text>
      )}
      {result && (
        <Table
          idKey="id"
          density="compact"
          data={rows}
          emptyState={<Text size="sm" color="secondary">No conflicting claims found in {result.inspectedObservations} answers.</Text>}
          columns={[
            { key: 'f', header: 'Fact', renderCell: (r) => <Text size="sm" weight="medium">{r.factLabel}: {r.approvedValue}</Text> },
            { key: 'o', header: 'Answer claims', renderCell: (r) => <Text size="sm">{r.observedClaim}</Text> },
            { key: 'q', header: 'Quoted', renderCell: (r) => <Text size="xsm" color="secondary" maxLines={2}>{r.engine} · “{r.quotedSentence}”</Text> },
            { key: 's', header: 'Severity', renderCell: (r) => <Token size="sm" color={r.severity === 'high' ? 'red' : 'yellow'} label={r.severity} /> },
          ]}
        />
      )}
    </PanelCard>
  );
}

function SurfaceEvidence({ projectId, observations }: { projectId: string; observations: OverviewResponse['observations'] }) {
  const canRun = useCan('research:run');
  const [obsId, setObsId] = useState(observations[0]?.id ?? '');
  const [fanouts, setFanouts] = useState('');
  const [surface, setSurface] = useState('');
  const [shopping, setShopping] = useState('');
  const [saved, setSaved] = useState<{ queryFanouts: unknown; shoppingResults: unknown } | null>(null);
  const { busy, notice, setNotice, run } = useAction();
  if (!canRun) return null;
  const save = () =>
    run(async () => {
      const items = shopping.split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
        const [title, price, merchant] = line.split('|').map((x) => x.trim());
        return { title, price: price || null, merchant: merchant || null };
      });
      const r = await apiFetch<{ observation: { queryFanouts: unknown; shoppingResults: unknown } }>(
        `${pid(projectId)}/visibility/${encodeURIComponent(obsId)}/surface-evidence`,
        post({
          queryFanouts: fanouts.trim() ? fanouts.split('\n').map((l) => l.trim()).filter(Boolean) : null,
          shoppingSurface: surface.trim() || undefined,
          shoppingItems: shopping.trim() ? items : null,
        }),
      );
      setSaved(r.observation);
    }, 'Surface evidence stored. Blank fields stay “not exposed” instead of empty.');
  return (
    <PanelCard title="Answer surfaces: query fan-out & shopping" description="Record what the engine exposed for one stored answer. Leave a field blank when the engine did not expose it.">
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      {observations.length === 0 ? (
        <Text size="sm" color="secondary">No stored AI answers yet.</Text>
      ) : (
        <Grid columns={{ minWidth: 220, max: 3 }} gap={2} align="end">
          <Selector label="Stored answer" value={obsId} onChange={(v) => typeof v === 'string' && setObsId(v)} options={observations.slice(0, 100).map((o) => ({ value: o.id, label: `${o.engine} · ${o.query}`.slice(0, 90) }))} />
          <TextArea label="Query fan-out (one per line)" value={fanouts} onChange={setFanouts} rows={3} />
          <Stack gap={2}>
            <TextInput label="Shopping surface" value={surface} onChange={setSurface} placeholder="Google AI Mode shopping" />
            <TextArea label="Shopping items (title | price | merchant)" value={shopping} onChange={setShopping} rows={3} />
          </Stack>
          <Button label="Store surface evidence" variant="secondary" isLoading={busy} isDisabled={!obsId} onClick={() => void save()} />
        </Grid>
      )}
      {saved && <Text size="xsm" color="secondary">Stored: {JSON.stringify(saved).slice(0, 300)}</Text>}
    </PanelCard>
  );
}

function LocalModelProbe({ projectId }: { projectId: string }) {
  const canRun = useCan('research:run');
  const [query, setQuery] = useState('');
  const [model, setModel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [answer, setAnswer] = useState<{ returnedModel: string; factConflicts: Conflict[]; observation: { rawResponseText?: string; mentioned?: boolean; cited?: boolean } } | null>(null);
  const { busy, notice, setNotice, run } = useAction();
  if (!canRun) return null;
  const probe = () =>
    run(async () => {
      const r = await apiFetch<{ returnedModel: string; factConflicts: Conflict[]; observation: { rawResponseText?: string; mentioned?: boolean; cited?: boolean } }>(
        `${pid(projectId)}/visibility/local-probe`,
        post({ query: query.trim(), model: model.trim(), baseUrl: baseUrl.trim() || undefined }),
      );
      setAnswer(r);
      return r;
    }, (r) => `Answer stored from ${r.returnedModel}.`);
  return (
    <PanelCard title="Self-hosted model check" description="Ask a model you run (an OpenAI-compatible endpoint on your own hardware). No external AI service is called.">
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      <Grid columns={{ minWidth: 200, max: 4 }} gap={2} align="end">
        <TextInput label="Buyer question" value={query} onChange={setQuery} placeholder="Who offers drain jetting in Leeds?" />
        <TextInput label="Model name" value={model} onChange={setModel} placeholder="llama3.1:8b" />
        <TextInput label="Endpoint (blank = server default)" value={baseUrl} onChange={setBaseUrl} placeholder="http://ollama.internal:11434/v1" />
        <Button label="Ask model" variant="secondary" isLoading={busy} isDisabled={!query.trim() || !model.trim()} onClick={() => void probe()} />
      </Grid>
      {answer && (
        <Stack gap={1}>
          <Stack direction="horizontal" gap={1} wrap="wrap">
            <Token size="sm" label={answer.returnedModel} />
            <Token size="sm" color={answer.observation.mentioned ? 'green' : 'default'} label={answer.observation.mentioned ? 'Brand mentioned' : 'Not mentioned'} />
            <Token size="sm" color={answer.factConflicts.length ? 'red' : 'green'} label={`${answer.factConflicts.length} fact conflicts`} />
          </Stack>
          <Text size="sm" maxLines={6}>{answer.observation.rawResponseText ?? ''}</Text>
        </Stack>
      )}
    </PanelCard>
  );
}

type NapRow = { id: string; directory: string; listingUrl: string | null; status: string; mismatches: Array<{ field: string; expected: string; observed: string | null }>; observedName: string | null; observedPhone: string | null; checkedAt: string; dataOrigin: string };
type ReviewRow = { id: string; locationName: string; reviewerName: string; rating: number; reviewText: string; replyStatus: string; draftReply: string | null; publishedAt: string; provider: string };

/** Visibility → "Local search". */
export function V21LocalPanel({ projectId, business }: { projectId: string; business?: { name?: string; address?: string; phone?: string; website?: string } }) {
  return (
    <Stack gap={4}>
      <NapConsistency projectId={projectId} business={business} />
      <ReviewInbox projectId={projectId} />
    </Stack>
  );
}

function NapConsistency({ projectId, business }: { projectId: string; business?: { name?: string; address?: string; phone?: string; website?: string } }) {
  const canRun = useCan('research:run');
  const state = useV21Load<{ listings: NapRow[] }>(`${pid(projectId)}/local/nap`);
  const [canon, setCanon] = useState({ name: business?.name ?? '', address: business?.address ?? '', phone: business?.phone ?? '' });
  const [listing, setListing] = useState({ directory: '', listingUrl: '', observedName: '', observedAddress: '', observedPhone: '' });
  const { busy, notice, setNotice, run } = useAction();
  const check = () =>
    run(async () => {
      const r = await apiFetch<{ checked: number; consistent: number; mismatched: number; missing: number }>(
        `${pid(projectId)}/local/nap`,
        post({
          canonical: canon,
          listings: [{
            directory: listing.directory.trim(),
            listingUrl: listing.listingUrl.trim() || undefined,
            observedName: listing.observedName.trim() || null,
            observedAddress: listing.observedAddress.trim() || null,
            observedPhone: listing.observedPhone.trim() || null,
          }],
        }),
      );
      setListing({ directory: '', listingUrl: '', observedName: '', observedAddress: '', observedPhone: '' });
      await state.reload();
      return r;
    }, (r) => (r.mismatched ? 'Listing differs from your business details.' : r.missing ? 'Listing is missing details.' : 'Listing matches your business details.'));
  const columns: TableColumn<NapRow>[] = [
    { key: 'd', header: 'Directory', renderCell: (r) => <Text size="sm" weight="medium">{r.directory}</Text> },
    { key: 's', header: 'Status', renderCell: (r) => <Token size="sm" color={r.status === 'consistent' ? 'green' : r.status === 'mismatch' ? 'red' : 'yellow'} label={r.status} /> },
    { key: 'm', header: 'Differences', renderCell: (r) => <Text size="xsm" color="secondary">{r.mismatches.length ? r.mismatches.map((m) => `${m.field}: “${m.observed ?? 'missing'}”`).join('; ') : '—'}</Text> },
    { key: 'c', header: 'Checked', renderCell: (r) => <Text size="xsm" color="secondary">{r.checkedAt.slice(0, 10)}</Text> },
  ];
  const set = (k: keyof typeof listing) => (v: string) => setListing((l) => ({ ...l, [k]: v }));
  return (
    <PanelCard title="Listing consistency (NAP)" description="Compares the name, address and phone a directory shows with your approved business details.">
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      <LoadState state={state} isEmpty={!state.data?.listings.length && !canRun} emptyTitle="No listings checked yet">
        {canRun && (
          <Stack gap={2}>
            <Grid columns={{ minWidth: 180, max: 3 }} gap={2}>
              <TextInput label="Business name" value={canon.name} onChange={(v) => setCanon((c) => ({ ...c, name: v }))} />
              <TextInput label="Business address" value={canon.address} onChange={(v) => setCanon((c) => ({ ...c, address: v }))} />
              <TextInput label="Business phone" value={canon.phone} onChange={(v) => setCanon((c) => ({ ...c, phone: v }))} />
            </Grid>
            <Grid columns={{ minWidth: 160, max: 6 }} gap={2} align="end">
              <TextInput label="Directory" value={listing.directory} onChange={set('directory')} placeholder="Yell" />
              <TextInput label="Listing URL" value={listing.listingUrl} onChange={set('listingUrl')} />
              <TextInput label="Name shown" value={listing.observedName} onChange={set('observedName')} />
              <TextInput label="Address shown" value={listing.observedAddress} onChange={set('observedAddress')} />
              <TextInput label="Phone shown" value={listing.observedPhone} onChange={set('observedPhone')} />
              <Button label="Check listing" variant="secondary" isLoading={busy} isDisabled={!listing.directory.trim() || !canon.name.trim() || !canon.address.trim() || !canon.phone.trim()} onClick={() => void check()} />
            </Grid>
          </Stack>
        )}
        <Table idKey="id" density="compact" data={state.data?.listings ?? []} columns={columns} emptyState={false} />
      </LoadState>
    </PanelCard>
  );
}

function ReviewInbox({ projectId }: { projectId: string }) {
  const canRun = useCan('research:run');
  const canWrite = useCan('content:write');
  const canApprove = useCan('content:approve');
  const state = useV21Load<{ reviews: ReviewRow[] }>(`${pid(projectId)}/local/reviews`);
  const [editing, setEditing] = useState<ReviewRow | null>(null);
  const [draft, setDraft] = useState('');
  const [receipt, setReceipt] = useState('');
  const [imp, setImp] = useState({ locationName: '', reviewerName: '', rating: '5', reviewText: '', externalReviewId: '' });
  const { busy, notice, setNotice, run } = useAction();
  const call = (path: string, init: RequestInit, text: string) =>
    run(async () => {
      await apiFetch(`${pid(projectId)}/local/reviews/${path}`, init);
      await state.reload();
    }, text);
  const importReview = () =>
    run(async () => {
      await apiFetch(`${pid(projectId)}/local/reviews`, post({
        reviews: [{
          locationId: imp.locationName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          locationName: imp.locationName.trim(),
          provider: 'manual_import',
          externalReviewId: imp.externalReviewId.trim() || `manual-${Date.now()}`,
          reviewerName: imp.reviewerName.trim(),
          rating: Number(imp.rating),
          reviewText: imp.reviewText.trim(),
          publishedAt: new Date().toISOString(),
        }],
      }));
      setImp({ locationName: '', reviewerName: '', rating: '5', reviewText: '', externalReviewId: '' });
      await state.reload();
    }, 'Review imported into the inbox.');
  const columns: TableColumn<ReviewRow>[] = [
    {
      key: 'r',
      header: 'Review',
      renderCell: (r) => (
        <Stack gap={0}>
          <Text size="sm" weight="medium">{'★'.repeat(Math.max(0, Math.min(5, r.rating)))} {r.reviewerName} · {r.locationName}</Text>
          <Text size="xsm" color="secondary" maxLines={2}>{r.reviewText}</Text>
        </Stack>
      ),
    },
    { key: 'd', header: 'Reply draft', renderCell: (r) => <Text size="xsm" maxLines={2}>{r.draftReply ?? '—'}</Text> },
    { key: 's', header: 'Status', renderCell: (r) => <Token size="sm" color={r.replyStatus === 'posted' ? 'green' : r.replyStatus === 'approved' ? 'blue' : 'default'} label={r.replyStatus.replaceAll('_', ' ')} /> },
    {
      key: 'a',
      header: 'Actions',
      align: 'end',
      renderCell: (r) => (
        <Stack direction="horizontal" gap={1} justify="end" wrap="wrap">
          {canWrite && r.replyStatus !== 'posted' && <Button size="sm" variant="ghost" label="Draft reply" isDisabled={busy} onClick={() => { setEditing(r); setDraft(r.draftReply ?? ''); }} />}
          {canApprove && r.draftReply && !['approved', 'posted'].includes(r.replyStatus) && (
            <Button size="sm" variant="secondary" label="Approve reply" isDisabled={busy} onClick={() => void call(`${encodeURIComponent(r.id)}/approve`, post(), 'Reply approved. Post it on the platform, then record it here.')} />
          )}
          {canApprove && r.replyStatus === 'approved' && (
            <Button size="sm" variant="ghost" label="Record as posted" isDisabled={busy} onClick={() => void call(`${encodeURIComponent(r.id)}/mark-posted`, post({ externalReceiptRef: receipt.trim() || undefined }), 'Posted reply recorded.')} />
          )}
        </Stack>
      ),
    },
  ];
  return (
    <PanelCard title="Review inbox" description="Replies are drafted, approved by a person, posted by you on the platform, then recorded. Ownvero Rank never posts replies itself.">
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      <LoadState state={state} isEmpty={!state.data?.reviews.length && !canRun} emptyTitle="No reviews imported">
        {editing && (
          <Stack gap={2}>
            <TextArea label={`Reply to ${editing.reviewerName}`} value={draft} onChange={setDraft} rows={3} />
            <Stack direction="horizontal" gap={2}>
              <Button label="Save draft" variant="secondary" isDisabled={busy || !draft.trim()} onClick={() => void call(`${encodeURIComponent(editing.id)}/draft`, { method: 'PATCH', body: JSON.stringify({ draftReply: draft.trim() }) }, 'Draft saved.').then(() => setEditing(null))} />
              <Button label="Cancel" variant="ghost" onClick={() => setEditing(null)} />
            </Stack>
          </Stack>
        )}
        {canApprove && <TextInput label="Platform receipt reference (optional, used when recording a posted reply)" value={receipt} onChange={setReceipt} />}
        <Table idKey="id" density="compact" data={state.data?.reviews ?? []} columns={columns} emptyState={false} />
        {canRun && (
          <>
            <Divider />
            <Text size="sm" weight="medium">Import a review</Text>
            <Grid columns={{ minWidth: 160, max: 6 }} gap={2} align="end">
              <TextInput label="Location" value={imp.locationName} onChange={(v) => setImp((s) => ({ ...s, locationName: v }))} />
              <TextInput label="Reviewer" value={imp.reviewerName} onChange={(v) => setImp((s) => ({ ...s, reviewerName: v }))} />
              <Selector label="Rating" value={imp.rating} onChange={(v) => typeof v === 'string' && setImp((s) => ({ ...s, rating: v }))} options={['5', '4', '3', '2', '1'].map((n) => ({ value: n, label: `${n} stars` }))} />
              <TextInput label="Platform review ID" value={imp.externalReviewId} onChange={(v) => setImp((s) => ({ ...s, externalReviewId: v }))} />
              <TextArea label="Review text" value={imp.reviewText} onChange={(v) => setImp((s) => ({ ...s, reviewText: v }))} rows={2} />
              <Button label="Import review" variant="secondary" isLoading={busy} isDisabled={!imp.locationName.trim() || !imp.reviewerName.trim() || !imp.reviewText.trim()} onClick={() => void importReview()} />
            </Grid>
          </>
        )}
      </LoadState>
    </PanelCard>
  );
}

type Extraction = { name: string; kind: string; selector: string; values: string[]; matchCount: number; truncated: boolean; error?: string };
type Diff = { sourceReadiness: number; renderedReadiness: number; readinessDelta: number; changes: Array<{ field: string; sourceValue: unknown; renderedValue: unknown }>; internalLinksAdded: string[]; structuredDataAdded: string[]; jsDependentSignals: string[] };
type RenderResult = {
  auditId: string;
  finalUrl: string;
  statusCode: number;
  elapsedMs: number;
  browserVersion: string;
  readinessScore: number;
  title: string;
  wordCount: number;
  defects: Array<{ code: string; severity: string; message: string }>;
  renderedDiff: Diff;
  customExtractions: Extraction[];
  allowedSubrequests: number;
  blockedSubrequests: number;
  consoleErrors: string[];
};
type Architecture = {
  inspectedPages: number;
  linkDepth: { maxDepth: number; deepUrls: string[]; unreachableUrls: string[]; hubUrls: Array<{ url: string; inbound: number; outbound: number; depth: number | null }> };
  hreflangReport: { pagesWithHreflang: number; totalLinks: number; issues: Array<{ code: string; url: string; hreflang: string; detail: string }> };
  nearDuplicates: Array<{ urlA: string; urlB: string; similarityPct: number }>;
};


/** Website → "Rendering & extraction". */
export function V21WebsiteDepthPanel({ projectId, crawls, primaryDomain }: { projectId: string; crawls: NonNullable<OverviewResponse['crawls']>; primaryDomain: string }) {
  return (
    <Stack gap={4}>
      <RenderedCrawl projectId={projectId} primaryDomain={primaryDomain} />
      <CrawlArchitecture projectId={projectId} crawls={crawls} />
      <OfflineTools projectId={projectId} />
    </Stack>
  );
}

function RenderedCrawl({ projectId, primaryDomain }: { projectId: string; primaryDomain: string }) {
  const canRun = useCan('research:run');
  const [url, setUrl] = useState(`https://${primaryDomain}/`);
  const [rules, setRules] = useState('');
  const [result, setResult] = useState<RenderResult | null>(null);
  const { busy, notice, setNotice, run } = useAction();
  const render = () =>
    run(async () => {
      const r = await apiFetch<RenderResult>(`${pid(projectId)}/audits/render-crawl`, post({ url: url.trim(), extractionRules: parseExtractionRules(rules) }));
      setResult(r);
      return r;
    }, (r) => `Rendered in ${(r.elapsedMs / 1000).toFixed(1)}s with ${r.browserVersion}; audit saved.`);
  return (
    <PanelCard title="Rendered page check" description="Loads one page in the isolated headless browser, compares source with rendered HTML and runs your extraction rules. Private-network and off-site requests are blocked.">
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      {canRun ? (
        <Grid columns={{ minWidth: 220, max: 3 }} gap={2} align="end">
          <TextInput label="Page URL" value={url} onChange={setUrl} />
          <TextArea label="Extraction rules (optional)" description="One per line: name | css, xpath or regex | selector" value={rules} onChange={setRules} rows={3} />
          <Button label="Render and audit" variant="secondary" isLoading={busy} isDisabled={!url.trim()} onClick={() => void render()} />
        </Grid>
      ) : (
        <Text size="sm" color="secondary">Analysts and above can run rendered checks.</Text>
      )}
      {result && (
        <Stack gap={2}>
          <Stack direction="horizontal" gap={1} wrap="wrap">
            <Token size="sm" label={`HTTP ${result.statusCode}`} />
            <Token size="sm" label={`Readiness ${result.readinessScore}`} />
            <Token size="sm" color={result.renderedDiff.readinessDelta > 0 ? 'yellow' : 'default'} label={`Source → rendered ${result.renderedDiff.sourceReadiness} → ${result.renderedDiff.renderedReadiness}`} />
            <Token size="sm" label={`${result.allowedSubrequests} requests allowed / ${result.blockedSubrequests} blocked`} />
            {result.consoleErrors.length > 0 && <Token size="sm" color="red" label={`${result.consoleErrors.length} console errors`} />}
          </Stack>
          {result.renderedDiff.jsDependentSignals.length > 0 && (
            <Text size="sm">Depends on JavaScript: {result.renderedDiff.jsDependentSignals.join(', ')}</Text>
          )}
          <Table
            idKey="field"
            density="compact"
            data={result.renderedDiff.changes}
            emptyState={<Text size="sm" color="secondary">Source and rendered HTML agree on title, headings, links and structured data.</Text>}
            columns={[
              { key: 'f', header: 'Signal', renderCell: (c) => <Text size="sm" weight="medium">{c.field}</Text> },
              { key: 's', header: 'Source HTML', renderCell: (c) => <Text size="xsm" maxLines={2}>{String(c.sourceValue ?? '—')}</Text> },
              { key: 'r', header: 'Rendered', renderCell: (c) => <Text size="xsm" maxLines={2}>{String(c.renderedValue ?? '—')}</Text> },
            ]}
          />
          {result.customExtractions.length > 0 && <ExtractionTable rows={result.customExtractions} />}
        </Stack>
      )}
    </PanelCard>
  );
}

function ExtractionTable({ rows }: { rows: Extraction[] }) {
  return (
    <Table
      idKey="name"
      density="compact"
      data={rows}
      columns={[
        { key: 'n', header: 'Rule', renderCell: (r) => <Text size="sm" weight="medium">{r.name} <Text as="span" size="xsm" color="secondary">({r.kind})</Text></Text> },
        { key: 'c', header: 'Matches', align: 'end', renderCell: (r) => <Text size="sm">{r.error ? '—' : r.matchCount}</Text> },
        { key: 'v', header: 'Values', renderCell: (r) => <Text size="xsm" maxLines={3} color={r.error ? 'secondary' : undefined}>{r.error ?? r.values.slice(0, 5).join(' · ')}</Text> },
      ]}
    />
  );
}

function CrawlArchitecture({ projectId, crawls }: { projectId: string; crawls: NonNullable<OverviewResponse['crawls']> }) {
  const [crawlId, setCrawlId] = useState(crawls[0]?.id ?? '');
  const state = useV21Load<Architecture>(crawlId ? `${pid(projectId)}/crawls/${encodeURIComponent(crawlId)}/architecture` : null);
  const { busy, notice, setNotice, run } = useAction();
  const exportIssues = (format: 'csv' | 'xlsx') =>
    run(() => downloadProtected(`${pid(projectId)}/crawls/${encodeURIComponent(crawlId)}/issues/export?format=${format}`, `ownvero-rank-crawl-issues.${format}`), `Issue export (${format.toUpperCase()}) downloaded.`);
  const d = state.data;
  return (
    <PanelCard
      title="Site architecture, hreflang & near duplicates"
      description="Click depth from the start URL, reciprocal hreflang checks and SimHash near-duplicates for one stored crawl."
      actions={
        crawls.length > 0 ? (
          <Stack direction="horizontal" gap={2} align="end" wrap="wrap">
            <Selector label="Crawl" value={crawlId} onChange={(v) => typeof v === 'string' && setCrawlId(v)} options={crawls.map((c) => ({ value: c.id, label: `${c.seedUrl} · ${c.pagesCrawled} pages · ${c.status}` }))} />
            <Button label="Export CSV" variant="ghost" isDisabled={busy || !crawlId} onClick={() => void exportIssues('csv')} />
            <Button label="Export Excel" variant="ghost" isDisabled={busy || !crawlId} onClick={() => void exportIssues('xlsx')} />
          </Stack>
        ) : undefined
      }
    >
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      {!crawls.length ? (
        <Text size="sm" color="secondary">Run a site crawl to see architecture findings.</Text>
      ) : (
        <LoadState state={state} emptyTitle="No crawl selected">
          {d && (
            <Stack gap={2}>
              <Stack direction="horizontal" gap={1} wrap="wrap">
                <Token size="sm" label={`${d.inspectedPages} pages`} />
                <Token size="sm" label={`Max depth ${d.linkDepth.maxDepth}`} />
                <Token size="sm" color={d.linkDepth.deepUrls.length ? 'yellow' : 'green'} label={`${d.linkDepth.deepUrls.length} deeper than 3 clicks`} />
                <Token size="sm" color={d.linkDepth.unreachableUrls.length ? 'red' : 'green'} label={`${d.linkDepth.unreachableUrls.length} unreachable`} />
                <Token size="sm" color={d.hreflangReport.issues.length ? 'yellow' : 'green'} label={`${d.hreflangReport.issues.length} hreflang issues`} />
                <Token size="sm" color={d.nearDuplicates.length ? 'yellow' : 'green'} label={`${d.nearDuplicates.length} near-duplicate pairs`} />
              </Stack>
              <Table
                idKey="url"
                density="compact"
                data={d.linkDepth.hubUrls.slice(0, 10)}
                emptyState={false}
                columns={[
                  { key: 'u', header: 'Hub page', renderCell: (h) => <Text size="xsm" wordBreak="break-all">{h.url}</Text> },
                  { key: 'd', header: 'Depth', align: 'end', renderCell: (h) => <Text size="sm">{h.depth ?? 'unreachable'}</Text> },
                  { key: 'i', header: 'Inbound', align: 'end', renderCell: (h) => <Text size="sm">{h.inbound}</Text> },
                  { key: 'o', header: 'Outbound', align: 'end', renderCell: (h) => <Text size="sm">{h.outbound}</Text> },
                ]}
              />
              {d.hreflangReport.issues.length > 0 && (
                <Table
                  idKey={(i) => `${i.code}|${i.url}|${i.hreflang}`}
                  density="compact"
                  data={d.hreflangReport.issues.slice(0, 50)}
                  columns={[
                    { key: 'c', header: 'Hreflang issue', renderCell: (i) => <Token size="sm" label={i.code.replace('HREFLANG_', '').replaceAll('_', ' ').toLowerCase()} /> },
                    { key: 'u', header: 'Page', renderCell: (i) => <Text size="xsm" wordBreak="break-all">{i.url} ({i.hreflang})</Text> },
                    { key: 'd', header: 'Detail', renderCell: (i) => <Text size="xsm">{i.detail}</Text> },
                  ]}
                />
              )}
              {d.nearDuplicates.length > 0 && (
                <Table
                  idKey={(p) => `${p.urlA}|${p.urlB}`}
                  density="compact"
                  data={d.nearDuplicates.slice(0, 50)}
                  columns={[
                    { key: 'a', header: 'Page A', renderCell: (p) => <Text size="xsm" wordBreak="break-all">{p.urlA}</Text> },
                    { key: 'b', header: 'Page B', renderCell: (p) => <Text size="xsm" wordBreak="break-all">{p.urlB}</Text> },
                    { key: 's', header: 'Similarity', align: 'end', renderCell: (p) => <Text size="sm">{fmtPct(p.similarityPct)}</Text> },
                  ]}
                />
              )}
            </Stack>
          )}
        </LoadState>
      )}
    </PanelCard>
  );
}

function OfflineTools({ projectId }: { projectId: string }) {
  const canRun = useCan('research:run');
  const [mode, setMode] = useState<'extract' | 'compare'>('extract');
  const [html, setHtml] = useState('');
  const [rendered, setRendered] = useState('');
  const [url, setUrl] = useState('');
  const [rules, setRules] = useState('');
  const [extractions, setExtractions] = useState<Extraction[] | null>(null);
  const [diff, setDiff] = useState<Diff | null>(null);
  const { busy, notice, setNotice, run } = useAction();
  if (!canRun) return null;
  const go = () =>
    mode === 'extract'
      ? run(async () => {
          const r = await apiFetch<{ extractions: Extraction[] }>(`${pid(projectId)}/audits/extract`, post({ html, rules: parseExtractionRules(rules) }));
          setExtractions(r.extractions);
        }, 'Extraction complete.')
      : run(async () => {
          const r = await apiFetch<{ diff: Diff }>(`${pid(projectId)}/audits/compare-rendered`, post({ url: url.trim(), sourceHtml: html, renderedHtml: rendered }));
          setDiff(r.diff);
        }, 'Comparison complete.');
  return (
    <PanelCard title="Saved HTML tools" description="Run extraction rules or a source-vs-rendered comparison on HTML you already have, without fetching anything.">
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      <Selector label="Tool" value={mode} onChange={(v) => (v === 'extract' || v === 'compare') && setMode(v)} options={[{ value: 'extract', label: 'Custom extraction' }, { value: 'compare', label: 'Compare source and rendered HTML' }]} />
      <Grid columns={{ minWidth: 240, max: 3 }} gap={2} align="end">
        {mode === 'compare' && <TextInput label="Page URL" value={url} onChange={setUrl} />}
        <TextArea label={mode === 'extract' ? 'HTML' : 'Source HTML'} value={html} onChange={setHtml} rows={5} />
        {mode === 'extract' ? (
          <TextArea label="Rules" description="name | css, xpath or regex | selector" value={rules} onChange={setRules} rows={5} />
        ) : (
          <TextArea label="Rendered HTML" value={rendered} onChange={setRendered} rows={5} />
        )}
        <Button label="Run" variant="secondary" isLoading={busy} isDisabled={!html.trim() || (mode === 'extract' ? !parseExtractionRules(rules).length : !rendered.trim() || !url.trim())} onClick={() => void go()} />
      </Grid>
      {mode === 'extract' && extractions && <ExtractionTable rows={extractions} />}
      {mode === 'compare' && diff && (
        <Text size="sm">Readiness {diff.sourceReadiness} → {diff.renderedReadiness}; {diff.changes.length} changed signals; JavaScript-dependent: {diff.jsDependentSignals.join(', ') || 'none'}.</Text>
      )}
    </PanelCard>
  );
}

type ProductRow = { id: string; platform: string; sku: string; variant: string | null; title: string; productUrl: string | null; priceAmount: number; currency: string; availability: string; inventoryQuantity: number | null; syncedAt: string };
type Comparison = { sku: string; landingUrl: string; status: 'aligned' | 'conflict'; issues: string[] };

/** Website → "Ecommerce catalogue". */
export function V21CommercePanel({ projectId }: { projectId: string }) {
  const canRun = useCan('research:run');
  const state = useV21Load<{ products: ProductRow[] }>(`${pid(projectId)}/ecommerce/products`);
  const [platform, setPlatform] = useState<'shopify' | 'woocommerce'>('shopify');
  const [store, setStore] = useState('');
  const [item, setItem] = useState({ sku: '', landingUrl: '', feedPrice: '', feedCurrency: 'GBP', feedAvailability: 'in_stock', pageHtml: '' });
  const [recon, setRecon] = useState<{ total: number; aligned: number; conflicts: number; comparisons: Comparison[] } | null>(null);
  const { busy, notice, setNotice, run } = useAction();
  const sync = () =>
    run(async () => {
      const r = await apiFetch<{ syncedCount: number }>(`${pid(projectId)}/ecommerce/sync-catalogue`, post({ platform, storeBaseUrl: store.trim() }));
      await state.reload();
      return r;
    }, (r) => `Synchronised ${r.syncedCount} product variants from ${platform}.`);
  const reconcile = () =>
    run(async () => {
      const r = await apiFetch<{ total: number; aligned: number; conflicts: number; comparisons: Comparison[] }>(
        `${pid(projectId)}/ecommerce/reconcile-catalogue`,
        post({ items: [{ ...item, feedPrice: Number(item.feedPrice) }] }),
      );
      setRecon(r);
      return r;
    }, (r) => (r.conflicts ? 'Feed and page schema disagree.' : 'Feed and page schema agree.'));
  const columns: TableColumn<ProductRow>[] = [
    {
      key: 't',
      header: 'Product',
      renderCell: (p) => (
        <Stack gap={0}>
          <Text size="sm" weight="medium">{p.title}</Text>
          <Text size="xsm" color="secondary">{p.sku}{p.variant ? ` · ${p.variant}` : ''} · {p.platform}</Text>
        </Stack>
      ),
    },
    { key: 'p', header: 'Price', align: 'end', renderCell: (p) => <Text size="sm">{p.priceAmount.toFixed(2)} {p.currency}</Text> },
    { key: 'a', header: 'Availability', renderCell: (p) => <Token size="sm" color={p.availability === 'in_stock' ? 'green' : 'yellow'} label={p.availability.replaceAll('_', ' ')} /> },
    { key: 'i', header: 'Stock', align: 'end', renderCell: (p) => <Text size="sm">{p.inventoryQuantity ?? '—'}</Text> },
    { key: 's', header: 'Synced', renderCell: (p) => <Text size="xsm" color="secondary">{p.syncedAt.slice(0, 16).replace('T', ' ')}</Text> },
  ];
  const set = (k: keyof typeof item) => (v: string) => setItem((s) => ({ ...s, [k]: v }));
  return (
    <PanelCard title="Ecommerce catalogue" description="Reads products from your Shopify or WooCommerce store with your stored credentials, and checks feed data against product page schema.">
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      {canRun && (
        <Grid columns={{ minWidth: 200, max: 3 }} gap={2} align="end">
          <Selector label="Platform" value={platform} onChange={(v) => (v === 'shopify' || v === 'woocommerce') && setPlatform(v)} options={[{ value: 'shopify', label: 'Shopify Admin API' }, { value: 'woocommerce', label: 'WooCommerce REST API' }]} />
          <TextInput label="Store URL" value={store} onChange={setStore} placeholder="https://shop.example" />
          <Button label="Synchronise catalogue" variant="secondary" isLoading={busy} isDisabled={!store.trim()} onClick={() => void sync()} />
        </Grid>
      )}
      <LoadState state={state} isEmpty={!state.data?.products.length} emptyTitle="No products synchronised" emptyDescription="Store the platform API key in Settings, then synchronise.">
        <Table idKey="id" density="compact" data={state.data?.products ?? []} columns={columns} />
      </LoadState>
      {canRun && (
        <>
          <Divider />
          <Text size="sm" weight="medium">Check a feed item against its product page</Text>
          <Grid columns={{ minWidth: 160, max: 6 }} gap={2} align="end">
            <TextInput label="SKU" value={item.sku} onChange={set('sku')} />
            <TextInput label="Landing URL" value={item.landingUrl} onChange={set('landingUrl')} />
            <TextInput label="Feed price" value={item.feedPrice} onChange={set('feedPrice')} placeholder="1299.00" />
            <TextInput label="Currency" value={item.feedCurrency} onChange={set('feedCurrency')} />
            <Selector label="Feed availability" value={item.feedAvailability} onChange={(v) => typeof v === 'string' && set('feedAvailability')(v)} options={['in_stock', 'out_of_stock', 'preorder', 'backorder'].map((a) => ({ value: a, label: a.replaceAll('_', ' ') }))} />
            <TextArea label="Product page HTML" value={item.pageHtml} onChange={set('pageHtml')} rows={2} />
          </Grid>
          <Stack direction="horizontal" gap={2}>
            <Button label="Check feed vs page" variant="secondary" isLoading={busy} isDisabled={!item.sku.trim() || !item.landingUrl.trim() || !item.pageHtml.trim() || !Number.isFinite(Number(item.feedPrice))} onClick={() => void reconcile()} />
          </Stack>
          {recon && (
            <Table
              idKey="sku"
              density="compact"
              data={recon.comparisons}
              columns={[
                { key: 's', header: 'SKU', renderCell: (c) => <Text size="sm" weight="medium">{c.sku}</Text> },
                { key: 'st', header: 'Status', renderCell: (c) => <Token size="sm" color={c.status === 'aligned' ? 'green' : 'red'} label={c.status} /> },
                { key: 'i', header: 'Differences', renderCell: (c) => <Text size="xsm">{c.issues.map((i) => i.replaceAll('_', ' ').toLowerCase()).join('; ') || '—'}</Text> },
              ]}
            />
          )}
        </>
      )}
    </PanelCard>
  );
}
