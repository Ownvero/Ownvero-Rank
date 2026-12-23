import { useEffect, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Divider } from '@astryxdesign/core/Divider';
import { Grid } from '@astryxdesign/core/Grid';
import { Link } from '@astryxdesign/core/Link';
import { Selector } from '@astryxdesign/core/Selector';
import { Stack } from '@astryxdesign/core/Stack';
import { Table, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Token } from '@astryxdesign/core/Token';
import { apiFetch, downloadProtected, type OverviewResponse } from '../api.js';
import { LoadState, NoticeBanner, PanelCard, fmtCents, fmtPct, pid, post, useAction, useCan, useV21Load } from './V21Shared.js';
import { parseCoverageLines, parseDailyCsv } from './v21-parsers.js';
export { parseCoverageLines, parseDailyCsv };

type Doc = { id: string; title: string; version: number; status: string; bodyMarkdown: string; targetUrl: string };
type Comment = { id: string; documentVersion: number; authorId: string; body: string; resolvedAt: string | null; createdAt: string };
type Coverage = { coverageScorePct: number; coveredCount: number; totalTopics: number; coveredTopics: string[]; missingTopics: string[]; audienceQuestions: string[] };

/** Content → "Editorial review". */
export function V21EditorialPanel({ projectId, approvals }: { projectId: string; approvals: OverviewResponse['approvals'] }) {
  const docs = useV21Load<{ documents: Doc[] }>(`${pid(projectId)}/content`);
  const [docId, setDocId] = useState('');
  const list = docs.data?.documents ?? [];
  useEffect(() => {
    if (list.length && !list.some((d) => d.id === docId)) setDocId(list[0]!.id);
  }, [list, docId]);
  const doc = list.find((d) => d.id === docId);
  return (
    <PanelCard
      title="Editorial review"
      description="Comments are pinned to a document version. Scheduled dispatch only uses an approval bound to the exact current version."
      actions={list.length ? <Selector label="Document" value={docId} onChange={(v) => typeof v === 'string' && setDocId(v)} options={list.map((d) => ({ value: d.id, label: `${d.title} (v${d.version}, ${d.status})` }))} /> : undefined}
    >
      <LoadState state={docs} isEmpty={!list.length} emptyTitle="No content documents" emptyDescription="Create a draft in Content to start editorial review.">
        {doc && (
          <Stack gap={3}>
            <Comments projectId={projectId} doc={doc} />
            <Divider />
            <CompetitorCoverage projectId={projectId} doc={doc} />
            <Divider />
            <ScheduledDispatch projectId={projectId} doc={doc} approvals={approvals.filter((a) => a.entityId === doc.id)} />
          </Stack>
        )}
      </LoadState>
    </PanelCard>
  );
}

function Comments({ projectId, doc }: { projectId: string; doc: Doc }) {
  const canWrite = useCan('content:write');
  const state = useV21Load<{ comments: Comment[] }>(`${pid(projectId)}/content/${encodeURIComponent(doc.id)}/comments`);
  const [body, setBody] = useState('');
  const { busy, notice, setNotice, run } = useAction();
  const add = () =>
    run(async () => {
      await apiFetch(`${pid(projectId)}/content/${encodeURIComponent(doc.id)}/comments`, post({ body: body.trim(), documentVersion: doc.version }));
      setBody('');
      await state.reload();
    }, 'Comment added.');
  const resolve = (c: Comment, resolved: boolean) =>
    run(async () => {
      await apiFetch(`${pid(projectId)}/content/${encodeURIComponent(doc.id)}/comments/${encodeURIComponent(c.id)}`, { method: 'PATCH', body: JSON.stringify({ resolved }) });
      await state.reload();
    }, resolved ? 'Comment resolved.' : 'Comment reopened.');
  const open = (state.data?.comments ?? []).filter((c) => !c.resolvedAt).length;
  return (
    <Stack gap={2}>
      <Text size="sm" weight="semibold">Comments ({open} open)</Text>
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      <LoadState state={state} isEmpty={!state.data?.comments.length && !canWrite} emptyTitle="No comments on this document">
        <Table
          idKey="id"
          density="compact"
          data={state.data?.comments ?? []}
          emptyState={false}
          columns={[
            { key: 'b', header: 'Comment', renderCell: (c) => <Text size="sm">{c.body}</Text> },
            { key: 'v', header: 'Version', renderCell: (c) => <Token size="sm" color={c.documentVersion === doc.version ? 'blue' : 'default'} label={`v${c.documentVersion}`} /> },
            { key: 's', header: 'State', renderCell: (c) => <Token size="sm" color={c.resolvedAt ? 'green' : 'yellow'} label={c.resolvedAt ? 'Resolved' : 'Open'} /> },
            ...(canWrite
              ? [{ key: 'a', header: 'Action', align: 'end' as const, renderCell: (c: Comment) => <Button size="sm" variant="ghost" label={c.resolvedAt ? 'Reopen' : 'Resolve'} isDisabled={busy} onClick={() => void resolve(c, !c.resolvedAt)} /> }]
              : []),
          ]}
        />
        {canWrite && (
          <Stack direction="horizontal" gap={2} align="end" wrap="wrap">
            <TextArea label={`Comment on v${doc.version}`} value={body} onChange={setBody} rows={2} />
            <Button label="Add comment" variant="secondary" isLoading={busy} isDisabled={!body.trim()} onClick={() => void add()} />
          </Stack>
        )}
      </LoadState>
    </Stack>
  );
}


