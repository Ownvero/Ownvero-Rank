import { V21AgencyPanel, V21IntegrationsPanel, V21ReportTemplatesPanel } from '../components/V21AgencyEditorialPanels.js';
import { BillingReviews } from '../components/BillingReviews.js';
import { useMedia, useTab } from '../navigation.js';
import React, { useEffect, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Grid } from '@astryxdesign/core/Grid';
import { SectionTabs } from '../components/SectionTabs.js';
import { Selector } from '@astryxdesign/core/Selector';
import { Stack } from '@astryxdesign/core/Stack';
import { Table, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Token } from '@astryxdesign/core/Token';
import {
  authApi,
  formatCostPence,
  ownveroRankApi,
  type IntegrationStatusItem,
  type MembershipRecord,
  type OverviewResponse,
  type ProjectRecord,
  type SavedViewRecord,
  type ScheduleRecord,
} from '../api.js';
import { ClientAccess } from '../components/ClientAccess.js';
import { EmergencySuspensionCard, ProjectScopedAccessCard } from '../components/GovernanceControls.js';
import { OriginToken, StatMetric } from '../components/RankPrimitives.js';

// ============================================================================
// 7. AUTOMATION SECTION (Central Assistant + 6 Specialists, Approvals, Schedules, Lab, Memory)
// ============================================================================
type AutomationTab = 'workforce' | 'approvals' | 'lab' | 'schedules' | 'memory';