function CompetitorCoverage({ projectId, doc }: { projectId: string; doc: Doc }) {
  const [text, setText] = useState('');
  const [result, setResult] = useState<Coverage | null>(null);
  const { busy, notice, setNotice, run } = useAction();
  const competitors = parseCoverageLines(text);
  const check = () =>
    run(async () => {
      const r = await apiFetch<Coverage>(`${pid(projectId)}/content/competitor-coverage`, post({ draftMarkdown: doc.bodyMarkdown, competitors }));
      setResult(r);
      return r;
    }, (r) => `Draft covers ${r.coveredCount} of ${r.totalTopics} competitor topics.`);
  return (
    <Stack gap={2}>
      <Text size="sm" weight="semibold">Competitor topic coverage</Text>
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      <Stack direction="horizontal" gap={2} align="end" wrap="wrap">
        <TextArea label="Competitor pages you reviewed" description="One per line: url | topic, topic | question; question" value={text} onChange={setText} rows={3} />
        <Button label="Check this draft" variant="secondary" isLoading={busy} isDisabled={!competitors.length} onClick={() => void check()} />
      </Stack>
      {result && (
        <Stack gap={1}>
          <Stack direction="horizontal" gap={1} wrap="wrap">
            <Token size="sm" color={result.coverageScorePct >= 80 ? 'green' : 'yellow'} label={`Coverage ${fmtPct(result.coverageScorePct)}`} />
            {result.missingTopics.map((t) => <Token key={t} size="sm" color="red" label={`Missing: ${t}`} />)}
          </Stack>
          {result.audienceQuestions.length > 0 && <Text size="xsm" color="secondary">Audience questions: {result.audienceQuestions.join(' · ')}</Text>}
        </Stack>
      )}
    </Stack>
  );
}

function ScheduledDispatch({ projectId, doc, approvals }: { projectId: string; doc: Doc; approvals: OverviewResponse['approvals'] }) {
  const canApprove = useCan('content:approve');
  const eligible = approvals.filter((a) => a.status === 'approved');
  const [approvalId, setApprovalId] = useState(eligible[0]?.id ?? '');
  const { busy, notice, setNotice, run } = useAction();
  if (!canApprove) return null;
  const toggle = (enable: boolean) =>
    run(
      () => apiFetch<{ autoDispatchApproved: boolean; boundVersion?: number }>(`${pid(projectId)}/content/${encodeURIComponent(doc.id)}/schedule-approved-dispatch`, post({ approvalId, enable })),
      (r) => (r.autoDispatchApproved ? `Scheduled dispatch bound to v${r.boundVersion}. Any edit cancels it.` : 'Scheduled dispatch turned off.'),
    );
  return (
    <Stack gap={2}>
      <Text size="sm" weight="semibold">Scheduled publication</Text>
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      {eligible.length === 0 ? (
        <Text size="sm" color="secondary">No approved, connector-bound approval for this document yet. Request approval in Content first.</Text>
      ) : (
        <Stack direction="horizontal" gap={2} align="end" wrap="wrap">
          <Selector label="Approval" value={approvalId} onChange={(v) => typeof v === 'string' && setApprovalId(v)} options={eligible.map((a) => ({ value: a.id, label: `${a.title} (v${a.contentVersion ?? '?'})` }))} />
          <Button label="Dispatch on schedule" variant="secondary" isDisabled={busy || !approvalId} onClick={() => void toggle(true)} />
          <Button label="Turn off" variant="ghost" isDisabled={busy || !approvalId} onClick={() => void toggle(false)} />
        </Stack>
      )}
    </Stack>
  );
}

type Template = { id: string; name: string; description: string | null; projectId: string | null; sections: string[]; kpiMetrics: string[]; scheduleCron: string | null; deliveryWebhookUrl: string | null };
const SECTIONS = [
  { value: 'executive_kpis', label: 'Executive KPIs' },
  { value: 'top_opportunities', label: 'Top opportunities' },
  { value: 'technical_issues', label: 'Technical issues' },
  { value: 'cannibalisation', label: 'Cannibalisation' },
  { value: 'ai_visibility', label: 'AI visibility' },
  { value: 'authority_prospects', label: 'Authority prospects' },
  { value: 'local_nap', label: 'Local listings' },
  { value: 'custom_note', label: 'Custom note' },
];