export function AutomationSection({
  membershipRole,
  data,
  labPrefill,
  onRefresh,
  onNavigate,
}: {
  data: OverviewResponse;
  membershipRole?: MembershipRecord['role'];
  labPrefill?: { query: string; baselineText?: string } | null;
  onRefresh: () => Promise<void>;
  onNavigate: (section: string) => void;
}) {
  const [tab, setTab] = useTab<AutomationTab>(['workforce','approvals','lab','schedules','memory']);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ status: 'info' | 'error'; text: string } | null>(null);

  // Workforce state
  const [selectedAgent, setSelectedAgent] = useState('ownvero_rank_assistant');
  const [assistantPrompt, setAssistantPrompt] = useState('');

  // Approval publish state
  const [decisionNote, setDecisionNote] = useState('');
  const [selectedApproval, setSelectedApproval] = useState('');
  const canApprove = membershipRole === 'admin' || membershipRole === 'owner';
  function destinationOf(id: string) {
    const connector = data.connectors?.find(row => row.id === id);
    if (!connector) return 'Connector unavailable';
    const c = connector.config;
    const destination = connector.kind === 'github_pr'
      ? [c.owner, c.repo, c.filePath].filter(Boolean).join('/') : c.siteUrl ?? c.endpointUrl;
    return [connector.name, destination].filter(Boolean).join(' · ');
  }

  // 10-Stage Optimisation Lab state
  const [loopQuery, setLoopQuery] = useState(data.observations[0]?.query ?? 'how much does a CCTV drain survey cost in the UK');
  const [loopEngine, setLoopEngine] = useState('perplexity');
  const [loopBaseline, setLoopBaseline] = useState('We provide drain surveys across the region. Contact us for a quote.');
  const [loopCandidate, setLoopCandidate] = useState(
    'Residential CCTV drain surveys in Kent start from £195 with a same-day WRc MSCC5 video report and fixed-fee repair quote.',
  );
  const [loopEvidence, setLoopEvidence] = useState(
    'Residential CCTV drain surveys in Kent start from £195 with a same-day WRc MSCC5 video report and fixed-fee repair quote.',
  );
  const [loopTrace, setLoopTrace] = useState<Awaited<ReturnType<typeof ownveroRankApi.runOptimisationLoop>>['trace'] | null>(null);

  // Schedules state
  const [schedules, setSchedules] = useState<ScheduleRecord[]>([]);
  const [schedJobType, setSchedJobType] = useState('site_crawl');
  const [schedQuery, setSchedQuery] = useState('');
  const [schedEngine, setSchedEngine] = useState('chatgpt');
  const meteredSchedule = schedJobType === 'ai_visibility_probe' || schedJobType === 'rank_check';
  const [schedEvery, setSchedEvery] = useState('10080');

  // Adaptive vs Fixed Benchmark & Network state
  const [benchmarkMeta, setBenchmarkMeta] = useState<Awaited<ReturnType<typeof ownveroRankApi.getAdaptiveBenchmark>> | null>(null);
  const benchmark = benchmarkMeta?.benchmark ?? null;
  const [network, setNetwork] = useState<Awaited<ReturnType<typeof ownveroRankApi.getBenchmarkNetwork>> | null>(null);

  useEffect(() => {
    if (labPrefill) {
      setLoopQuery(labPrefill.query);
      if (tab === 'workforce') setTab('lab');
    }
  }, [labPrefill]);

  async function loadSchedules() {
    try {
      const res = await ownveroRankApi.listSchedules(data.project.id);
      setSchedules(res.schedules);
    } catch {
      setNotice({ status: 'error', text: 'Could not refresh schedules. Reload before making changes.' });
    }
  }

  useEffect(() => {
    void loadSchedules();
    void ownveroRankApi.getAdaptiveBenchmark().then(setBenchmarkMeta).catch(() => undefined);
    void ownveroRankApi.getBenchmarkNetwork().then(setNetwork).catch(() => undefined);
  }, [data.project.id]);

  async function handleRunAgent(agentId: string, promptText: string) {
    if (!promptText.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await ownveroRankApi.runSpecialistTask(data.project.id, { agentId, prompt: promptText.trim() });
      setNotice({
        status: 'info',
        text: `${res.task.agentId.replace(/_/g, ' ')} finished (${res.task.status.replace(/_/g, ' ')}): ${res.task.summary ?? 'Task recorded.'}`,
      });
      setAssistantPrompt('');
      await onRefresh();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to execute specialist task.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelTask(taskId: string) {
    setBusy(true);
    setNotice(null);
    try {
      await ownveroRankApi.cancelAutomationTask(taskId);
      setNotice({ status: 'info', text: `Cancelled specialist task ${taskId}.` });
      await onRefresh();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to cancel task.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleDecide(approvalId: string, decision: 'approved' | 'rejected' | 'rolled_back') {
    setBusy(true);
    setNotice(null);
    try {
      await ownveroRankApi.decideApproval(approvalId, decision, decisionNote);
      setNotice({ status: 'info', text: `Approval ${approvalId} marked as ${decision.replace(/_/g, ' ')}.` });
      await onRefresh();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to update approval.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleExternalPublish(approvalId: string, connectorId?: string | null) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await ownveroRankApi.publishApprovalExternal(approvalId, { connectorId: connectorId ?? undefined });
      const outcome = res.receipt.confirmation === 'wordpress_published' ? 'WordPress content verified' :
        res.receipt.confirmation === 'pull_request_opened' ? 'Pull request opened' : 'Webhook acknowledged';
      setNotice({ status: 'info', text: outcome + ' · ' + res.receipt.externalUrl });
      await onRefresh();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'External publish failed.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleExternalRollback(approvalId: string) {
    if (!window.confirm('Request rollback at the reviewed destination? This may remove live content.')) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await ownveroRankApi.rollbackApprovalExternal(approvalId);
      setNotice({ status: 'info', text: res.rollback.details });
      await onRefresh();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'External rollback failed.' });
    } finally {
      setBusy(false);
    }
  }

  async function reconcilePublication(approvalId: string, version: number) {
    if (!window.confirm('Confirm you checked the remote system and restored or verified the pre-publication state. This retires the approval without sending another request.')) return;
    setBusy(true);
    try {
      await ownveroRankApi.reconcileApproval(approvalId, version, decisionNote.trim());
      setDecisionNote('');
      setNotice({ status: 'info', text: 'Owner check recorded. The draft needs a new approval.' });
      await onRefresh();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to reconcile this operation.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleRunLoop() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await ownveroRankApi.runOptimisationLoop(data.project.id, {
        query: loopQuery.trim(),
        engine: loopEngine,
        intent: 'commercial',
        baselineText: loopBaseline,
        candidateText: loopCandidate,
        sourceEvidenceText: loopEvidence,
      });
      setLoopTrace(res.trace);
      setNotice({
        status: 'info',
        text: res.approvalId
          ? `10-stage loop passed simulation & factual gates and queued approval ${res.approvalId}.`
          : '10-stage loop completed. Review gate diagnostics below.',
      });
      await onRefresh();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Optimisation loop failed.' });
    } finally {
      setBusy(false);
    }
  }

  async function updateSchedule(row: ScheduleRecord, remove = false) {
    if (remove && !window.confirm('Delete this schedule? Jobs already queued will remain in the queue.')) return;
    if (!remove && !row.enabled && row.estimatedCostCents > 0 &&
      !window.confirm('Resume recurring provider requests with an estimated reservation of ' + row.estimatedCostCents + ' budget cents per run?')) return;
    setBusy(true);
    setNotice(null);
    try {
      if (remove) await ownveroRankApi.deleteSchedule(row.id);
      else await ownveroRankApi.toggleSchedule(row.id, !row.enabled);
      await loadSchedules();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to change schedule.' });
    } finally { setBusy(false); }
  }

  async function handleAddSchedule() {
    setBusy(true);
    setNotice(null);
    try {
      const url = 'https://' + data.project.primaryDomain + '/';
      const input = {
        jobType: schedJobType, everyMinutes: Number(schedEvery),
        payload: schedJobType === 'site_crawl' ? { seedUrl: url, maxPages: 12 }
          : schedJobType === 'site_audit' ? { url }
          : schedJobType === 'rank_check' ? { term: schedQuery.trim(), engine: 'google' }
          : schedJobType === 'ai_visibility_probe' ? { query: schedQuery.trim(), engine: schedEngine }
          : { format: 'html', dataset: 'executive' },
      };
      if (meteredSchedule) {
        const preview = await ownveroRankApi.previewSchedule(data.project.id, input);
        if (!window.confirm('Allow recurring provider requests every ' + Number(schedEvery) / 60 + ' hours? Estimated reservation per run is ' +
          preview.estimatedCostCents + ' USD cents. Actual provider charges may differ. The first run is due immediately.')) return;
      }
      await ownveroRankApi.createSchedule(data.project.id, input);
      setNotice({ status: 'info', text: `Created recurring ${schedJobType.replace(/_/g, ' ')} schedule.` });
      await loadSchedules();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to create schedule.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack direction="vertical" gap={5}>
      <SectionTabs value={tab} onChange={(v) => setTab(v as AutomationTab)} label="Automation tabs" options={[
          { value: 'workforce', label: 'Assistant & specialists' },
          { value: 'approvals', label: `Approvals (${data.kpis.pendingApprovals})` },
          { value: 'lab', label: 'Optimisation lab' },
          { value: 'schedules', label: `Schedules (${schedules.length})` },
          { value: 'memory', label: 'Strategy memory & benchmark' },
        ]} />

      {notice && (
        <Banner
          status={notice.status}
          title={notice.status === 'error' ? 'Automation notice' : 'Automation updated'}
          description={notice.text}
        />
      )}

      {tab === 'workforce' && (
        <Stack direction="vertical" gap={4}>
          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Text type="large" size="base" weight="medium">
                Ownvero Rank Central Assistant & specialist delegation
              </Text>
              <Text type="supporting" size="sm" color="secondary">
                Ask the Central Assistant in plain English or target any of the six specialists directly. Read tools execute immediately; all write recommendations require human approval.
              </Text>
              <Grid columns={{ minWidth: 240, max: 3 }} gap={3}>
                <Selector
                  label="Target agent"
                  value={selectedAgent}
                  onChange={(v) => { if (typeof v === 'string') setSelectedAgent(v); }}
                  options={data.workforce.map((a) => ({ value: a.id, label: `${a.name} — ${a.role}` }))}
                />
                <TextInput
                  label="Instruction or objective"
                  value={assistantPrompt}
                  onChange={setAssistantPrompt}
                  placeholder="e.g. Audit technical schema defects and queue fixes"
                />
                <Stack justify="end">
                  <Button
                    label={busy ? 'Running…' : 'Execute task'}
                    variant="primary"
                    isDisabled={busy || !assistantPrompt.trim()}
                    onClick={() => void handleRunAgent(selectedAgent, assistantPrompt)}
                  />
                </Stack>
              </Grid>
            </Stack>
          </Card>

          <Grid columns={{ minWidth: 240, max: 3 }} gap={3}>
            {data.workforce.map((agent) => (
              <Card key={agent.id} padding={3}>
                <Stack direction="vertical" gap={2}>
                  <Stack direction="horizontal" justify="between" align="center" gap={1}>
                    <Text type="body" size="sm" weight="semibold">{agent.name}</Text>
                    <Token label={agent.requiresApprovalForWrites ? 'Approval gated' : 'Read only'} size="sm" />
                  </Stack>
                  <Text type="supporting" size="xsm" color="secondary">{agent.role}</Text>
                  <Stack direction="horizontal" gap={1} wrap="wrap">
                    {(agent.allowedTools ?? agent.skills ?? []).slice(0, 4).map((t) => (
                      <Token key={t} label={t.replace(/_/g, ' ')} size="sm" />
                    ))}
                  </Stack>
                  <Button
                    label={`Run ${agent.name}`}
                    variant="secondary"
                    size="sm"
                    isDisabled={busy}
                    onClick={() =>
                      void handleRunAgent(
                        agent.id,
                        `Run ${agent.role.toLowerCase()} review for ${data.project.primaryDomain}`,
                      )
                    }
                  />
                </Stack>
              </Card>
            ))}
          </Grid>

          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Text type="large" size="base" weight="medium">
                Task execution history ({data.automationTasks?.length ?? 0})
              </Text>
              <Divider />
              {(data.automationTasks?.length ?? 0) === 0 ? (
                <Text type="supporting" size="sm" color="secondary">No specialist tasks executed yet.</Text>
              ) : (
                data.automationTasks!.slice(0, 10).map((t) => {
                  const ev = t.evidence ?? [];
                  const docId = ev.find((e) => e.type === 'artifact_document')?.detail ?? null;
                  const repId = ev.find((e) => e.type === 'artifact_report')?.detail ?? null;
                  const oppCsv = ev.find((e) => e.type === 'artifact_opportunities')?.detail ?? '';
                  const oppIds = oppCsv ? oppCsv.split(',').filter(Boolean) : [];
                  return (
                    <Card key={t.id} padding={3}>
                      <Stack direction="vertical" gap={1.5}>
                        <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
                          <Text type="body" size="sm" weight="semibold">{t.title}</Text>
                          <Stack direction="horizontal" gap={1} align="center">
                            <Token label={t.agentId.replace(/_/g, ' ')} size="sm" />
                            <Token label={t.status.replace(/_/g, ' ')} size="sm" />
                            {(t.status === 'queued' || t.status === 'running' || t.status === 'awaiting_approval') && (
                              <Button
                                label="Cancel"
                                variant="ghost"
                                size="sm"
                                isDisabled={busy}
                                onClick={() => void handleCancelTask(t.id)}
                              />
                            )}
                            {(t.status === 'cancelled' || t.status === 'failed') && (
                              <Button
                                label="Retry"
                                variant="ghost"
                                size="sm"
                                isDisabled={busy}
                                onClick={() => {
                                  setBusy(true);
                                  void ownveroRankApi
                                    .retryAutomationTask(t.id)
                                    .then(() => {
                                      setNotice({ status: 'info', text: `Retried task "${t.title}".` });
                                      return onRefresh();
                                    })
                                    .catch((err) => setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Retry failed.' }))
                                    .finally(() => setBusy(false));
                                }}
                              />
                            )}
                          </Stack>
                        </Stack>
                        {t.summary && <Text type="supporting" size="sm" color="secondary">{t.summary}</Text>}
                        <Stack direction="horizontal" gap={1.5} wrap="wrap">
                          {oppIds.length > 0 && (
                            <Button
                              label={`View ${oppIds.length} opportunit${oppIds.length === 1 ? 'y' : 'ies'}`}
                              variant="secondary"
                              size="sm"
                              onClick={() => onNavigate('opportunities')}
                            />
                          )}
                          {docId && (
                            <Button
                              label="Open draft in Content"
                              variant="secondary"
                              size="sm"
                              onClick={() => onNavigate('content')}
                            />
                          )}
                          {t.approvalId && (
                            <Button
                              label="Review approval"
                              variant="secondary"
                              size="sm"
                              onClick={() => setTab('approvals')}
                            />
                          )}
                          {repId && (
                            <Button
                              label="Download report"
                              variant="secondary"
                              size="sm"
                              onClick={() =>
                                void ownveroRankApi
                                  .downloadReport(repId, `${repId}.html`)
                                  .catch((err) => setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Download failed.' }))
                              }
                            />
                          )}
                        </Stack>
                      </Stack>
                    </Card>
                  );
                })
              )}
            </Stack>
          </Card>
        </Stack>
      )}

      {tab === 'approvals' && (
        <Stack direction="vertical" gap={4}>
          <Card padding={4}>
            <TextInput
              label="Decision audit note"
              value={decisionNote}
              onChange={setDecisionNote}
              placeholder="Reason for approving, rejecting, or rolling back"
            />
          </Card>
          {data.approvals.length === 0 ? (
            <EmptyState title="Approval queue is clear" description="Content drafts, specialist proposals, and optimisation loop changes appear here before execution." />
          ) : (
            data.approvals.map((a) => (
              <Card key={a.id} padding={4}>
                <Stack direction="vertical" gap={2}>
                  <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
                    <Stack direction="vertical" gap={0.5}>
                      <Text type="large" size="base" weight="medium">{a.title}</Text>
                      <Text type="supporting" size="sm" color="secondary">{a.summary}</Text>
                    </Stack>
                    <Stack direction="horizontal" gap={1}>
                      {a.contentVersion && <Token label={`v${a.contentVersion}`} size="sm" />}
                      <Token label={a.status.replace(/_/g, ' ')} size="sm" />
                    </Stack>
                  </Stack>
                  <Text size="xsm" color="secondary" wordBreak="break-word">
                    Requested by {a.requestedBy} · {new Date(a.createdAt).toLocaleString('en-GB')}
                    {a.connectorId && ' · ' + destinationOf(a.connectorId)}
                  </Text>
                  {a.externalVerification && (
                    <Text size="sm" wordBreak="break-word">
                      {a.externalVerification.confirmation?.replaceAll('_', ' ') ?? 'Prior receipt'}
                      {a.externalVerification.externalId && ' · ' + a.externalVerification.externalId}
                      {a.externalVerification.externalUrl && ' · ' + a.externalVerification.externalUrl}
                    </Text>
                  )}
                  {canApprove && a.entityType === 'content_publish' && typeof a.afterSnapshot?.bodyMarkdown === 'string' && (
                    <>
                      <Button label={selectedApproval === a.id ? 'Hide revision' : 'Review revision and sources'} variant="ghost" size="sm"
                        onClick={() => setSelectedApproval(selectedApproval === a.id ? '' : a.id)} />
                      {selectedApproval === a.id && <>
                        <TextArea label="Proposed revision" value={a.afterSnapshot.bodyMarkdown} isReadOnly rows={6} />
                        <TextArea label="Source evidence" value={String(a.afterSnapshot.sourceEvidenceText ?? '')} isReadOnly />
                      </>}
                    </>
                  )}
                  {a.entityType === 'content_publish' && a.contentVersion &&
                    ['verification_required', 'publishing', 'rolling_back'].includes(a.status) && (
                      <>
                        <Text size="sm">Check the destination before retrying. The owner can return this revision to draft after verifying the original state. Record the check in the decision audit note above.</Text>
                        {membershipRole === 'owner' && <Button label="Record check and return to draft" size="sm" variant="secondary"
                          isDisabled={busy || decisionNote.trim().length < 12}
                          onClick={() => void reconcilePublication(a.id, a.contentVersion!)} />}
                      </>
                  )}
                  <Stack direction="horizontal" gap={2} wrap="wrap">
                    {canApprove && a.status === 'pending_approval' && (
                      <>
                        <Button label="Approve" variant="primary" size="sm" isDisabled={busy} onClick={() => void handleDecide(a.id, 'approved')} />
                        <Button label="Reject" variant="secondary" size="sm" isDisabled={busy} onClick={() => void handleDecide(a.id, 'rejected')} />
                      </>
                    )}
                    {canApprove && a.status === 'approved' && a.connectorId && (
                      <Button
                        label="Publish via connector"
                        variant="primary"
                        size="sm"
                        isDisabled={busy}
                        onClick={() => {
                          if (window.confirm('Send approved v' + a.contentVersion + ' to ' + destinationOf(a.connectorId!) + '?')) {
                            void handleExternalPublish(a.id, a.connectorId);
                          }
                        }}
                      />
                    )}
                    {canApprove && a.status === 'executed' && a.connectorId && (
                      <Button
                        label="External rollback"
                        variant="secondary"
                        size="sm"
                        isDisabled={busy}
                        onClick={() => void handleExternalRollback(a.id)}
                      />
                    )}
                  </Stack>
                </Stack>
              </Card>
            ))
          )}
        </Stack>
      )}

      {tab === 'lab' && (
        <Stack direction="vertical" gap={4}>
          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Text type="large" size="base" weight="medium">10-stage pre-approval optimisation loop</Text>
              <Text type="supporting" size="sm" color="secondary">
                Diagnoses citation failure stage, selects the highest-UCB strategy from Strategy Memory, runs BM25 + extractability simulation, and verifies factual fidelity before queueing approval.
              </Text>
              <Grid columns={{ minWidth: 280, max: 2 }} gap={3}>
                <TextInput label="Target buyer query" value={loopQuery} onChange={setLoopQuery} />
                <Selector
                  label="Target AI surface"
                  value={loopEngine}
                  onChange={(v) => { if (typeof v === 'string') setLoopEngine(v); }}
                  options={data.engines.map((e) => ({ value: e.engine, label: e.displayName }))}
                />
              </Grid>
              <Grid columns={{ minWidth: 240, max: 3 }} gap={3}>
                <TextArea label="Current baseline copy" value={loopBaseline} onChange={setLoopBaseline} rows={5} />
                <TextArea label="Proposed candidate copy" value={loopCandidate} onChange={setLoopCandidate} rows={5} />
                <TextArea label="Verified source evidence" value={loopEvidence} onChange={setLoopEvidence} rows={5} />
              </Grid>
              <Button label={busy ? 'Running 10-stage loop…' : 'Run diagnosis, simulation & factual gate'} variant="primary" isDisabled={busy} onClick={() => void handleRunLoop()} />
            </Stack>
          </Card>

          {loopTrace && (
            <Card padding={4}>
              <Stack direction="vertical" gap={3}>
                <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
                  <Text type="large" size="base" weight="medium">Loop trace ({loopTrace.loopId})</Text>
                  <Stack direction="horizontal" gap={1.5}>
                    <Token label={`Stage: ${loopTrace.diagnosis.primaryStage}`} size="sm" />
                    <Token label={`Sim lift: ${Math.round(loopTrace.simulation.predictedRelativeLift * 100)}%`} size="sm" />
                    <Token label={`Fidelity: ${loopTrace.factualGate.score}/100`} size="sm" />
                    <Token label={loopTrace.readyForApproval ? 'Ready for approval' : 'Blocked by gate'} size="sm" />
                  </Stack>
                </Stack>
                <Divider />
                {loopTrace.stages.map((s) => (
                  <Stack key={s.stage} direction="horizontal" justify="between" align="center" gap={2}>
                    <Text type="body" size="sm">{s.stage}: {s.summary}</Text>
                    <OriginToken origin={s.dataOrigin} />
                  </Stack>
                ))}
              </Stack>
            </Card>
          )}
        </Stack>
      )}

      {tab === 'schedules' && (
        <Stack direction="vertical" gap={4}>
          {data.canReviewBilling && <EmergencySuspensionCard isOwner={true} onChanged={onRefresh} />}
          {data.canReviewBilling && <BillingReviews key={data.project.id} projectId={data.project.id} refresh={onRefresh} />}
          <Card padding={4}><Stack gap={3}>
            <Text as="h2" weight="semibold">Recent jobs</Text>
            {!data.jobs.length && <Text size="sm" color="secondary">No jobs recorded for this project.</Text>}
            {data.jobs.slice(0, 20).map(job => <Stack key={job.id} gap={1}>
              <Divider />
              <Stack direction="horizontal" wrap="wrap" justify="between" gap={2}>
                <Text size="sm" weight="medium">{job.type.replaceAll('_', ' ')}</Text>
                <Text size="sm">{job.status} · {job.attempts} attempts</Text>
              </Stack>
              <Text size="sm" color="secondary">{new Date(job.createdAt).toLocaleString('en-GB')}{job.errorMessage ? ' · ' + job.errorMessage : ''}</Text>
            </Stack>)}
          </Stack></Card>
          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Text type="large" size="base" weight="medium">Recurring automation schedules</Text>
              <Grid columns={{ minWidth: 240, max: 3 }} gap={3}>
                <Selector
                  label="Job type"
                  value={schedJobType}
                  onChange={(v) => { if (typeof v === 'string') setSchedJobType(v); }}
                  options={[
                    { value: 'site_crawl', label: 'Multi-page site crawl' },
                    { value: 'site_audit', label: 'Homepage technical audit' },
                    { value: 'ai_visibility_probe', label: 'AI visibility probe' },
                    { value: 'rank_check', label: 'Scheduled SERP rank check (DataForSEO)' },
                    { value: 'report_generate', label: 'Scheduled white-label executive report' },
                  ]}
                />
                <Selector
                  label="Cadence"
                  value={schedEvery}
                  onChange={(v) => { if (typeof v === 'string') setSchedEvery(v); }}
                  options={[
                    { value: '1440', label: 'Daily (every 24 hours)' },
                    { value: '10080', label: 'Weekly (every 7 days)' },
                    { value: '43200', label: 'Monthly (every 30 days)' },
                  ]}
                />
                {meteredSchedule && <TextInput label={schedJobType === 'rank_check' ? 'Keyword for Google' : 'Prompt'} value={schedQuery} onChange={setSchedQuery} />}
                {schedJobType === 'ai_visibility_probe' && <Selector label="Engine" value={schedEngine}
                  options={data.engines.filter(e => !e.importOnlyReason && !e.engine.endsWith('_organic'))
                    .map(e => ({ value: e.engine, label: e.displayName }))}
                  onChange={v => { if (v) setSchedEngine(v); }} />}
                <Stack justify="end">
                  <Button label={meteredSchedule ? 'Review cost' : 'Add schedule'} variant="primary" isDisabled={busy || (meteredSchedule && !schedQuery.trim())} onClick={() => void handleAddSchedule()} />
                </Stack>
              </Grid>
            </Stack>
          </Card>

          <Card padding={4}>
            <Stack direction="vertical" gap={2}>
              <Text type="large" size="base" weight="medium">Schedules ({schedules.length})</Text>
              <Divider />
              {schedules.length === 0 ? (
                <Text type="supporting" size="sm" color="secondary">No recurring schedules configured yet.</Text>
              ) : (
                schedules.map((s) => (
                  <Stack key={s.id} direction="horizontal" justify="between" align="center" gap={2}>
                    <Stack direction="vertical" gap={0}>
                      <Text type="body" size="sm" weight="semibold">{s.type.replace(/_/g, ' ')}</Text>
                      <Text type="supporting" size="xsm" color="secondary" hasTabularNumbers>
                        Every {Math.round(s.intervalMinutes / 60)}h · Next run {new Date(s.nextRunAt).toLocaleString('en-GB')}
                      </Text>
                    </Stack>
                    <Stack direction="horizontal" gap={1.5}>
                      <Button
                        label={s.enabled ? 'Pause' : 'Resume'}
                        variant="secondary"
                        size="sm"
                        isDisabled={busy} onClick={() => void updateSchedule(s)}
                      />
                      <Button
                        label="Delete"
                        variant="ghost"
                        size="sm"
                        isDisabled={busy} onClick={() => void updateSchedule(s, true)}
                      />
                    </Stack>
                  </Stack>
                ))
              )}
            </Stack>
          </Card>
        </Stack>
      )}

      {tab === 'memory' && (
        <Stack direction="vertical" gap={4}>
          {benchmark && (
            <Card padding={4}>
              <Stack direction="vertical" gap={3}>
                <Banner
                  status="info"
                  title="Synthetic algorithm benchmark"
                  description={
                    benchmarkMeta?.provenanceNotice ??
                    'Synthetic benchmark using deterministic reward models — distinct from live verified customer outcomes.'
                  }
                />
                <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
                  <Stack direction="vertical" gap={0.5}>
                    <Text type="large" size="base" weight="medium">
                      Adaptive UCB1 vs fixed-rule benchmark ({benchmark.rounds} synthetic rounds)
                    </Text>
                    <Text type="supporting" size="sm" color="secondary">
                      Deterministic comparison of contextual strategy selection against a static playbook across Perplexity, ChatGPT, and Gemini.
                    </Text>
                  </Stack>
                  <Stack direction="horizontal" gap={1}>
                    <Token label="Synthetic benchmark" size="sm" />
                    <Token label={benchmark.adaptiveOutperformedFixed ? 'Adaptive outperforms fixed' : 'Baseline'} size="sm" />
                  </Stack>
                </Stack>
                <Grid columns={{ minWidth: 210, max: 4 }} gap={3}>
                  <StatMetric label="Adaptive cumulative lift" value={`+${benchmark.adaptiveCumulativeLift.toFixed(2)}`} comparison={`Fixed baseline: +${benchmark.fixedRuleCumulativeLift.toFixed(2)}`} />
                  <StatMetric label="Adaptive lift per £1" value={benchmark.adaptiveLiftPerPound.toFixed(2)} comparison={`Fixed baseline: ${benchmark.fixedRuleLiftPerPound.toFixed(2)}`} />
                  <StatMetric label="Adaptive avg cost" value={formatCostPence(benchmark.adaptiveAvgCostCents)} comparison={`Fixed baseline: ${formatCostPence(benchmark.fixedRuleAvgCostCents)}`} />
                  <StatMetric label="Evaluated strategies" value={String(benchmark.finalStrategyWeights.length)} comparison="Updated via verified outcomes" />
                </Grid>
              </Stack>
            </Card>
          )}

          <Card padding={4}>
            <Stack direction="vertical" gap={2}>
              <Text type="large" size="base" weight="medium">Versioned strategy memory ({data.strategies.length})</Text>
              <Divider />
              {data.strategies.map((s) => (
                <Stack key={s.id} direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
                  <Stack direction="vertical" gap={0}>
                    <Text type="body" size="sm" weight="semibold">{s.name} (v{s.version})</Text>
                    <Text type="supporting" size="xsm" color="secondary">{s.limitations || s.description}</Text>
                  </Stack>
                  <Stack direction="horizontal" gap={1.5} align="center" wrap="wrap">
                    <Token label={`+${Math.round(s.avgLift * 100)}% avg lift`} size="sm" />
                    <Token label={`${s.successes}W / ${s.failures}L`} size="sm" />
                    <Token label={formatCostPence(s.avgCostCents)} size="sm" />
                    {s.version > 1 && (
                      <Button
                        label="Rollback"
                        variant="ghost"
                        size="sm"
                        isDisabled={busy}
                        onClick={() => {
                          setBusy(true);
                          void ownveroRankApi
                            .rollbackStrategy(s.id)
                            .then((res) => {
                              setNotice({
                                status: 'info',
                                text: `Rolled back "${s.name}" to v${res.restoredFromVersion} weights (now v${res.strategy.version}).`,
                              });
                              return onRefresh();
                            })
                            .catch((err) => setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Rollback failed.' }))
                            .finally(() => setBusy(false));
                        }}
                      />
                    )}
                  </Stack>
                </Stack>
              ))}
            </Stack>
          </Card>

          {network && (
            <Card padding={4}>
              <Stack direction="vertical" gap={1.5}>
                <Text type="large" size="base" weight="medium">Cross-tenant benchmark network (k ≥ {network.minKThreshold})</Text>
                <Text type="supporting" size="sm" color="secondary">{network.privacyGuarantee}</Text>
                <Text type="supporting" size="xsm" color="secondary" hasTabularNumbers>
                  Opted-in tenants: {network.optedInTenantCount} · Published priors: {network.priors.length}
                </Text>
              </Stack>
            </Card>
          )}
        </Stack>
      )}
    </Stack>
  );
}

// ============================================================================
// 8. REPORTS SECTION (White-Label HTML/PDF, CSV Exports, Prospect Audits, Ownvero CRM Revenue)
// ============================================================================
type RevenueRow = OverviewResponse['revenueEvents'][number];

export function ReportsSection({
  data,
  onRefresh,
}: {
  data: OverviewResponse;
  onRefresh: () => Promise<void>;
}) {
  const [reports, setReports] = useState<Awaited<ReturnType<typeof ownveroRankApi.listReports>>['reports']>([]);
  const defaultSource = data.project.dataOrigin === 'demo_seed' ? 'demo_seed' : 'live_observed';
  const [selection, setSelection] = useState<{project: string; source: 'live_observed' | 'imported' | 'demo_seed'}>();
  const reportSource = selection?.project === data.project.id ? selection.source : defaultSource;
  const [csvDataset, setCsvDataset] = useState<'keywords' | 'audits' | 'visibility' | 'opportunities' | 'revenue'>('keywords');
  const [prospectUrl, setProspectUrl] = useState('');
  const [prospectName, setProspectName] = useState('');
  const [prospectHtml, setProspectHtml] = useState('');
  const [ovRef, setOvRef] = useState('');
  const [ovEventType, setOvEventType] = useState<'referral' | 'enquiry' | 'qualified_lead' | 'conversion'>('conversion');
  const [ovReferrer, setOvReferrer] = useState('');
  const [ovLanding, setOvLanding] = useState(`https://${data.project.primaryDomain}/`);
  const [ovValue, setOvValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ status: 'info' | 'error'; text: string } | null>(null);

  async function loadReports() {
    try {
      const res = await ownveroRankApi.listReports(data.project.id);
      setReports(res.reports);
    } catch {
      setNotice({ status: 'error', text: 'Unable to refresh the report archive.' });
    }
  }

  useEffect(() => {
    setOvLanding(`https://${data.project.primaryDomain}/`);
    void loadReports();
  }, [data.project.id]);

  function openHtmlPrintPreview(html: string) {
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  function downloadFile(filename: string, content: string, mime: string) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleGeneratePdfReport() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await ownveroRankApi.generateReport(data.project.id, { format: 'pdf', dataset: 'executive', source: reportSource });
      setNotice({ status: 'info', text: `Generated binary PDF report "${res.report.title}".` });
      await ownveroRankApi.downloadReport(res.report.id, `${res.report.id}.pdf`);
      await loadReports();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to generate PDF report.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateHtmlReport() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await ownveroRankApi.generateReport(data.project.id, { format: 'html', dataset: 'executive', source: reportSource });
      setNotice({ status: 'info', text: `Generated white-label HTML report "${res.report.title}".` });
      if (res.payloadText) openHtmlPrintPreview(res.payloadText);
      await loadReports();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to generate HTML report.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleScheduleWeeklyReport() {
    setBusy(true);
    setNotice(null);
    try {
      await ownveroRankApi.createSchedule(data.project.id, {
        jobType: 'report_generate',
        everyMinutes: 10080,
        payload: { format: 'html', dataset: 'executive' },
      });
      setNotice({ status: 'info', text: 'Scheduled a weekly HTML report for the archive. A worker or cron tick must run the job.' });
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to schedule weekly report.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleExportCsv(format: 'csv'|'xlsx' = 'csv') {
    setBusy(true);
    setNotice(null);
    try {
      const res = await ownveroRankApi.generateReport(data.project.id, { format, dataset: csvDataset });
      if (format === 'xlsx') await ownveroRankApi.downloadReport(res.report.id,`${data.project.slug}-${csvDataset}.xlsx`);
      else downloadFile(`${data.project.slug}-${csvDataset}.csv`, res.payloadText ?? '', 'text/csv;charset=utf-8');
      setNotice({ status: 'info', text: `Exported ${csvDataset} dataset as ${format.toUpperCase()}.` });
      await loadReports();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to export CSV.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleProspectAudit() {
    if (!prospectUrl.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await ownveroRankApi.runProspectAudit({
        url: prospectUrl.trim(),
        prospectName: prospectName.trim() || undefined,
        ...(prospectHtml.trim() ? { html: prospectHtml } : {}),
      });
      setNotice({
        status: 'info',
        text: `Prospect audit complete (${res.audit.readinessScore}/100 readiness, ${res.audit.defects.length} defects). White-label report opened for review.`,
      });
      openHtmlPrintPreview(res.html);
      await loadReports();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Prospect audit failed.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleRecordOwnveroCrm() {
    setBusy(true);
    setNotice(null);
    try {
      if (!ovRef.trim() || !/^\d+(?:\.\d{1,2})?$/.test(ovValue.trim()) || Number(ovValue) > 21_474_836.47) {
        throw new Error('Enter an external reference and a non-negative value with up to two decimal places.');
      }
      const outcome = await ownveroRankApi.ingestOwnveroCrmEvent(data.project.id, {
        externalRef: ovRef.trim(),
        eventType: ovEventType,
        referrer: ovReferrer.trim(),
        landingUrl: ovLanding.trim(),
        valuePence: Math.round(Number(ovValue) * 100),
      }) as { duplicate: boolean };
      setNotice({ status: 'info', text: outcome.duplicate
        ? 'That external reference is already recorded. No new event was added.'
        : `Recorded Ownvero CRM ${ovEventType} event (${ovRef}).` });
      setOvRef('');
      setOvValue('');
      await onRefresh();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to record Ownvero CRM event.' });
    } finally {
      setBusy(false);
    }
  }

  const currency = /^[A-Z]{3}$/.test(data.project.currency) ? data.project.currency : 'project currency';
  const eventValue = (minor: number) => currency + ' ' + (minor / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const reportEvents = data.revenueEvents.filter(event => event.dataOrigin === reportSource);
  const conversions = reportEvents.filter(event => event.eventType === 'conversion');
  const conversionValue = conversions.reduce((sum, event) => sum + event.valueCents, 0);
  const revColumns: TableColumn<RevenueRow>[] = [
    { key: 'externalRef', header: 'Ownvero CRM ref', renderCell: (row) => <Text type="body" size="sm">{row.externalRef ?? '—'}</Text> },
    { key: 'sourceChannel', header: 'Channel', renderCell: (row) => <Text type="body" size="sm">{row.sourceChannel}</Text> },
    { key: 'eventType', header: 'Event', renderCell: (row) => <Text type="body" size="sm">{row.eventType}</Text> },
    { key: 'landingUrl', header: 'Landing URL', renderCell: (row) => <Text type="code" size="xsm">{row.landingUrl}</Text> },
    { key: 'valueCents', header: 'Value', align: 'end', renderCell: (row) => <Text type="body" size="sm" hasTabularNumbers>{eventValue(row.valueCents)}</Text> },
    { key: 'dataOrigin', header: 'Origin', renderCell: (row) => <OriginToken origin={row.dataOrigin} /> },
  ];

  return (
    <Stack direction="vertical" gap={5}>
      {notice && (
        <Banner
          status={notice.status}
          title={notice.status === 'error' ? 'Reporting notice' : 'Report ready'}
          description={notice.text}
        />
      )}

      <Grid columns={{ minWidth: 240, max: 3 }} gap={4}>
        <Card padding={4}>
          <Stack direction="vertical" gap={3}>
            <Text type="large" size="base" weight="medium">White-label executive report</Text>
            <Text type="supporting" size="sm" color="secondary">
              Choose a source for all-time citations, latest audits and conversion value. Weekly reports use {defaultSource === 'demo_seed' ? 'demo' : 'live'} evidence. The action list covers all sources.
            </Text>
            <Selector label="Report evidence" value={reportSource} isDisabled={busy}
              options={[
                ...(defaultSource === 'demo_seed' ? [{ value: 'demo_seed', label: 'Fictional demo' }] : []),
                { value: 'live_observed', label: 'Live observations' },
                { value: 'imported', label: 'Imported records' },
              ]} onChange={v => {
                if (v === 'demo_seed' || v === 'live_observed' || v === 'imported') setSelection({project: data.project.id, source:v});
              }}/>
            <Stack direction="vertical" gap={2}>
              <Button label={busy ? 'Building…' : 'Download PDF report'} variant="primary" isDisabled={busy} onClick={() => void handleGeneratePdfReport()} />
              <Stack direction="horizontal" gap={2} wrap="wrap">
                <Button label="Preview HTML report" variant="secondary" size="sm" isDisabled={busy} onClick={() => void handleGenerateHtmlReport()} />
                <Button label="Schedule weekly report" variant="ghost" size="sm" isDisabled={busy} onClick={() => void handleScheduleWeeklyReport()} />
              </Stack>
            </Stack>
          </Stack>
        </Card>

        <Card padding={4}>
          <Stack direction="vertical" gap={3}>
            <Text type="large" size="base" weight="medium">Data export</Text>
            <Selector
              label="Dataset"
              value={csvDataset}
              onChange={(v) => {
                if (v === 'keywords' || v === 'audits' || v === 'visibility' || v === 'opportunities' || v === 'revenue') {
                  setCsvDataset(v);
                }
              }}
              options={[
                { value: 'keywords', label: 'Keywords & rankings' },
                { value: 'audits', label: 'Page audits & readiness' },
                { value: 'visibility', label: 'AI visibility observations' },
                { value: 'opportunities', label: 'Prioritised opportunities' },
                { value: 'revenue', label: 'Ownvero CRM revenue events' },
              ]}
            />
            <Button label="Download XLSX" variant="secondary" isDisabled={busy} onClick={() => void handleExportCsv('xlsx')} />
            <Text size="sm" color="secondary">Excel workbooks support up to 10,000 rows.</Text>
            <Button label={busy ? 'Exporting…' : 'Download CSV'} variant="secondary" isDisabled={busy} onClick={() => void handleExportCsv()} />
          </Stack>
        </Card>

        <Card padding={4}>
          <Stack direction="vertical" gap={3}>
            <Text type="large" size="base" weight="medium">Instant prospect audit</Text>
            <TextInput label="Prospect URL" value={prospectUrl} onChange={setProspectUrl} placeholder="https://prospect-site.co.uk/" />
            <TextInput label="Prospect business name" value={prospectName} onChange={setProspectName} placeholder="Optional" />
            <TextArea label="Optional HTML snapshot" value={prospectHtml} onChange={setProspectHtml} rows={2} />
            <Button label={busy ? 'Auditing…' : 'Generate prospect report'} variant="secondary" isDisabled={busy || !prospectUrl.trim()} onClick={() => void handleProspectAudit()} />
          </Stack>
        </Card>
      </Grid>

      <Card padding={4}>
        <Stack direction="vertical" gap={3}>
          <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
            <Stack direction="vertical" gap={0.5}>
              <Text type="large" size="base" weight="medium">Ownvero CRM revenue attribution</Text>
              <Text type="supporting" size="xsm" color="secondary">
                All-time totals use conversion events from the selected evidence source. The table includes every event and source.
              </Text>
            </Stack>
            <Stack direction="horizontal" gap={1.5}>
              <OriginToken origin={reportSource} />
              <Token label={reportEvents.length ? `${conversions.length} conversions` : 'No event data'} size="sm" />
              <Token label={reportEvents.length ? eventValue(conversionValue) : 'Value unavailable'} size="sm" />
            </Stack>
          </Stack>
          <Grid columns={{ minWidth: 160, max: 5 }} gap={2}>
            <TextInput label="External ref" value={ovRef} onChange={setOvRef} size="sm" />
            <Selector
              label="Event"
              size="sm"
              value={ovEventType}
              onChange={(v) => { if (v === 'referral' || v === 'enquiry' || v === 'qualified_lead' || v === 'conversion') setOvEventType(v); }}
              options={[
                { value: 'referral', label: 'Referral' },
                { value: 'enquiry', label: 'Enquiry' },
                { value: 'qualified_lead', label: 'Qualified lead' },
                { value: 'conversion', label: 'Conversion' },
              ]}
            />
            <TextInput label="Referrer" value={ovReferrer} onChange={setOvReferrer} size="sm" />
            <TextInput label={`Value (${currency})`} value={ovValue} onChange={setOvValue} size="sm" />
            <TextInput label="Landing URL" value={ovLanding} onChange={setOvLanding} size="sm" />
            <Stack justify="end">
              <Button label="Record event" variant="primary" size="sm" isDisabled={busy} onClick={() => void handleRecordOwnveroCrm()} />
            </Stack>
          </Grid>
          <Table
            columns={revColumns}
            data={data.revenueEvents}
            idKey="id"
            density="compact"
            emptyState={<EmptyState title="No revenue events yet" description="Connect signed Ownvero CRM webhooks or log a verified conversion above." />}
          />
        </Stack>
      </Card>

      <Card padding={4}>
        <Stack direction="vertical" gap={2}>
          <Text type="large" size="base" weight="medium">Generated report archive ({reports.length})</Text>
          <Divider />
          {reports.length === 0 ? (
            <Text type="supporting" size="sm" color="secondary">Reports generated in this project are archived here for re-download.</Text>
          ) : (
            reports.map((r) => (
              <Stack key={r.id} direction="horizontal" justify="between" align="center" gap={2}>
                <Stack direction="vertical" gap={0}>
                  <Text type="body" size="sm" weight="semibold">{r.title}</Text>
                  <Text type="supporting" size="xsm" color="secondary">
                    {r.format.toUpperCase()} · {new Date(r.createdAt).toLocaleString('en-GB')}
                  </Text>
                </Stack>
                <Button
                  label="Download"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    void ownveroRankApi
                      .downloadReport(r.id, `${r.id}.${r.format}`)
                      .catch((err) => setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to download report.' }))
                  }
                />
              </Stack>
            ))
          )}
        </Stack>
      </Card>

      <V21ReportTemplatesPanel key={'tpl' + data.project.id} projectId={data.project.id} defaultSource={reportSource} />
      <V21AgencyPanel key={'agency' + data.project.id} projectId={data.project.id} />
    </Stack>
  );
}

// ============================================================================
// 9. SETTINGS SECTION (Integration Centre, Members, API Tokens, Branding, Views, Projects, Backup)
// ============================================================================
type SettingsTab = 'integrations' | 'connected' | 'members' | 'tokens' | 'branding' | 'workspace';

export function SettingsSection({
  projects,
  membershipRole,
  activeProjectId,
  integrations,
  savedViews,
  onSelectProject,
  onNavigate,
  onRefreshAll,
  onRefreshIntegrations,
  onRefreshSavedViews,
}: {
  projects: ProjectRecord[];
  membershipRole?: MembershipRecord['role'];
  activeProjectId: string;
  integrations: IntegrationStatusItem[];
  savedViews: SavedViewRecord[];
  onSelectProject: (id: string) => void;
  onNavigate: (section: string) => void;
  onRefreshAll: () => Promise<void>;
  onRefreshIntegrations: () => Promise<void>;
  onRefreshSavedViews: () => Promise<void>;
}) {
  const [tab, setTab] = useTab<SettingsTab>(['integrations','connected','members','tokens','branding','workspace']);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ status: 'info' | 'error'; text: string } | null>(null);

  // Integration vault form
  const [selectedProvider, setSelectedProvider] = useState('openai');
  const [secretValue, setSecretValue] = useState('');
  const [destination, setDestination] = useState('');
  const [workspaceDefault, setWorkspaceDefault] = useState(false);
  const compact = useMedia('(max-width: 52rem)');
  const canManage = membershipRole === 'admin' || membershipRole === 'owner';
  const projectName = projects.find(p => p.id === activeProjectId)?.name;
  function selectProvider(provider: string) {
    setSelectedProvider(provider);
    setDestination('');
    setSecretValue('');
    setWorkspaceDefault(false);
    setNotice(null);
    document.getElementById('credential-heading')?.scrollIntoView({ block: 'start' });
  }

  // Connector form & list
  const [connKind, setConnKind] = useState<'wordpress' | 'github_pr' | 'webhook'>('wordpress');
  const [connName, setConnName] = useState('');
  const [connTarget, setConnTarget] = useState('');
  const [projectConnectors, setProjectConnectors] = useState<Array<{ id: string; kind: string; name: string; enabled: boolean }>>([]);

  // Members state
  const activeProject = projects.find(project => project.id === activeProjectId);
  const [members, setMembers] = useState<Awaited<ReturnType<typeof authApi.listMembers>>['members']>([]);
  const [memberEmail, setMemberEmail] = useState('');
  const [memberName, setMemberName] = useState('');
  const [memberRole, setMemberRole] = useState('analyst');
  const [memberPassword, setMemberPassword] = useState('');

  // API tokens state
  const [tokens, setTokens] = useState<Awaited<ReturnType<typeof authApi.listTokens>>['tokens']>([]);
  const [tokenName, setTokenName] = useState('MCP & CI worker');
  const [tokenRole, setTokenRole] = useState('analyst');
  const [mintedToken, setMintedToken] = useState<string | null>(null);

  // Branding, license & tenant state
  const [tenant, setTenant] = useState<Awaited<ReturnType<typeof ownveroRankApi.getTenant>>['tenant'] | null>(null);
  const [license, setLicense] = useState<Awaited<ReturnType<typeof ownveroRankApi.getTenant>>['tenant']['license'] | null>(null);
  const [licenseKeyInput, setLicenseKeyInput] = useState('');
  const [brandName, setBrandName] = useState('Ownvero Rank Search Intelligence');
  const [reportFooter, setReportFooter] = useState('Generated by Ownvero Rank · Evidence-led Search Intelligence');

  // Audit logs
  const [auditLogs, setAuditLogs] = useState<Awaited<ReturnType<typeof ownveroRankApi.listAuditLogs>>['auditLogs']>([]);

  async function loadProjectConnectors() {
    if (!activeProjectId) {
      setProjectConnectors([]);
      return;
    }
    try {
      const res = await ownveroRankApi.listConnectors(activeProjectId);
      setProjectConnectors(res.connectors);
    } catch {
      setProjectConnectors([]);
    }
  }

  async function loadAdminData() {
    try {
      const [tRes, mRes, tokRes] = await Promise.all([
        ownveroRankApi.getTenant(),
        authApi.listMembers().catch(() => ({ members: [] })),
        authApi.listTokens().catch(() => ({ tokens: [] })),
      ]);
      setTenant(tRes.tenant);
      setLicense(tRes.tenant.license ?? null);
      if (tRes.tenant.whiteLabelBrand?.brandName) setBrandName(tRes.tenant.whiteLabelBrand.brandName);
      if (tRes.tenant.whiteLabelBrand?.reportFooter) setReportFooter(tRes.tenant.whiteLabelBrand.reportFooter);
      setMembers(mRes.members);
      setTokens(tokRes.tokens);
      const logs = await ownveroRankApi.listAuditLogs().catch(() => ({ auditLogs: [] }));
      setAuditLogs(logs.auditLogs);
    } catch {
      // ignore if viewer lacks admin permissions
    }
  }

  useEffect(() => {
    void loadAdminData();
  }, []);

  useEffect(() => {
    void loadProjectConnectors();
  }, [activeProjectId]);

  async function handleActivateLicense() {
    if (!licenseKeyInput.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await ownveroRankApi.activateLicense(licenseKeyInput.trim());
      setLicenseKeyInput('');
      setNotice({ status: 'info', text: `Activated offline perpetual ${res.license.tier} license (${res.license.verificationMode ?? 'verified'}).` });
      await loadAdminData();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to activate license key.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleStoreSecret() {
    if (!secretValue.trim()) return;
    setBusy(true);
    setNotice(null);
    const meta = integrations.find((i) => i.provider === selectedProvider);
    try {
      await ownveroRankApi.storeSecret({
        provider: selectedProvider,
        keyName: meta?.keyName ?? 'api_key',
        value: secretValue.trim(),
        projectId: !publishing && workspaceDefault ? undefined : activeProjectId || undefined,
        destination: publishing ? destination.trim() : undefined,
      });
      setSecretValue('');
      setDestination('');
      setNotice({ status: 'info', text: `Encrypted and saved ${selectedProvider} credential in the AES-256-GCM vault.` });
      await onRefreshIntegrations();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to save credential.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleTestIntegration(provider: string) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await ownveroRankApi.testIntegration(provider, undefined, activeProjectId || undefined);
      setNotice({
        status: res.ok || res.status === 'unverified' ? 'info' : 'error',
        text: `${provider}: ${res.message} (${res.latencyMs}ms)`,
      });
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : `Connection test failed for ${provider}.` });
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeSecret(item: IntegrationStatusItem) {
    const { provider, storedKeyName, keyName, projectId } = item;
    const scope = projectId ? 'this project' : 'the entire workspace';
    if (!window.confirm(`Revoke the ${provider} credential for ${scope}?` +
      (projectId ? ' An available workspace default will take effect.' : ''))) return;
    setBusy(true);
    setNotice(null);
    try {
      await ownveroRankApi.revokeSecret(provider, storedKeyName ?? keyName, projectId ?? undefined);
      setNotice({ status: 'info', text: `Revoked encrypted credential for ${provider}.` });
      await onRefreshIntegrations();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : `Unable to revoke ${provider} credential.` });
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateConnector() {
    if (!activeProjectId || !connName.trim() || !connTarget.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const [owner, repo, extra] = connTarget.trim().split('/');
      if (connKind === 'github_pr' && (!owner || !repo || extra !== undefined)) throw new Error('Enter the repository as owner/repository.');
      const config =
        connKind === 'wordpress'
          ? { siteUrl: connTarget.trim() }
          : connKind === 'github_pr'
            ? { owner, repo, baseBranch: 'main', filePath: 'content/ownvero-rank-update.md' }
            : { endpointUrl: connTarget.trim() };
      await ownveroRankApi.createConnector(activeProjectId, { kind: connKind, name: connName.trim(), config });
      setConnName('');
      setConnTarget('');
      setNotice({ status: 'info', text: `Created ${connKind} publishing connector.` });
      await onRefreshAll();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to create connector.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleAddMember() {
    if (!memberEmail.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      await authApi.addMember({
        email: memberEmail.trim(),
        name: memberName.trim() || memberEmail.trim(),
        role: memberRole,
        temporaryPassword: memberPassword.trim() || undefined,
      });
      setMemberEmail('');
      setMemberName('');
      setMemberPassword('');
      setNotice({ status: 'info', text: 'Workspace member added.' });
      await loadAdminData();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to add member.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateToken() {
    if (!tokenName.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await authApi.createToken({ name: tokenName.trim(), role: tokenRole, expiresInDays: 90 });
      setMintedToken(res.token);
      setNotice({ status: 'info', text: res.notice });
      await loadAdminData();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to create API token.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveBranding() {
    setBusy(true);
    setNotice(null);
    try {
      await ownveroRankApi.updateBranding({ brandName, reportFooter });
      setNotice({ status: 'info', text: 'Updated white-label branding for all client and prospect reports.' });
      await loadAdminData();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to save branding.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleExportBackup() {
    setBusy(true);
    try {
      const bundle = await ownveroRankApi.exportBackup();
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ownvero-rank-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice({ status: 'info', text: 'Downloaded an encrypted backup. Keep the original master key separately.' });
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Backup export failed.' });
    } finally {
      setBusy(false);
    }
  }

  const activeProviderMeta = integrations.find((i) => i.provider === selectedProvider);
  const publishing = activeProviderMeta?.category === 'publishing';
  const scopeLabel = (item: IntegrationStatusItem) => item.needsRotation
    ? 'Rotate key' : !item.configured ? 'No key' : item.projectId ? 'Project' : 'Workspace';
  const columns: TableColumn<IntegrationStatusItem>[] = [
    { key: 'name', header: 'Provider', renderCell: item => (
      <Stack direction="vertical" gap={0.5}>
        <Text size="sm" weight="medium">{item.name}</Text>
        <Text size="xsm" color="secondary">
          {compact ? scopeLabel(item) : item.category.replace(/_/g, ' ')}
        </Text>
      </Stack>
    ) },
  ];
  if (!compact) columns.push(
    { key: 'scope', header: 'Credential', renderCell: scopeLabel },
    { key: 'updatedAt', header: 'Saved', renderCell: item => item.updatedAt ?
      new Date(item.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—' },
  );
  if (canManage) columns.push({
    key: 'actions', header: 'Actions', renderCell: item => (
      <Stack direction="horizontal" gap={1.5} wrap="wrap">
        <Button label={item.configured ? 'Replace' : 'Configure'} variant="ghost" size="sm"
          isDisabled={busy} onClick={() => selectProvider(item.provider)} />
        <Button label="Test" variant="secondary" size="sm" isDisabled={busy} onClick={() => void handleTestIntegration(item.provider)} />
        {(item.configured || item.needsRotation) && <Button label="Revoke" variant="ghost" size="sm"
          isDisabled={busy} onClick={() => void handleRevokeSecret(item)} />}
      </Stack>
    ),
  });

  return (
    <Stack direction="vertical" gap={5}>
      <SectionTabs value={tab} onChange={(v) => setTab(v as SettingsTab)} label="Settings tabs" options={[
          { value: 'integrations', label: 'Integration centre' },
          { value: 'connected', label: 'Connected products & OAuth' },
          { value: 'members', label: 'Members & RBAC' },
          { value: 'tokens', label: 'API tokens' },
          { value: 'branding', label: 'White-label & views' },
          { value: 'workspace', label: 'Projects, license & backup' },
        ]} />

      {notice && (
        <Banner
          status={notice.status}
          title={notice.status === 'error' ? 'Settings notice' : 'Settings updated'}
          description={notice.text}
        />
      )}

      {tab === 'connected' && (activeProjectId
        ? <V21IntegrationsPanel key={activeProjectId} projectId={activeProjectId} />
        : <Text size="sm" color="secondary">Select a project to connect search consoles, analytics and sibling products.</Text>)}

      {tab === 'integrations' && (
        <Stack direction="vertical" gap={4}>
          {!canManage ? <Text size="sm" color="secondary">Only workspace owners and admins can change credentials or test connections.</Text> :
          <Grid columns={{ minWidth: 280, max: 2 }} gap={4}>
            <Card padding={4}>
              <Stack direction="vertical" gap={3}>
                <Text type="large" size="base" id="credential-heading" weight="semibold">Encrypted BYOK credential vault</Text>
                <Selector
                  label="Provider"
                  value={selectedProvider}
                  onChange={(v) => { if (typeof v === 'string') selectProvider(v); }}
                  options={integrations.map((i) => ({
                    value: i.provider,
                    label: i.name,
                  }))}
                />
                {publishing ? (
                  <TextInput label={selectedProvider === 'github' ? 'Approved repository' : 'Approved HTTPS destination'}
                    description={'For ' + (projectName ?? 'this project') + ' only. Match the connector destination exactly.'}
                    value={destination} onChange={setDestination} isRequired
                    placeholder={selectedProvider === 'github' ? 'owner/repository' : 'https://example.co.uk'} />
                ) : activeProjectId ? (
                  <Selector label="Credential scope" value={workspaceDefault ? 'workspace' : 'project'}
                    onChange={value => { setWorkspaceDefault(value === 'workspace'); setSecretValue(''); }}
                    options={[
                      { value: 'project', label: projectName ?? 'This project' },
                      { value: 'workspace', label: 'Workspace default for all projects' },
                    ]} />
                ) : <Text size="sm" color="secondary">This credential will be the workspace default.</Text>}
                {activeProviderMeta && (
                  <Text type="supporting" size="xsm" color="secondary">{activeProviderMeta.howTo}</Text>
                )}
                <TextInput
                  label="API key or credential"
                  type="password"
                  value={secretValue}
                  onChange={setSecretValue}
                  placeholder="Encrypted with AES-256-GCM"
                />
                <Button label={busy ? 'Encrypting…' : 'Save credential'} variant="primary" isDisabled={busy || !secretValue.trim() || !activeProviderMeta || (publishing && (!activeProjectId || !destination.trim()))} onClick={() => void handleStoreSecret()} />
              </Stack>
            </Card>

            <Card padding={4}>
              <Stack direction="vertical" gap={3}>
                <Text type="large" size="base" weight="semibold">Publishing connectors</Text>
                <Selector
                  label="Connector type"
                  value={connKind}
                  onChange={(v) => { if (v === 'wordpress' || v === 'github_pr' || v === 'webhook') setConnKind(v); }}
                  options={[
                    { value: 'wordpress', label: 'WordPress REST API (post + live GET verification)' },
                    { value: 'github_pr', label: 'GitHub Pull Request (branch + commit + PR)' },
                    { value: 'webhook', label: 'Authenticated HMAC-SHA256 CMS Webhook' },
                  ]}
                />
                <TextInput label="Connector name" value={connName} onChange={setConnName} placeholder="Production WordPress" />
                <TextInput
                  label={connKind === 'github_pr' ? 'Repository (owner/repo)' : 'Target HTTPS URL'}
                  value={connTarget}
                  onChange={setConnTarget}
                  placeholder={connKind === 'github_pr' ? 'org/marketing-site' : 'https://example.co.uk'}
                />
                <Text size="xsm" color="secondary">Save the matching project credential before publishing. Keep secrets out of URLs.</Text>
                <Button
                  label="Add connector to active project"
                  variant="secondary"
                  isDisabled={busy || !activeProjectId || !connName.trim() || !connTarget.trim()}
                  onClick={() => void handleCreateConnector().then(loadProjectConnectors)}
                />
                {projectConnectors.length > 0 && (
                  <Stack direction="vertical" gap={1.5}>
                    <Divider />
                    <Text type="supporting" size="xsm" weight="semibold">Configured connectors ({projectConnectors.length})</Text>
                    {projectConnectors.map((c) => (
                      <Stack key={c.id} direction="horizontal" justify="between" align="center" gap={2}>
                        <Stack direction="vertical" gap={0}>
                          <Text type="body" size="sm" weight="medium">{c.name}</Text>
                          <Text type="supporting" size="xsm" color="secondary">{c.kind.replace(/_/g, ' ')}</Text>
                        </Stack>
                        <Button
                          label="Disconnect"
                          variant="ghost"
                          size="sm"
                          isDisabled={busy}
                          onClick={() => {
                            setBusy(true);
                            void ownveroRankApi
                              .deleteConnector(activeProjectId, c.id)
                              .then(() => {
                                setNotice({ status: 'info', text: `Disconnected connector "${c.name}".` });
                                return loadProjectConnectors();
                              })
                              .catch((err) => setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to disconnect connector.' }))
                              .finally(() => setBusy(false));
                          }}
                        />
                      </Stack>
                    ))}
                  </Stack>
                )}
              </Stack>
            </Card>
          </Grid>}

          <Card padding={4}>
            <Stack direction="vertical" gap={2}>
              <Text type="large" size="base" weight="semibold">Integrations · {integrations.length}</Text>
              <Text size="sm" color="secondary">A project key takes precedence over a workspace default. Saved keys still need verification.</Text>
              <Table data={integrations} idKey="provider" columns={columns} density="compact" textOverflow="wrap"
                emptyState={<EmptyState title="Integration status unavailable" description="Refresh the workspace to try again." />} />
            </Stack>
          </Card>
        </Stack>
      )}

      {tab === 'members' && !canManage && <Text color="secondary">Ask a workspace admin to manage members or client access.</Text>}
      {tab === 'members' && canManage && (
        <Stack gap={4}>
        <EmergencySuspensionCard isOwner={membershipRole === 'owner'} />
        <ProjectScopedAccessCard projects={projects} members={members} />
        {activeProject && <ClientAccess key={activeProject.id} project={activeProject} />}
        <Grid columns={{ minWidth: 280, max: 2 }} gap={4}>
          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Text type="large" size="base" weight="medium">Add a workspace member</Text>
              <Text color="secondary">Assign a workspace role, or choose Client and assign specific projects above for project-scoped access.</Text>
              <TextInput label="Email address" value={memberEmail} onChange={setMemberEmail} placeholder="analyst@agency.co.uk" />
              <TextInput label="Full name" value={memberName} onChange={setMemberName} placeholder="Alex Morgan" />
              <Selector
                label="Role"
                value={memberRole}
                onChange={(v) => { if (typeof v === 'string') setMemberRole(v); }}
                options={[
                  { value: 'admin', label: 'Admin (manage projects, secrets, members)' },
                  { value: 'editor', label: 'Editor (write content and request approval)' },
                  { value: 'analyst', label: 'Analyst (run research, crawls & reports)' },
                  { value: 'viewer', label: 'Viewer (read-only dashboards & reports)' },
                  { value: 'client', label: 'Client (project-scoped read-only account)' },
                ]}
              />
              <TextInput
                label="Temporary password (12+ chars for new accounts)"
                type="password"
                value={memberPassword}
                onChange={setMemberPassword}
              />
              <Button label="Add member" variant="primary" isDisabled={busy || !memberEmail.trim()} onClick={() => void handleAddMember()} />
            </Stack>
          </Card>

          <Card padding={4}>
            <Stack direction="vertical" gap={2}>
              <Text type="large" size="base" weight="medium">Workspace members ({members.length})</Text>
              <Divider />
              {members.map((m) => (
                <Stack key={m.userId} direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
                  <Stack direction="vertical" gap={0}>
                    <Text type="body" size="sm" weight="semibold">{m.name}</Text>
                    <Text type="supporting" size="xsm" color="secondary">{m.email}</Text>
                  </Stack>
                  <Stack direction="horizontal" gap={1.5} align="center">
                    {m.role === 'owner' ? (
                      <Token label={m.role} size="sm" />
                    ) : (
                      <>
                        <Selector
                          label="Member role"
                          isLabelHidden
                          size="sm"
                          value={m.role}
                          onChange={(nextRole) => {
                            if (typeof nextRole !== 'string' || nextRole === m.role) return;
                            void authApi
                              .updateMemberRole(m.userId, nextRole)
                              .then(() => {
                                setNotice({ status: 'info', text: `Updated ${m.email} role to ${nextRole}.` });
                                return loadAdminData();
                              })
                              .catch((err) => setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to update role.' }));
                          }}
                          options={[
                            { value: 'admin', label: 'Admin' },
                            { value: 'editor', label: 'Editor' },
                            { value: 'analyst', label: 'Analyst' },
                            { value: 'viewer', label: 'Viewer' },
                          ]}
                        />
                        <Button
                          label="Remove"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            void authApi
                              .removeMember(m.userId)
                              .then(loadAdminData)
                              .catch((err) => setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to remove member.' }))
                          }
                        />
                      </>
                    )}
                  </Stack>
                </Stack>
              ))}
            </Stack>
          </Card>
        </Grid>
        </Stack>
      )}

      {tab === 'tokens' && (
        <Grid columns={{ minWidth: 280, max: 2 }} gap={4}>
          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Text type="large" size="base" weight="medium">Create tenant-scoped API token</Text>
              <Text type="supporting" size="sm" color="secondary">
                Use for the Ownvero Rank MCP server (`OWNVERO_RANK_API_TOKEN`), CI pipelines, or headless workers. Tokens are shown once and stored hashed.
              </Text>
              <TextInput label="Token name" value={tokenName} onChange={setTokenName} />
              <Selector
                label="Permission role"
                value={tokenRole}
                onChange={(v) => { if (typeof v === 'string') setTokenRole(v); }}
                options={[
                  { value: 'analyst', label: 'Analyst (read + research)' },
                  { value: 'editor', label: 'Editor (read + research + content)' },
                  { value: 'viewer', label: 'Viewer (read-only)' },
                ]}
              />
              <Button label="Mint API token" variant="primary" isDisabled={busy || !tokenName.trim()} onClick={() => void handleCreateToken()} />
              {mintedToken && (
                <Card padding={3}>
                  <Stack direction="vertical" gap={1}>
                    <Text type="supporting" size="xsm" weight="semibold">Copy now — will not be shown again</Text>
                    <Text type="code" size="xsm">{mintedToken}</Text>
                  </Stack>
                </Card>
              )}
            </Stack>
          </Card>

          <Card padding={4}>
            <Stack direction="vertical" gap={2}>
              <Text type="large" size="base" weight="medium">Issued API tokens ({tokens.length})</Text>
              <Divider />
              {tokens.length === 0 ? (
                <Text type="supporting" size="sm" color="secondary">No API tokens created yet.</Text>
              ) : (
                tokens.map((t) => (
                  <Stack key={t.id} direction="horizontal" justify="between" align="center" gap={2}>
                    <Stack direction="vertical" gap={0}>
                      <Text type="body" size="sm" weight="semibold">{t.name}</Text>
                      <Text type="code" size="xsm" color="secondary">{t.prefix}… · {t.role}</Text>
                    </Stack>
                    {t.revokedAt ? (
                      <Token label="Revoked" size="sm" />
                    ) : (
                      <Button
                        label="Revoke"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          void authApi
                            .revokeToken(t.id)
                            .then(loadAdminData)
                            .catch((err) => setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to revoke token.' }))
                        }
                      />
                    )}
                  </Stack>
                ))
              )}
            </Stack>
          </Card>
        </Grid>
      )}

      {tab === 'branding' && (
        <Grid columns={{ minWidth: 280, max: 2 }} gap={4}>
          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Text type="large" size="base" weight="medium">White-label agency branding</Text>
              {tenant && (
                <Text type="supporting" size="xsm" color="secondary">
                  License tier: {tenant.licenseTier} · Key: {tenant.licenseKeyMasked}
                </Text>
              )}
              <TextInput label="Agency or brand header" value={brandName} onChange={setBrandName} />
              <TextInput label="Report footer disclaimer" value={reportFooter} onChange={setReportFooter} />
              <Button label="Save branding" variant="primary" isDisabled={busy} onClick={() => void handleSaveBranding()} />
            </Stack>
          </Card>

          <Card padding={4}>
            <Stack direction="vertical" gap={2}>
              <Text type="large" size="base" weight="medium">Saved views ({savedViews.length})</Text>
              <Divider />
              {savedViews.length === 0 ? (
                <Text type="supporting" size="sm" color="secondary">Save any section and date-range filter from the top bar to pin it here.</Text>
              ) : (
                savedViews.map((v) => (
                  <Stack key={v.id} direction="horizontal" justify="between" align="center" gap={2}>
                    <Stack direction="vertical" gap={0}>
                      <Text type="body" size="sm" weight="semibold">{v.name}</Text>
                      <Text type="supporting" size="xsm" color="secondary">Section: {v.section}</Text>
                    </Stack>
                    <Button
                      label="Delete"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        void ownveroRankApi
                          .deleteSavedView(v.id)
                          .then(onRefreshSavedViews)
                          .catch((err) => setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to delete saved view.' }))
                      }
                    />
                  </Stack>
                ))
              )}
            </Stack>
          </Card>
        </Grid>
      )}

      {tab === 'workspace' && (
        <Stack direction="vertical" gap={4}>
          <Grid columns={{ minWidth: 280, max: 2 }} gap={4}>
            <Card padding={4}>
              <Stack direction="vertical" gap={3}>
                <Stack direction="horizontal" justify="between" align="center">
                  <Text type="large" size="base" weight="medium">Client projects ({projects.length})</Text>
                  <Button label="Add a website" variant="primary" size="sm" onClick={() => onNavigate('onboarding')} />
                </Stack>
                <Divider />
                {projects.map((p) => (
                  <Stack key={p.id} direction="horizontal" justify="between" align="center" gap={2}>
                    <Stack direction="vertical" gap={0}>
                      <Text type="body" size="sm" weight="semibold">{p.name}</Text>
                      <Text type="code" size="xsm" color="secondary">{p.primaryDomain} · {p.market}</Text>
                    </Stack>
                    <Button
                      label={p.id === activeProjectId ? 'Active' : 'Switch'}
                      variant={p.id === activeProjectId ? 'secondary' : 'ghost'}
                      size="sm"
                      onClick={() => onSelectProject(p.id)}
                    />
                  </Stack>
                ))}
              </Stack>
            </Card>

            <Card padding={4}>
              <Stack direction="vertical" gap={3}>
                <Text type="large" size="base" weight="medium">Perpetual license & customer-owned backup</Text>
                {license && (
                  <Stack direction="vertical" gap={1.5}>
                    <Stack direction="horizontal" gap={1.5} wrap="wrap">
                      <Token label={`Tier: ${license.tier}`} size="sm" />
                      <Token label={license.valid ? 'Offline verified' : 'Invalid key'} size="sm" />
                      <Token label={`Projects: ${projects.length}/${license.maxProjects}`} size="sm" />
                      <Token label={`Members: up to ${license.maxMembers}`} size="sm" />
                    </Stack>
                    <Text type="supporting" size="xsm" color="secondary">
                      {license.reason ?? 'Perpetual offline license verified.'} No vendor phone-home or license lock-out.
                    </Text>
                    {license.costSeparationNotice && (
                      <Text type="supporting" size="xsm" color="secondary">
                        {license.costSeparationNotice}
                      </Text>
                    )}
                  </Stack>
                )}
                <Stack direction="horizontal" gap={2} align="end">
                  <TextInput
                    label="Activate offline perpetual key"
                    value={licenseKeyInput}
                    onChange={setLicenseKeyInput}
                    placeholder="SIG-PERP-V2-AGY-... or SIG-PERP-AGY-..."
                    size="sm"
                  />
                  <Button
                    label="Activate"
                    variant="secondary"
                    size="sm"
                    isDisabled={busy || !licenseKeyInput.trim()}
                    onClick={() => void handleActivateLicense()}
                  />
                </Stack>
                <Divider />
                <Text type="supporting" size="sm" color="secondary">
                  This encrypted project snapshot excludes credentials, accounts and jobs. Keep the original master key separately. Use a PostgreSQL backup for full recovery.
                </Text>
                <Button label={busy ? 'Exporting…' : 'Export encrypted backup'} variant="secondary" isDisabled={busy} onClick={() => void handleExportBackup()} />
              </Stack>
            </Card>
          </Grid>

          <Card padding={4}>
            <Stack direction="vertical" gap={2}>
              <Text type="large" size="base" weight="medium">Security audit trail ({auditLogs.length})</Text>
              <Divider />
              {auditLogs.slice(0, 12).map((log) => (
                <Stack key={log.id} direction="horizontal" justify="between" align="center" gap={2}>
                  <Text type="code" size="xsm">{log.action} · {log.resourceType}:{log.resourceId}</Text>
                  <Text type="supporting" size="xsm" color="secondary">{new Date(log.createdAt).toLocaleString('en-GB')}</Text>
                </Stack>
              ))}
            </Stack>
          </Card>
        </Stack>
      )}
    </Stack>
  );
}