/** Reports → "Templates". */
export function V21ReportTemplatesPanel({ projectId, defaultSource }: { projectId: string; defaultSource: 'live_observed' | 'imported' | 'demo_seed' }) {
  const canWrite = useCan('content:write');
  const state = useV21Load<{ templates: Template[] }>('/api/report-templates');
  const [name, setName] = useState('');
  const [sections, setSections] = useState<string[]>(['executive_kpis', 'top_opportunities', 'ai_visibility']);
  const [note, setNote] = useState('');
  const [scope, setScope] = useState<'project' | 'workspace'>('project');
  const [format, setFormat] = useState<'pdf' | 'html'>('pdf');
  const { busy, notice, setNotice, run } = useAction();
  const create = () =>
    run(async () => {
      await apiFetch('/api/report-templates', post({ name: name.trim(), sections, customNote: note.trim() || undefined, projectId: scope === 'project' ? projectId : null }));
      setName('');
      setNote('');
      await state.reload();
    }, 'Report template saved.');
  const remove = (t: Template) =>
    run(async () => {
      await apiFetch(`/api/report-templates/${encodeURIComponent(t.id)}`, { method: 'DELETE' });
      await state.reload();
    }, `Template “${t.name}” deleted.`);
  const generate = (t: Template) =>
    run(async () => {
      const r = await apiFetch<{ report: { id: string; title: string }; downloadUrl: string }>(`${pid(projectId)}/reports/generate-from-template`, post({ templateId: t.id, format, source: defaultSource }));
      await downloadProtected(r.downloadUrl, `${r.report.title}.${format}`);
      return r;
    }, (r) => `Report “${r.report.title}” generated and downloaded.`);
  const usable = (state.data?.templates ?? []).filter((t) => !t.projectId || t.projectId === projectId);
  const toggleSection = (s: string) => setSections((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]));
  return (
    <PanelCard title="Report templates" description="Reusable client report layouts. Reports are generated from stored evidence for the selected evidence type only.">
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      <LoadState state={state} isEmpty={!usable.length && !canWrite} emptyTitle="No report templates">
        <Stack direction="horizontal" gap={2} align="end" wrap="wrap">
          <Selector label="Format" value={format} onChange={(v) => (v === 'pdf' || v === 'html') && setFormat(v)} options={[{ value: 'pdf', label: 'PDF' }, { value: 'html', label: 'HTML' }]} />
        </Stack>
        <Table
          idKey="id"
          density="compact"
          data={usable}
          emptyState={false}
          columns={[
            { key: 'n', header: 'Template', renderCell: (t) => <Text size="sm" weight="medium">{t.name}</Text> },
            { key: 's', header: 'Sections', renderCell: (t) => <Text size="xsm" color="secondary">{t.sections.map((s) => SECTIONS.find((x) => x.value === s)?.label ?? s).join(', ')}</Text> },
            { key: 'sc', header: 'Scope', renderCell: (t) => <Token size="sm" label={t.projectId ? 'This project' : 'Workspace'} /> },
            {
              key: 'a',
              header: 'Actions',
              align: 'end',
              renderCell: (t) => (
                <Stack direction="horizontal" gap={1} justify="end">
                  <Button size="sm" variant="secondary" label="Generate" isDisabled={busy} onClick={() => void generate(t)} />
                  {canWrite && <Button size="sm" variant="ghost" label="Delete" isDisabled={busy} onClick={() => void remove(t)} />}
                </Stack>
              ),
            },
          ]}
        />
        {canWrite && (
          <>
            <Divider />
            <Grid columns={{ minWidth: 200, max: 3 }} gap={2} align="end">
              <TextInput label="Template name" value={name} onChange={setName} placeholder="Monthly client summary" />
              <Selector label="Available to" value={scope} onChange={(v) => (v === 'project' || v === 'workspace') && setScope(v)} options={[{ value: 'project', label: 'This project only' }, { value: 'workspace', label: 'All projects' }]} />
              <TextInput label="Custom note (optional)" value={note} onChange={setNote} />
            </Grid>
            <Stack direction="horizontal" gap={1} wrap="wrap">
              {SECTIONS.map((s) => (
                <Button key={s.value} size="sm" variant={sections.includes(s.value) ? 'primary' : 'ghost'} label={s.label} onClick={() => toggleSection(s.value)} />
              ))}
            </Stack>
            <Button label="Save template" variant="secondary" isLoading={busy} isDisabled={!name.trim() || !sections.length} onClick={() => void create()} />
          </>
        )}
      </LoadState>
    </PanelCard>
  );
}

type Billing = { profile: { monthlyRetainerCents: number; hourlyCostCents: number; currency: string; targetMarginPct: number; notes: string | null } | null; workLogs: Array<{ id: string; minutes: number; category: string; note: string | null; directCostCents: number; loggedDay: string }> };
type ProfitRow = { projectId: string; projectName: string; currency: string; monthlyRetainerCents: number | null; loggedMinutes: number; laborCostCents: number; directCostCents: number; providerSpendCents: number; totalCostCents: number; grossProfitCents: number | null; grossMarginPct: number | null; targetMarginPct: number | null; onTarget: boolean | null };

/** Reports → "Agency profitability". */
export function V21AgencyPanel({ projectId }: { projectId: string }) {
  const canManage = useCan('projects:manage');
  const canLog = useCan('research:run');
  const billing = useV21Load<Billing>(`${pid(projectId)}/agency/billing`);
  const profit = useV21Load<{ projects: ProfitRow[] }>('/api/agency/profitability');
  const p = billing.data?.profile;
  const [form, setForm] = useState({ retainer: '', hourly: '', currency: 'GBP', margin: '40' });
  const [log, setLog] = useState({ minutes: '', category: 'delivery', note: '', direct: '' });
  const { busy, notice, setNotice, run } = useAction();
  useEffect(() => {
    if (p) setForm({ retainer: (p.monthlyRetainerCents / 100).toFixed(2), hourly: (p.hourlyCostCents / 100).toFixed(2), currency: p.currency, margin: String(p.targetMarginPct) });
  }, [p]);
  const saveProfile = () =>
    run(async () => {
      await apiFetch(`${pid(projectId)}/agency/billing`, {
        method: 'PUT',
        body: JSON.stringify({ monthlyRetainerCents: Math.round(Number(form.retainer) * 100), hourlyCostCents: Math.round(Number(form.hourly) * 100), currency: form.currency.trim().toUpperCase(), targetMarginPct: Number(form.margin) }),
      });
      await Promise.all([billing.reload(), profit.reload()]);
    }, 'Billing profile saved.');
  const addLog = () =>
    run(async () => {
      await apiFetch(`${pid(projectId)}/agency/work-logs`, post({ minutes: Number(log.minutes), category: log.category, note: log.note.trim() || undefined, directCostCents: log.direct ? Math.round(Number(log.direct) * 100) : 0 }));
      setLog({ minutes: '', category: 'delivery', note: '', direct: '' });
      await Promise.all([billing.reload(), profit.reload()]);
    }, 'Time logged.');
  const columns: TableColumn<ProfitRow>[] = [
    { key: 'n', header: 'Project', renderCell: (r) => <Text size="sm" weight={r.projectId === projectId ? 'semibold' : 'medium'}>{r.projectName}</Text> },
    { key: 'r', header: 'Retainer', align: 'end', renderCell: (r) => <Text size="sm">{fmtCents(r.monthlyRetainerCents, r.currency)}</Text> },
    { key: 'h', header: 'Hours', align: 'end', renderCell: (r) => <Text size="sm">{(r.loggedMinutes / 60).toFixed(1)}</Text> },
    { key: 'c', header: 'Total cost', align: 'end', renderCell: (r) => <Text size="sm">{fmtCents(r.totalCostCents, r.currency)}</Text> },
    { key: 'g', header: 'Gross profit', align: 'end', renderCell: (r) => <Text size="sm">{fmtCents(r.grossProfitCents, r.currency)}</Text> },
    { key: 'm', header: 'Margin', align: 'end', renderCell: (r) => (r.grossMarginPct === null ? <Text size="sm" color="secondary">—</Text> : <Token size="sm" color={r.onTarget === false ? 'yellow' : 'green'} label={fmtPct(r.grossMarginPct)} />) },
  ];
  return (
    <PanelCard title="Agency profitability" description="Current month margin from the retainer you record, logged time at your hourly cost, direct costs and Ownvero Rank provider spend.">
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      <LoadState state={profit} isEmpty={!profit.data?.projects.length} emptyTitle="No billing profiles yet" emptyDescription="Record a retainer and hourly cost for a project to see its margin.">
        <Table idKey="projectId" density="compact" data={profit.data?.projects ?? []} columns={columns} />
      </LoadState>
      <LoadState state={billing} emptyTitle="">
        {canManage && (
          <Grid columns={{ minWidth: 160, max: 5 }} gap={2} align="end">
            <TextInput label="Monthly retainer" value={form.retainer} onChange={(v) => setForm((f) => ({ ...f, retainer: v }))} placeholder="2500.00" />
            <TextInput label="Hourly cost" value={form.hourly} onChange={(v) => setForm((f) => ({ ...f, hourly: v }))} placeholder="45.00" />
            <TextInput label="Currency" value={form.currency} onChange={(v) => setForm((f) => ({ ...f, currency: v }))} />
            <TextInput label="Target margin %" value={form.margin} onChange={(v) => setForm((f) => ({ ...f, margin: v }))} />
            <Button label="Save billing profile" variant="secondary" isLoading={busy} isDisabled={!Number.isFinite(Number(form.retainer)) || !Number.isFinite(Number(form.hourly)) || !form.retainer || !form.hourly} onClick={() => void saveProfile()} />
          </Grid>
        )}
        {canLog && (
          <Grid columns={{ minWidth: 160, max: 5 }} gap={2} align="end">
            <TextInput label="Minutes" value={log.minutes} onChange={(v) => setLog((l) => ({ ...l, minutes: v }))} placeholder="90" />
            <Selector label="Category" value={log.category} onChange={(v) => typeof v === 'string' && setLog((l) => ({ ...l, category: v }))} options={['delivery', 'reporting', 'meetings', 'outreach', 'technical', 'content'].map((c) => ({ value: c, label: c }))} />
            <TextInput label="Note" value={log.note} onChange={(v) => setLog((l) => ({ ...l, note: v }))} />
            <TextInput label="Direct cost (optional)" value={log.direct} onChange={(v) => setLog((l) => ({ ...l, direct: v }))} placeholder="0.00" />
            <Button label="Log time" variant="secondary" isLoading={busy} isDisabled={!Number.isInteger(Number(log.minutes)) || Number(log.minutes) <= 0} onClick={() => void addLog()} />
          </Grid>
        )}
        {(billing.data?.workLogs.length ?? 0) > 0 && (
          <Text size="xsm" color="secondary">Recent: {billing.data!.workLogs.slice(0, 5).map((w) => `${w.loggedDay} ${w.minutes}m ${w.category}`).join(' · ')}</Text>
        )}
      </LoadState>
    </PanelCard>
  );
}

type Opp = OverviewResponse['opportunities'][number];

/** Opportunities → closure verification for actions marked done. */
export function V21ActionClosurePanel({ projectId, opportunities, onVerified }: { projectId: string; opportunities: Opp[]; onVerified: () => void }) {
  const canWrite = useCan('content:write');
  const candidates = opportunities.filter((o) => ['in_progress', 'awaiting_approval', 'executed'].includes(o.status));
  const { busy, notice, setNotice, run } = useAction();
  if (!candidates.length && !notice) return null;
  const verify = (o: Opp) =>
    run(async () => {
      const r = await apiFetch<{ checks: Array<{ rule: string; passed: boolean; detail: string }> }>(`${pid(projectId)}/opportunities/${encodeURIComponent(o.id)}/verify-closure`, post());
      onVerified();
      return r;
    }, (r) => `Closure verified: ${r.checks.map((c) => c.detail).join('; ')}`);
  return (
    <PanelCard title="Verify completed actions" description="An action closes only when fresh evidence shows the change worked, such as a new clean audit or a published document.">
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      <Table
        idKey="id"
        density="compact"
        data={candidates}
        emptyState={false}
        columns={[
          { key: 't', header: 'Action', renderCell: (o) => <Text size="sm" weight="medium">{o.title}</Text> },
          { key: 's', header: 'Status', renderCell: (o) => <Token size="sm" label={o.status.replaceAll('_', ' ')} /> },
          ...(canWrite ? [{ key: 'a', header: 'Verify', align: 'end' as const, renderCell: (o: Opp) => <Button size="sm" variant="secondary" label="Verify with evidence" isDisabled={busy} onClick={() => void verify(o)} /> }] : []),
        ]}
      />
    </PanelCard>
  );
}

type Receipt = { id: string; provider: string; direction: string; deliveryKey: string; endpoint: string; status: string; httpStatus: number | null; createdAt: string };
const OAUTH_PROVIDERS = [
  { value: 'google_gsc', label: 'Google Search Console' },
  { value: 'google_ga4', label: 'Google Analytics 4' },
  { value: 'google_gbp', label: 'Google Business Profile' },
  { value: 'google_merchant', label: 'Google Merchant Center' },
  { value: 'bing_webmaster', label: 'Bing Webmaster Tools' },
];

/** Settings → "Connected products & OAuth". */
export function V21IntegrationsPanel({ projectId }: { projectId: string }) {
  const canManage = useCan('integrations:manage');
  const canApprove = useCan('content:approve');
  return (
    <Stack gap={4}>
      {canManage && <OAuthConnections projectId={projectId} />}
      <OwnveroCrmPanel projectId={projectId} canManage={canManage} canApprove={canApprove} />
      <WorkforcePanel projectId={projectId} canManage={canManage} canApprove={canApprove} />
      <FirstPartyDaily projectId={projectId} />
      <Receipts projectId={projectId} />
    </Stack>
  );
}

function OAuthConnections({ projectId }: { projectId: string }) {
  const [provider, setProvider] = useState('google_gsc');
  const [redirectUri, setRedirectUri] = useState(`${window.location.origin}/oauth/callback`);
  const [pending, setPending] = useState<{ state: string; authorizationUrl: string; expiresAt: string } | null>(null);
  const [code, setCode] = useState('');
  const { busy, notice, setNotice, run } = useAction();
  const base = `${pid(projectId)}/integrations/${provider}`;
  const initiate = () =>
    run(async () => {
      const r = await apiFetch<{ state: string; authorizationUrl: string; expiresAt: string }>(`${base}/oauth/initiate`, post({ redirectUri: redirectUri.trim() }));
      setPending(r);
    }, 'Open the consent link, approve access, then paste the returned code here.');
  const complete = () =>
    run(async () => {
      const r = await apiFetch<{ hasRefreshToken: boolean; expiresAt: string }>(`${base}/oauth/callback`, post({ state: pending?.state, code: code.trim() }));
      setPending(null);
      setCode('');
      return r;
    }, (r) => `Connected. Access renews automatically${r.hasRefreshToken ? '' : ' only while you reconnect (no refresh token was issued)'}.`);
  const refresh = () => run(() => apiFetch<{ refreshed: boolean; reason?: string; expiresAt: string }>(`${base}/refresh-oauth`, post({ force: true })), (r) => (r.refreshed ? `Token renewed until ${r.expiresAt.slice(0, 16)}.` : r.reason ?? 'Still valid.'));
  const revoke = () => run(() => apiFetch<{ removedSecretCount: number; remoteRevoked: boolean }>(`${base}/oauth/revoke`, post()), (r) => `Disconnected: ${r.removedSecretCount} stored tokens removed${r.remoteRevoked ? ' and revoked at the provider' : ''}.`);
  return (
    <PanelCard title="Search & analytics connections (OAuth)" description="Uses your own OAuth client (stored as client_id and client_secret for the provider). PKCE and one-time state protect every connection.">
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      <Grid columns={{ minWidth: 200, max: 3 }} gap={2} align="end">
        <Selector label="Provider" value={provider} onChange={(v) => typeof v === 'string' && (setProvider(v), setPending(null))} options={OAUTH_PROVIDERS} />
        <TextInput label="Redirect URI registered with your OAuth client" value={redirectUri} onChange={setRedirectUri} />
        <Stack direction="horizontal" gap={1} wrap="wrap">
          <Button label="Connect" variant="primary" isLoading={busy} onClick={() => void initiate()} />
          <Button label="Renew token" variant="ghost" isDisabled={busy} onClick={() => void refresh()} />
          <Button label="Disconnect" variant="destructive" isDisabled={busy} onClick={() => void revoke()} />
        </Stack>
      </Grid>
      {pending && (
        <Stack gap={2}>
          <Link href={pending.authorizationUrl} isExternalLink hasUnderline>Open provider consent screen</Link>
          <Text size="xsm" color="secondary">Link expires {pending.expiresAt.slice(11, 16)} UTC and works once.</Text>
          <Stack direction="horizontal" gap={2} align="end" wrap="wrap">
            <TextInput label="Authorisation code" value={code} onChange={setCode} />
            <Button label="Finish connection" variant="secondary" isDisabled={busy || !code.trim()} onClick={() => void complete()} />
          </Stack>
        </Stack>
      )}
    </PanelCard>
  );
}

function OwnveroCrmPanel({ projectId, canManage, canApprove }: { projectId: string; canManage: boolean; canApprove: boolean }) {
  const [model, setModel] = useState('u_shaped');
  const attribution = useV21Load<{ model: string; rows: Array<{ channel: string; currency: string; creditedCents: number; dealCount: number; touchpointCount: number }>; unattributedCentsByCurrency: Record<string, number> }>(
    `${pid(projectId)}/integrations/ownvero-crm/attribution?model=${model}`,
  );
  const [secret, setSecret] = useState<{ signingSecret: string; endpoint: string } | null>(null);
  const [hookUrl, setHookUrl] = useState('');
  const [email, setEmail] = useState('');
  const { busy, notice, setNotice, run } = useAction();
  const rotate = () => run(async () => setSecret(await apiFetch<{ signingSecret: string; endpoint: string }>(`${pid(projectId)}/integrations/ownvero-crm/webhook-secret`, post())), 'New Ownvero CRM signing secret created. Copy it now; it is not shown again.');
  const push = () => run(() => apiFetch(`${pid(projectId)}/integrations/ownvero-crm/sync-outbound`, post({ hookUrl: hookUrl.trim(), contact: { email: email.trim() } })), 'Contact sent to Ownvero CRM with a signed delivery receipt.');
  return (
    <PanelCard
      title="Ownvero CRM (optional)"
      description="Revenue events from Ownvero CRM feed multi-touch attribution. Ownvero Rank works fully without it."
      actions={<Selector label="Attribution model" value={model} onChange={(v) => typeof v === 'string' && setModel(v)} options={[{ value: 'u_shaped', label: 'U-shaped' }, { value: 'linear', label: 'Linear' }, { value: 'first_touch', label: 'First touch' }, { value: 'last_touch', label: 'Last touch' }]} />}
    >
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      <LoadState state={attribution} isEmpty={!attribution.data?.rows.length} emptyTitle="No attributed revenue" emptyDescription="Appears when Ownvero CRM sends conversion events with touchpoints.">
        <Table
          idKey={(r) => `${r.channel}|${r.currency}`}
          density="compact"
          data={attribution.data?.rows ?? []}
          columns={[
            { key: 'c', header: 'Channel', renderCell: (r) => <Text size="sm" weight="medium">{r.channel.replaceAll('_', ' ')}</Text> },
            { key: 'v', header: 'Credited revenue', align: 'end', renderCell: (r) => <Text size="sm">{fmtCents(r.creditedCents, r.currency)}</Text> },
            { key: 'd', header: 'Deals', align: 'end', renderCell: (r) => <Text size="sm">{r.dealCount}</Text> },
            { key: 't', header: 'Touchpoints', align: 'end', renderCell: (r) => <Text size="sm">{r.touchpointCount}</Text> },
          ]}
        />
      </LoadState>
      {canManage && (
        <Stack direction="horizontal" gap={2} align="center" wrap="wrap">
          <Button label="Create signing secret" variant="ghost" isDisabled={busy} onClick={() => void rotate()} />
          {secret && <Text size="xsm" wordBreak="break-all">Secret: {secret.signingSecret} · Inbound endpoint: {secret.endpoint}</Text>}
        </Stack>
      )}
      {canApprove && (
        <Grid columns={{ minWidth: 200, max: 3 }} gap={2} align="end">
          <TextInput label="Ownvero CRM inbound hook URL" value={hookUrl} onChange={setHookUrl} placeholder="https://crm.example/api/public/hooks/…" />
          <TextInput label="Contact email" value={email} onChange={setEmail} />
          <Button label="Send contact to Ownvero CRM" variant="secondary" isLoading={busy} isDisabled={!hookUrl.trim() || !email.trim()} onClick={() => void push()} />
        </Grid>
      )}
    </PanelCard>
  );
}

function WorkforcePanel({ projectId, canManage, canApprove }: { projectId: string; canManage: boolean; canApprove: boolean }) {
  const receipts = useV21Load<{ receipts: Array<Receipt & { payload: { input?: { ownveroRankTaskId?: string; objective?: string } }; response: { result?: { id?: string } } | null }> }>(`${pid(projectId)}/integrations/sibling-receipts`);
  const [secret, setSecret] = useState('');
  const [serviceKey, setServiceKey] = useState('');
  const [form, setForm] = useState({ endpointUrl: '', agentId: '', channel: 'ownvero-rank', objective: '', budget: '0' });
  const [statuses, setStatuses] = useState<Record<string, string>>({});
  const { busy, notice, setNotice, run } = useAction();
  const delegated = (receipts.data?.receipts ?? []).filter((r) => r.provider === 'workforce_os' && r.direction === 'outbound' && r.status === 'delegated');
  const rotate = (provider: 'workforce-os' | 'ownvero-leads') =>
    run(async () => {
      const r = await apiFetch<{ secret: string; webhookEndpoint: string }>(`${pid(projectId)}/integrations/${provider}/signing-secret`, post());
      setSecret(`${provider}: ${r.secret} (callback ${r.webhookEndpoint})`);
    }, 'Signing secret created. Copy it now; it is not shown again.');
  const storeKey = () =>
    run(async () => {
      await apiFetch('/api/secrets', post({ provider: 'workforce_os', keyName: 'api_key', value: serviceKey.trim(), projectId }));
      setServiceKey('');
    }, 'Ownvero Automate service key stored encrypted.');
  const delegate = () =>
    run(async () => {
      const r = await apiFetch<{ taskId: string; externalTaskId: string | null }>(
        `${pid(projectId)}/integrations/workforce-os/delegate`,
        post({ endpointUrl: form.endpointUrl.trim(), agentId: form.agentId.trim(), channel: form.channel.trim(), objective: form.objective.trim(), budgetCeilingCents: Math.round(Number(form.budget || '0') * 100), idempotencyKey: `${form.agentId.trim()}:${form.objective.trim()}`.slice(0, 120) }),
      );
      await receipts.reload();
      return r;
    }, (r) => `Delegated. Ownvero Automate task ${r.externalTaskId ?? 'pending'}.`);
  const sync = (taskId: string) =>
    run(async () => {
      const r = await apiFetch<{ status: string; remoteState: string }>(`${pid(projectId)}/integrations/workforce-os/tasks/${encodeURIComponent(taskId)}/sync`, post());
      setStatuses((s) => ({ ...s, [taskId]: r.status }));
      return r;
    }, (r) => `Ownvero Automate reports ${r.remoteState ?? r.status}.`);
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  return (
    <PanelCard title="Ownvero Automate delegation (optional)" description="Sends an approved objective to an assignment in your Ownvero Automate installation using its signed service webhook. Nothing is sent when it is not configured.">
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      {canManage && (
        <Grid columns={{ minWidth: 200, max: 3 }} gap={2} align="end">
          <Button label="Create Ownvero Automate signing secret" variant="ghost" isDisabled={busy} onClick={() => void rotate('workforce-os')} />
          <Button label="Create Ownvero Leads relay secret" variant="ghost" isDisabled={busy} onClick={() => void rotate('ownvero-leads')} />
          <Stack direction="horizontal" gap={2} align="end">
            <TextInput label="Ownvero Automate service key" value={serviceKey} onChange={setServiceKey} />
            <Button label="Store key" variant="secondary" isDisabled={busy || serviceKey.trim().length < 32} onClick={() => void storeKey()} />
          </Stack>
        </Grid>
      )}
      {secret && <Text size="xsm" wordBreak="break-all">{secret}. Set the Ownvero Automate value as WEBHOOK_SECRET on that installation.</Text>}
      {canApprove && (
        <Grid columns={{ minWidth: 180, max: 3 }} gap={2} align="end">
          <TextInput label="Webhook URL" value={form.endpointUrl} onChange={set('endpointUrl')} placeholder="https://workforce.example/api/webhook" />
          <TextInput label="Assignment ID" value={form.agentId} onChange={set('agentId')} placeholder="UUID from Ownvero Automate" />
          <TextInput label="Channel" value={form.channel} onChange={set('channel')} />
          <TextArea label="Objective" value={form.objective} onChange={set('objective')} rows={2} />
          <TextInput label="Budget ceiling" value={form.budget} onChange={set('budget')} />
          <Button label="Delegate" variant="secondary" isLoading={busy} isDisabled={!form.endpointUrl.trim() || !form.agentId.trim() || !form.objective.trim()} onClick={() => void delegate()} />
        </Grid>
      )}
      <LoadState state={receipts} isEmpty={!delegated.length} emptyTitle="No delegated tasks">
        <Table
          idKey="id"
          density="compact"
          data={delegated}
          columns={[
            { key: 'o', header: 'Objective', renderCell: (r) => <Text size="sm">{r.payload.input?.objective ?? '—'}</Text> },
            { key: 'e', header: 'Ownvero Automate task', renderCell: (r) => <Text size="xsm" color="secondary">{r.response?.result?.id ?? '—'}</Text> },
            { key: 's', header: 'Status', renderCell: (r) => <Token size="sm" label={statuses[r.payload.input?.ownveroRankTaskId ?? ''] ?? 'delegated'} /> },
            { key: 'a', header: 'Action', align: 'end', renderCell: (r) => (r.payload.input?.ownveroRankTaskId ? <Button size="sm" variant="ghost" label="Check status" isDisabled={busy} onClick={() => void sync(r.payload.input!.ownveroRankTaskId!)} /> : null) },
          ]}
        />
      </LoadState>
    </PanelCard>
  );
}


function FirstPartyDaily({ projectId }: { projectId: string }) {
  const canRun = useCan('research:run');
  const [provider, setProvider] = useState<'ga4' | 'gbp' | 'gsc' | 'bing'>('ga4');
  const state = useV21Load<{ rows: Array<{ id: string; day: string; dimensionLabel: string; metrics: Record<string, number | null>; dataOrigin: string }>; total: number }>(`${pid(projectId)}/integrations/first-party/daily?provider=${provider}`);
  const [csv, setCsv] = useState('');
  const { busy, notice, setNotice, run } = useAction();
  const { rows, rejected } = parseDailyCsv(csv);
  const importRows = () =>
    run(async () => {
      const r = await apiFetch<{ upserted: number }>(`${pid(projectId)}/integrations/first-party/daily`, post({ provider, dataOrigin: 'imported', rows }));
      setCsv('');
      await state.reload();
      return r;
    }, (r) => `${r.upserted} daily rows stored as imported.`);
  return (
    <PanelCard
      title="Daily first-party series"
      description="Durable daily GA4, Business Profile, Search Console and Bing series. Imported rows stay labelled as imported."
      actions={<Selector label="Source" value={provider} onChange={(v) => (v === 'ga4' || v === 'gbp' || v === 'gsc' || v === 'bing') && setProvider(v)} options={[{ value: 'ga4', label: 'GA4' }, { value: 'gbp', label: 'Business Profile' }, { value: 'gsc', label: 'Search Console' }, { value: 'bing', label: 'Bing' }]} />}
    >
      <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      <LoadState state={state} isEmpty={!state.data?.rows.length} emptyTitle="No daily rows for this source">
        <Table
          idKey="id"
          density="compact"
          data={(state.data?.rows ?? []).slice(0, 30)}
          columns={[
            { key: 'd', header: 'Day', renderCell: (r) => <Text size="sm">{r.day}</Text> },
            { key: 'l', header: 'Dimension', renderCell: (r) => <Text size="sm">{r.dimensionLabel}</Text> },
            { key: 'm', header: 'Metrics', renderCell: (r) => <Text size="xsm">{Object.entries(r.metrics).map(([k, v]) => `${k}: ${v ?? '—'}`).join(' · ')}</Text> },
            { key: 'o', header: 'Source', renderCell: (r) => <Token size="sm" label={r.dataOrigin.replaceAll('_', ' ')} /> },
          ]}
        />
      </LoadState>
      {canRun && (
        <Stack direction="horizontal" gap={2} align="end" wrap="wrap">
          <TextArea label="Paste CSV export" description="Header row: day,dimension,metric names… (YYYY-MM-DD days)" value={csv} onChange={setCsv} rows={3} />
          {rejected > 0 && <Text size="xsm" color="secondary">{rejected} rows skipped: each needs a YYYY-MM-DD day, a dimension and numeric metrics.</Text>}
          <Button label={`Import ${rows.length} rows`} variant="secondary" isLoading={busy} isDisabled={!rows.length} onClick={() => void importRows()} />
        </Stack>
      )}
    </PanelCard>
  );
}

function Receipts({ projectId }: { projectId: string }) {
  const state = useV21Load<{ receipts: Receipt[] }>(`${pid(projectId)}/integrations/sibling-receipts`);
  return (
    <PanelCard title="Integration delivery receipts" description="Every signed delivery to or from Ownvero CRM, Ownvero Leads and Ownvero Automate, including rejected ones.">
      <LoadState state={state} isEmpty={!state.data?.receipts.length} emptyTitle="No deliveries yet">
        <Table
          idKey="id"
          density="compact"
          data={(state.data?.receipts ?? []).slice(0, 50)}
          columns={[
            { key: 'p', header: 'Product', renderCell: (r) => <Text size="sm" weight="medium">{r.provider.replace('_', ' ')}</Text> },
            { key: 'd', header: 'Direction', renderCell: (r) => <Token size="sm" label={r.direction} /> },
            { key: 's', header: 'Result', renderCell: (r) => <Token size="sm" color={['failed'].includes(r.status) ? 'red' : 'green'} label={`${r.status}${r.httpStatus ? ` · ${r.httpStatus}` : ''}`} /> },
            { key: 'e', header: 'Endpoint', renderCell: (r) => <Text size="xsm" wordBreak="break-all">{r.endpoint}</Text> },
            { key: 't', header: 'When', renderCell: (r) => <Text size="xsm" color="secondary">{r.createdAt.slice(0, 16).replace('T', ' ')}</Text> },
          ]}
        />
      </LoadState>
    </PanelCard>
  );
}

