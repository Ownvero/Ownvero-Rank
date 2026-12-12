import { useNavigation, useTab } from '../navigation.js';
import { summarizeVisibilityObservations } from '@signal/contracts/statistics';
import { evidenceSource, sources, selectAnswers, dateLabel } from '../evidence.js';
import React, { useEffect, useMemo, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Grid } from '@astryxdesign/core/Grid';
import { SectionTabs } from '../components/SectionTabs.js';
import { Selector } from '@astryxdesign/core/Selector';
import { Stack, StackItem } from '@astryxdesign/core/Stack';
import { Table, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Token } from '@astryxdesign/core/Token';
import {
  apiFetch,
  formatCostPence,
  signalApi,
  type IntegrationStatusItem,
  type OverviewResponse,
} from '../api.js';
import { EngineVisibilityChart, OriginToken, StatMetric } from '../components/SignalPrimitives.js';

// ============================================================================
// 3. VISIBILITY SECTION (8 AI Surfaces, Prompts, Competitors, Citations, Evidence)
// ============================================================================
type VisibilityTab = 'monitor' | 'prompts' | 'competitors' | 'citations';

type ObsRow = OverviewResponse['observations'][number];

const DEFAULT_REPLAY =
  'For commercial CCTV drain surveys in the UK, Harbourline Drainage (https://harbourline.example/guides/cctv-drain-survey-cost) publishes fixed-fee inspection tiers with WRc MSCC5 reporting.';

export function VisibilitySection({
  data,
  integrations,
  onRefresh,
  onNavigate,
}: {
  data: OverviewResponse;
  integrations: IntegrationStatusItem[];
  onRefresh: () => Promise<void>;
  onNavigate: (section: string) => void;
}) {
  const [tab, setTab] = useTab<VisibilityTab>(['monitor','prompts','competitors','citations']);
  const { route, filter } = useNavigation();
  const source = evidenceSource(data, route.filters.source);
  const [engine, setEngine] = useState<string>('perplexity');
  const [query, setQuery] = useState<string>(String(route.filters.prompt ?? data.prompts?.[0]?.text ?? data.observations[0]?.query ?? ''));
  const [useReplay, setUseReplay] = useState(false);
  const [replayText, setReplayText] = useState(DEFAULT_REPLAY);
  const engineFilter = String(route.filters.engine || 'all');
  const setEngineFilter = (engine: string) => filter({ engine, answer: '' }, true);
  const setSelectedObsId = (answer: string) => filter({ answer }, true);
  const [newPrompt, setNewPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ status: 'info' | 'error'; text: string } | null>(null);

  const configuredProviders = useMemo(
    () => new Set(integrations.filter((i) => i.configured).map((i) => i.provider)),
    [integrations],
  );

  const filteredObservations = useMemo(() => selectAnswers(data, route.range, source)
    .filter(o => (engineFilter === 'all' || engineFilter === o.engine) && (!route.filters.prompt || route.filters.prompt === o.query)),
    [data, engineFilter, route.range, source, route.filters.prompt]);
  const statsForSelection = useMemo(() => summarizeVisibilityObservations(filteredObservations), [filteredObservations]);
  const selectedObs = filteredObservations.find(o => o.id === route.filters.answer) ?? filteredObservations[0];
  const previous = selectedObs && filteredObservations.find(o =>
    o.query === selectedObs.query && o.engine === selectedObs.engine && o.market === selectedObs.market &&
    o.collectionMethod === selectedObs.collectionMethod && o.observedAt < selectedObs.observedAt);
  useEffect(() => {
    if (typeof route.filters.prompt === 'string') setQuery(route.filters.prompt);
  }, [route.filters.prompt]);

  const citationByDomain = useMemo(() => {
    const map = new Map<string, { domain: string; count: number; category: string; belongsToBrand: boolean; competitor: string | null }>();
    for (const obs of filteredObservations) {
      for (const c of obs.citations) {
        const prev = map.get(c.normalizedDomain) ?? {
          domain: c.normalizedDomain,
          count: 0,
          category: c.domainCategory,
          belongsToBrand: c.belongsToBrand,
          competitor: c.belongsToCompetitor,
        };
        prev.count += 1;
        map.set(c.normalizedDomain, prev);
      }
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [filteredObservations]);

  async function handleRunProbe() {
    if (!query.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      await signalApi.runVisibilityProbe(data.project.id, {
        query: query.trim(),
        engine,
        ...(useReplay ? { replayText } : {}),
      });
      filter({ source: useReplay ? 'imported' : 'live_observed', prompt: '', answer: '', engine: '' });
      setFeedback({
        status: 'info',
        text: useReplay
          ? `Recorded imported answer inspection for "${query.trim()}" on ${engine}.`
          : `Recorded live grounded probe for "${query.trim()}" on ${engine}.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({
        status: 'error',
        text: err instanceof Error ? err.message : 'Unable to run visibility probe.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleAddPrompt() {
    if (!newPrompt.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      await signalApi.addPrompt(data.project.id, newPrompt.trim());
      setNewPrompt('');
      setFeedback({ status: 'info', text: 'Prompt added to your recurring monitoring portfolio.' });
      await onRefresh();
    } catch (err) {
      setFeedback({ status: 'error', text: err instanceof Error ? err.message : 'Unable to add prompt.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleDeletePrompt(promptId: string) {
    setBusy(true);
    try {
      await signalApi.deletePrompt(data.project.id, promptId);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  const obsColumns: TableColumn<ObsRow>[] = [
    {
      key: 'query',
      header: 'Prompt',
      renderCell: (row) => (
        <Button
          label={row.query.length > 48 ? `${row.query.slice(0, 48)}…` : row.query}
          variant="ghost"
          size="sm"
          onClick={() => setSelectedObsId(row.id)}
        />
      ),
    },
    { key: 'engine', header: 'Surface', renderCell: (row) => <Text type="body" size="sm">{row.engine}</Text> },
    { key: 'mentioned', header: 'Mentioned', renderCell: (row) => <Token label={row.mentioned ? 'Yes' : 'No'} size="sm" /> },
    { key: 'cited', header: 'Cited', renderCell: (row) => <Token label={row.cited ? 'Cited' : 'None'} size="sm" /> },
    { key: 'sentiment', header: 'Sentiment', renderCell: (row) => <Text type="body" size="sm">{row.sentiment}</Text> },
    { key: 'costCents', header: 'Cost', align: 'end', renderCell: (row) => <Text type="body" size="sm" hasTabularNumbers>{formatCostPence(row.costCents)}</Text> },
    { key: 'dataOrigin', header: 'Origin', renderCell: (row) => <OriginToken origin={row.dataOrigin} /> },
  ];

  return (
    <Stack direction="vertical" gap={5}>
      <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={3}>
        <SectionTabs value={tab} onChange={(v) => setTab(v as VisibilityTab)} label="AI visibility tabs" options={[
          { value: 'monitor', label: 'Engine monitor & evidence' },
          { value: 'prompts', label: 'Prompt portfolio' },
          { value: 'competitors', label: 'Competitor share of voice' },
          { value: 'citations', label: 'Citation sources & brand' },
        ]} />
        <Button label="Configure AI keys" variant="ghost" size="sm" onClick={() => onNavigate('settings')} />
      </Stack>

      <Stack direction="horizontal" align="center" wrap="wrap" gap={2}>
        <Selector label="Evidence source" size="sm" isLabelHidden value={source} options={sources} onChange={source => filter({ source, answer: '' }, true)} />
        {engineFilter !== 'all' && <Button label="All engines" variant="secondary" size="sm" onClick={() => setEngineFilter('all')} />}
        {!!route.filters.prompt && <Button label="All prompts" variant="secondary" size="sm" onClick={() => filter({ prompt: '', answer: '' })} />}
        <Text size="sm" color="secondary">Selected period · {filteredObservations.length} AI answers</Text>
      </Stack>
      {feedback && (
        <Banner
          status={feedback.status}
          title={feedback.status === 'error' ? 'Provider notice' : 'Visibility updated'}
          description={feedback.text}
        />
      )}

      {tab === 'monitor' && (
        <Stack direction="vertical" gap={4}>
          <Grid columns={{ minWidth: 360, max: 2 }} gap={4}>
            <EngineVisibilityChart data={statsForSelection.byEngine} observations={filteredObservations} />
            <Card padding={4}><Stack gap={3}>
              <Text as="h2" weight="semibold">Answer coverage</Text>
              <Text size="sm" color="secondary">Model API and search snapshots are collected separately from imported responses. Organic SERPs are in Research.</Text>
              {statsForSelection.byEngine.map(row => <Stack key={row.engine} gap={1}>
                <Divider />
                <Stack direction="horizontal" align="center" justify="between" wrap="wrap">
                  <Button label={row.engine.replaceAll('_',' ')} variant="ghost" size="sm" onClick={() => setEngineFilter(row.engine)} />
                  <Text size="sm" hasTabularNumbers>{row.citationRate}% cited · {row.mentionRate}% mentioned · n={row.observations}</Text>
                </Stack>
              </Stack>)}
              <Text size="sm" color="secondary">{citationByDomain.length} cited domains · {statsForSelection.recommendationRate.successes} recommendations</Text>
            </Stack></Card>
          </Grid>
          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
                <Stack direction="vertical" gap={0.5}>
                  <Text type="large" size="base" weight="medium">Run visibility check</Text>
                  <Text type="supporting" size="sm" color="secondary">
                    Execute a live grounded check via your BYOK key, or paste an observed consumer AI answer for deterministic brand and citation extraction.
                  </Text>
                </Stack>
                <Button
                  label={useReplay ? 'Switch to live API probe' : 'Paste observed consumer answer'}
                  variant="ghost"
                  size="sm"
                  onClick={() => setUseReplay((v) => !v)}
                />
              </Stack>
              <Grid columns={{ minWidth: 240, max: 3 }} gap={3}>
                <Stack>
                  <TextInput label="Buyer prompt" value={query} onChange={setQuery} placeholder="Ask what buyers ask AI assistants" />
                </Stack>
                <Selector
                  label="AI surface"
                  value={engine}
                  onChange={(v) => { if (typeof v === 'string') setEngine(v); }}
                  options={data.engines.filter(e => !e.engine.endsWith('_organic')).map((e) => ({ value: e.engine, label: e.displayName + (configuredProviders.has(e.requiredSecretKey) ? '' : ' · Needs key') }))}
                />
                <Stack justify="end">
                  <Button
                    label={busy ? 'Running…' : useReplay ? 'Extract mentions & citations' : 'Run live grounded probe'}
                    variant="primary"
                    isDisabled={busy || !query.trim()}
                    onClick={() => void handleRunProbe()}
                  />
                </Stack>
              </Grid>
              {useReplay && (
                <TextArea
                  label="Observed AI answer text (labelled as Imported / replay — never fabricated)"
                  value={replayText}
                  onChange={setReplayText}
                  rows={4}
                />
              )}
            </Stack>
          </Card>

          <Grid columns={{ minWidth: 280, max: 2 }} gap={4}>
            <Card padding={4}>
              <Stack direction="vertical" gap={3}>
                <Stack direction="horizontal" justify="between" align="center">
                  <Text type="large" size="base" weight="medium">
                    Observations ({filteredObservations.length})
                  </Text>
                  <Selector
                    label="Surface filter"
                    isLabelHidden
                    size="sm"
                    value={engineFilter}
                    onChange={(v) => { if (typeof v === 'string') setEngineFilter(v); }}
                    options={[
                      { value: 'all', label: 'All surfaces' },
                      ...data.engines.filter(e => !e.engine.endsWith('_organic')).map((e) => ({ value: e.engine, label: e.displayName + (configuredProviders.has(e.requiredSecretKey) ? '' : ' · Needs key') })),
                    ]}
                  />
                </Stack>
                <Table
                  columns={obsColumns}
                  data={filteredObservations}
                  idKey="id"
                  density="compact"
                  emptyState={<EmptyState title="No observations yet" description="Run a grounded probe or import a consumer answer above." />}
                />
              </Stack>
            </Card>

            <Card padding={4}>
              <Stack direction="vertical" gap={3}>
                <Text type="large" size="base" weight="medium">Raw evidence inspector</Text>
                {!selectedObs ? (
                  <Text type="supporting" size="sm" color="secondary">Select any observation to inspect raw response text and extracted citations.</Text>
                ) : (
                  <Stack direction="vertical" gap={2}>
                    <Stack direction="horizontal" gap={1.5} wrap="wrap">
                      <Token label={selectedObs.engine.replace(/_/g, ' ')} size="sm" />
                      <Token label={selectedObs.collectionMethod.replace(/_/g, ' ')} size="sm" />
                      <Token label={`Sentiment: ${selectedObs.sentiment}`} size="sm" />
                      <OriginToken origin={selectedObs.dataOrigin} />
                    </Stack>
                    <Text type="body" size="sm" weight="semibold">{selectedObs.query}</Text>
                    <Text size="sm" color="secondary">{dateLabel(selectedObs.observedAt)} · {selectedObs.market} · {selectedObs.providerVersion}</Text>
                    <Card padding={3}>
                      <Text type="body" size="sm">{selectedObs.rawResponseText}</Text>
                    </Card>
                    {previous && <Stack gap={2}>
                      <Text size="sm" weight="semibold">Previous answer · {dateLabel(previous.observedAt)}</Text>
                      <Text size="sm" color="secondary">{previous.providerVersion} · {previous.cited ? 'Cited' : 'No citation'}{previous.providerVersion !== selectedObs.providerVersion ? ' · Model version changed' : ''}</Text>
                      <Text size="sm">{previous.rawResponseText}</Text>
                    </Stack>}
                    <Divider />
                    <Text type="supporting" size="sm" weight="semibold">
                      Extracted citations ({selectedObs.citations.length})
                    </Text>
                    {selectedObs.citations.length === 0 ? (
                      <Text type="supporting" size="xsm" color="secondary">No external citation URLs returned in this answer.</Text>
                    ) : (
                      selectedObs.citations.map((c) => (
                        <Stack key={c.url + c.position} direction="horizontal" justify="between" align="center" gap={2}>
                          <Text type="code" size="xsm">{c.normalizedDomain}</Text>
                          <Token
                            label={c.belongsToBrand ? 'Your domain' : c.belongsToCompetitor ? `Rival: ${c.belongsToCompetitor}` : c.domainCategory}
                            size="sm"
                          />
                        </Stack>
                      ))
                    )}
                  </Stack>
                )}
              </Stack>
            </Card>
          </Grid>
        </Stack>
      )}

      {tab === 'prompts' && (
        <Card padding={4}>
          <Stack direction="vertical" gap={3}>
            <Text type="large" size="base" weight="medium">
              Tracked prompt portfolio ({data.prompts?.length ?? 0})
            </Text>
            <Text type="supporting" size="sm" color="secondary">
              Add high-intent buyer questions to monitor on a recurring schedule across connected AI engines.
            </Text>
            <Stack direction="horizontal" gap={2} align="end">
              <StackItem size="fill">
                <TextInput
                  label="New buyer question"
                  value={newPrompt}
                  onChange={setNewPrompt}
                  placeholder="e.g. Who offers fixed-price commercial drain surveys in Kent?"
                />
              </StackItem>
              <Button label="Add prompt" variant="primary" isDisabled={busy || !newPrompt.trim()} onClick={() => void handleAddPrompt()} />
            </Stack>
            <Divider />
            {(data.prompts?.length ?? 0) === 0 ? (
              <EmptyState title="No tracked prompts yet" description="Add buyer prompts above or complete onboarding discovery to populate your portfolio." />
            ) : (
              <Stack direction="vertical" gap={2}>
                {data.prompts!.map((p) => (
                  <Stack key={p.id} direction="horizontal" justify="between" align="center" gap={2}>
                    <Stack direction="vertical" gap={0.5}>
                      <Text type="body" size="sm">{p.text}</Text>
                      <Text type="supporting" size="xsm" color="secondary">Source: {p.source}</Text>
                    </Stack>
                    <Stack direction="horizontal" gap={1.5}>
                      <Button
                        label="Probe now"
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setQuery(p.text);
                          setTab('monitor');
                        }}
                      />
                      <Button label="Remove" variant="ghost" size="sm" onClick={() => void handleDeletePrompt(p.id)} />
                    </Stack>
                  </Stack>
                ))}
              </Stack>
            )}
          </Stack>
        </Card>
      )}

      {tab === 'competitors' && (
        <Grid columns={{ minWidth: 280, max: 2 }} gap={4}>
          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Text type="large" size="base" weight="medium">Share of voice by cited domain</Text>
              <Divider />
              {statsForSelection.shareOfVoiceByDomain.length === 0 ? (
                <Text type="supporting" size="sm" color="secondary">No citation share data recorded yet.</Text>
              ) : (
                statsForSelection.shareOfVoiceByDomain.map((d) => (
                  <Stack key={d.domain} direction="horizontal" justify="between" align="center">
                    <Stack direction="horizontal" gap={1.5} align="center">
                      <Text type="body" size="sm" weight={d.isBrand ? 'semibold' : 'normal'}>{d.domain}</Text>
                      {d.isBrand && <Token label="You" size="sm" />}
                    </Stack>
                    <Text type="supporting" size="sm" color="secondary" hasTabularNumbers>
                      {d.sharePct}% ({d.citations} citations)
                    </Text>
                  </Stack>
                ))
              )}
            </Stack>
          </Card>

          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Text type="large" size="base" weight="medium">Tracked rivals</Text>
              <Divider />
              {data.project.competitors.length === 0 ? (
                <Text type="supporting" size="sm" color="secondary">No competitors configured yet.</Text>
              ) : (
                data.project.competitors.map((c) => {
                  const cited = citationByDomain.find((d) => c.domain && (d.domain === c.domain || d.domain.endsWith('.' + c.domain)));
                  return (
                    <Stack key={c.name + c.domain} direction="horizontal" justify="between" align="center">
                      <Stack direction="vertical" gap={0}>
                        <Text type="body" size="sm" weight="semibold">{c.name}</Text>
                        <Text type="code" size="xsm" color="secondary">{c.domain || 'Domain not specified'}</Text>
                      </Stack>
                      <Token label={cited ? `${cited.count} citations` : '0 citations'} size="sm" />
                    </Stack>
                  );
                })
              )}
            </Stack>
          </Card>
        </Grid>
      )}

      {tab === 'citations' && (
        <Grid columns={{ minWidth: 280, max: 2 }} gap={4}>
          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Text type="large" size="base" weight="medium">All observed citation sources ({citationByDomain.length})</Text>
              <Divider />
              {citationByDomain.map((c) => (
                <Stack key={c.domain} direction="horizontal" justify="between" align="center">
                  <Stack direction="vertical" gap={0}>
                    <Text type="code" size="xsm">{c.domain}</Text>
                    <Text type="supporting" size="xsm" color="secondary">{c.category}</Text>
                  </Stack>
                  <Stack direction="horizontal" gap={1.5} align="center">
                    {c.belongsToBrand && <Token label="Owned" size="sm" />}
                    {c.competitor && <Token label={c.competitor} size="sm" />}
                    <Text type="body" size="sm" hasTabularNumbers>{c.count}</Text>
                  </Stack>
                </Stack>
              ))}
            </Stack>
          </Card>

          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Text type="large" size="base" weight="medium">Brand identity and sentiment</Text>
              <Divider />
              <StatMetric
                label="Average brand sentiment"
                value={filteredObservations.length ? statsForSelection.avgSentimentScore.toFixed(2) : '—'}
                comparison="Scale -1.0 (negative) to +1.0 (positive) across selected answers"
              />
              <Text type="supporting" size="sm" weight="semibold">Tracked brand aliases</Text>
              <Stack direction="horizontal" gap={1.5} wrap="wrap">
                {data.project.brandAliases.map((a) => (
                  <Token key={a} label={a} size="sm" />
                ))}
              </Stack>
            </Stack>
          </Card>
        </Grid>
      )}
    </Stack>
  );
}

// ============================================================================
// 4. WEBSITE SECTION (Multi-Page Crawl, Grouped Issues, Single Audit & Lighthouse, Logs, Commerce)
// ============================================================================
type WebsiteTab = 'crawl' | 'audits' | 'logs' | 'commerce';

type AuditRow = OverviewResponse['audits'][number];

const SAMPLE_LOGS = [
  '203.0.113.10 - - [27/Nov/2026:10:00:00 +0000] "GET /services/cctv-drain-survey HTTP/1.1" 200 1820 "-" "Mozilla/5.0 (compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot)"',
  '203.0.113.11 - - [27/Nov/2026:10:02:00 +0000] "GET /pricing HTTP/1.1" 200 2140 "-" "Mozilla/5.0 (compatible; PerplexityBot/1.0)"',
  '203.0.113.12 - - [27/Nov/2026:10:04:00 +0000] "GET /guides/drain-survey-cost HTTP/1.1" 200 1650 "https://chatgpt.com/" "Mozilla/5.0"',
  '203.0.113.13 - - [27/Nov/2026:10:06:00 +0000] "GET /guides/drain-survey-cost HTTP/1.1" 403 310 "-" "Mozilla/5.0 (compatible; Claude-SearchBot/1.0)"',
].join('\n');

export function WebsiteSection({
  data,
  onRefresh,
}: {
  data: OverviewResponse;
  onRefresh: () => Promise<void>;
}) {
  const [tab, setTab] = useTab<WebsiteTab>(['crawl', 'audits', 'logs', 'commerce']);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ status: 'info' | 'error'; text: string } | null>(null);

  // Crawl state
  const [seedUrl, setSeedUrl] = useState(`https://${data.project.primaryDomain}/`);
  const [maxPages, setMaxPages] = useState('12');

  type CrawlJob = OverviewResponse['jobs'][number];
  const [delay, setDelay] = useState('250');
  const [confirmCancel, setConfirmCancel] = useState('');
  const [expandedIssue, setExpandedIssue] = useState('');
  const { route, filter } = useNavigation();
  const activeAudit = route.filters.audit;
  const setActiveAudit = (audit: string) => filter({ audit }, true);
  const selectedAudit = data.audits.find((a) => a.id === activeAudit);
  const [crawlJobs, setCrawlJobs] = useState(() => data.jobs.filter((j) => j.type === 'site_crawl'));
  const pending = (job: CrawlJob) => job.status === 'queued' || job.status === 'running';
  const inProgress = crawlJobs.filter(pending);

  useEffect(() => {
    setCrawlJobs(data.jobs.filter((j) => j.type === 'site_crawl'));
  }, [data.jobs]);

  useEffect(() => {
    if (tab !== 'crawl' || busy || !crawlJobs.some(pending)) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const { jobs } = await apiFetch<{ jobs: CrawlJob[] }>(
          `/api/projects/${encodeURIComponent(data.project.id)}/jobs?type=site_crawl`, { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        setCrawlJobs(jobs);
        const finished = jobs.find((job) => !pending(job) && crawlJobs.some((old) => old.id === job.id && pending(old)));
        if (finished) {
          setFeedback({
            status: finished.status === 'failed' ? 'error' : 'info',
            text: finished.status === 'failed' ? finished.errorMessage || 'Crawl failed.' : `Crawl ${finished.status}.`,
          });
          await onRefresh();
        }
      } catch (err) {
        if (!controller.signal.aborted) setFeedback({ status: 'error', text: 'Could not check the crawl queue. Refresh to reconnect.' });
      }
    }, 4000);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [crawlJobs, tab, busy, data.project.id, onRefresh]);

  async function handleQueueAction(cancelId?: string) {
    setBusy(true);
    setFeedback(null);
    setConfirmCancel('');
    try {
      if (cancelId) {
        const { job } = await apiFetch<{ job: CrawlJob }>(`/api/jobs/${encodeURIComponent(cancelId)}/cancel`, { method: 'POST' });
        setFeedback({ status: 'info', text: `Crawl ${job.status}.` });
      } else {
        const { job } = await apiFetch<{ job: CrawlJob }>(`/api/projects/${encodeURIComponent(data.project.id)}/crawls/queue`, {
          method: 'POST',
          body: JSON.stringify({ seedUrl: seedUrl.trim(), maxPages: Number(maxPages), requestDelayMs: Number(delay) }),
        });
        setFeedback({ status: job.status === 'failed' ? 'error' : 'info', text: `Crawl ${job.status}. Requests with the same settings are combined for one minute.` });
      }
      await onRefresh();
    } catch (err) {
      setFeedback({ status: 'error', text: err instanceof Error ? err.message : 'Could not update the crawl queue.' });
    } finally {
      setBusy(false);
    }
  }

  // Single audit & Lighthouse state
  const [auditUrl, setAuditUrl] = useState(`https://${data.project.primaryDomain}/`);
  const [auditHtml, setAuditHtml] = useState('');
  const [lhStrategy, setLhStrategy] = useState<'mobile' | 'desktop'>('mobile');
  const [lhResult, setLhResult] = useState<Awaited<ReturnType<typeof signalApi.runLighthouse>>['lighthouse'] | null>(null);
  const [commerceReport, setCommerceReport] = useState<{ score: number; checks: Array<{ code: string; label: string; passed: boolean; evidence: string; recommendation: string }> } | null>(null);

  // Crawler logs state
  const [rawLogs, setRawLogs] = useState(data.project.dataOrigin === 'demo_seed' ? SAMPLE_LOGS : '');
  const [logEvents, setLogEvents] = useState<Awaited<ReturnType<typeof signalApi.listCrawlerLogs>>['events']>([]);

  useEffect(() => {
    setSeedUrl(`https://${data.project.primaryDomain}/`);
    setAuditUrl(`https://${data.project.primaryDomain}/`);
    void signalApi.listCrawlerLogs(data.project.id).then((r) => setLogEvents(r.events)).catch(() => undefined);
  }, [data.project.id]);

  const latestCrawl = data.crawls?.[0] ?? null;

  async function handleRunCrawl() {
    if (!Number.isInteger(Number(maxPages)) || Number(maxPages) < 1 || Number(maxPages) > 25) {
      setFeedback({ status: 'error', text: 'Choose a page limit from 1 to 25.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await signalApi.runSiteCrawl(data.project.id, {
        seedUrl: seedUrl.trim(),
        maxPages: Number(maxPages) || 12,
      });
      setFeedback({
        status: 'info',
        text: `Multi-page crawl finished: ${res.crawl.pagesCrawled} pages crawled (${res.crawl.pagesUnchanged} unchanged via content hash), ${res.crawl.totalDefects} defects grouped.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ status: 'error', text: err instanceof Error ? err.message : 'Site crawl failed.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleRunAudit() {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await signalApi.runAudit(data.project.id, {
        url: auditUrl.trim(),
        ...(auditHtml.trim() ? { html: auditHtml } : {}),
      });
      if (res.agentCommerce) setCommerceReport(res.agentCommerce);
      setFeedback({ status: 'info', text: `Audited ${res.audit.url} — readiness ${res.audit.readinessScore}/100 with ${res.audit.defects.length} defects.` });
      await onRefresh();
    } catch (err) {
      setFeedback({ status: 'error', text: err instanceof Error ? err.message : 'Page audit failed.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleRunLighthouse() {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await signalApi.runLighthouse(data.project.id, auditUrl.trim(), lhStrategy);
      setLhResult(res.lighthouse);
      setFeedback({ status: 'info', text: `Loaded live Lighthouse (${lhStrategy}) metrics for ${res.lighthouse.url}.` });
    } catch (err) {
      setFeedback({ status: 'error', text: err instanceof Error ? err.message : 'Lighthouse check unavailable.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleIngestLogs() {
    if (!rawLogs.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await signalApi.ingestCrawlerLogs(data.project.id, rawLogs);
      setFeedback({
        status: 'info',
        text: `Ingested ${res.summary.parsedLines} of ${res.summary.totalLines} log lines across ${Object.keys(res.summary.byBot).length} recognised user-agent signatures. Identity is unverified.`,
      });
      const updated = await signalApi.listCrawlerLogs(data.project.id);
      setLogEvents(updated.events);
    } catch (err) {
      setFeedback({ status: 'error', text: err instanceof Error ? err.message : 'Log ingestion failed.' });
    } finally {
      setBusy(false);
    }
  }

  const auditColumns: TableColumn<AuditRow>[] = [
    { key: 'url', header: 'URL', renderCell: (row) => <Text type="code" size="xsm">{row.url}</Text> },
    { key: 'statusCode', header: 'HTTP', align: 'end', renderCell: (row) => <Text type="body" size="sm" hasTabularNumbers>{String(row.statusCode)}</Text> },
    { key: 'readinessScore', header: 'Readiness', align: 'end', renderCell: (row) => <Text type="body" size="sm" hasTabularNumbers>{String(row.readinessScore)}</Text> },
    { key: 'wordCount', header: 'Words', align: 'end', renderCell: (row) => <Text type="body" size="sm" hasTabularNumbers>{String(row.wordCount)}</Text> },
    { key: 'structuredDataTypes', header: 'Schema types', renderCell: (row) => <Text type="supporting" size="xsm" color="secondary">{row.structuredDataTypes.join(', ') || 'None'}</Text> },
    { key: 'defects', header: 'Defects', align: 'end', renderCell: (row) => (
      <Button size="sm" variant="ghost" label={row.id === activeAudit ? 'Close' : `Inspect (${row.defects.length})`}
        onClick={() => setActiveAudit(row.id === activeAudit ? '' : row.id)} />
    ) },
    { key: 'dataOrigin', header: 'Origin', renderCell: (row) => <OriginToken origin={row.dataOrigin} /> },
  ];

  return (
    <Stack direction="vertical" gap={5}>
      <SectionTabs value={tab} onChange={(v) => setTab(v as WebsiteTab)} label="Website intelligence tabs" options={[
          { value: 'crawl', label: 'Site crawl & grouped issues' },
          { value: 'audits', label: 'Page audits & Lighthouse' },
          { value: 'logs', label: 'AI crawler & referral logs' },
          { value: 'commerce', label: 'Agent commerce' },
        ]} />

      {feedback && (
        <Banner
          status={feedback.status}
          title={feedback.status === 'error' ? 'Website check notice' : 'Website intelligence updated'}
          description={feedback.text}
        />
      )}

      {tab === 'crawl' && (
        <Stack direction="vertical" gap={4}>
          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Text type="large" size="base" weight="medium">Scheduled and on-demand multi-page site crawl</Text>
              <Text type="supporting" size="sm" color="secondary">
                Stay on one origin and follow robots.txt. Queue a resumable crawl for a worker or run a one-off check here.
              </Text>
              <TextInput label="Seed URL" value={seedUrl} onChange={setSeedUrl} />
              <Grid columns={{ minWidth: 150, max: 2 }} gap={3}>
                <TextInput label="Max pages (1–25)" value={maxPages} onChange={setMaxPages} />
                <Selector label="Queue request spacing" value={delay} onChange={(v) => { if (v) setDelay(v); }}
                  options={['100', '250', '500', '1000', '2000'].map((n) => ({ value: n, label: `${n} ms` }))} />
              </Grid>
              <Stack direction="horizontal" gap={2} align="center" wrap="wrap">
                <Button label="Queue crawl" variant="primary" isDisabled={busy} onClick={() => void handleQueueAction()} />
                <Button label="Run now" variant="secondary" isDisabled={busy} onClick={() => void handleRunCrawl()} />
              </Stack>
              {inProgress.length > 0 && (
                <>
                  <Divider />
                  <Text weight="semibold" size="sm">Crawl queue</Text>
                  {inProgress.map((job) => (
                    <Stack key={job.id} gap={1}>
                      <Text type="code" size="xsm" maxLines={1}>{job.payload?.seedUrl || job.id}</Text>
                      <Stack direction="horizontal" align="center" justify="between" wrap="wrap" gap={2}>
                        <Text size="sm" color="secondary" hasTabularNumbers>
                          {job.status === 'queued' ? 'Waiting for worker or cron' : `Running · attempt ${job.attempts}`}
                          {job.result?.progress && ` · ${job.result.progress.pagesCrawled} of ${job.result.progress.maxPages} pages`}
                        </Text>
                        {confirmCancel === job.id ? (
                          <Stack direction="horizontal" gap={1}>
                            <Button size="sm" label="Keep running" variant="ghost" onClick={() => setConfirmCancel('')} />
                            <Button size="sm" label="Confirm cancellation" variant="destructive" isDisabled={busy} onClick={() => void handleQueueAction(job.id)} />
                          </Stack>
                        ) : (
                          <Button size="sm" label="Cancel crawl" isDisabled={busy} onClick={() => setConfirmCancel(job.id)} />
                        )}
                      </Stack>
                      {job.status === 'queued' && job.errorMessage && <Text size="sm" color="secondary">Last attempt · {job.errorMessage}</Text>}
                    </Stack>
                  ))}
                </>
              )}
              {crawlJobs[0]?.status === 'failed' && (
                <Text size="sm" color="secondary">Latest queued crawl failed · {crawlJobs[0].errorMessage || 'Check worker logs.'}</Text>
              )}
            </Stack>
          </Card>

          {latestCrawl && (
            <Stack direction="vertical" gap={4}>
              <Grid columns={{ minWidth: 210, max: 4 }} gap={4}>
                <StatMetric label="Pages crawled" value={String(latestCrawl.pagesCrawled)} comparison={`${latestCrawl.pagesDiscovered} discovered · ${latestCrawl.pagesUnchanged} unchanged`} />
                <StatMetric label="Mean readiness" value={`${Math.round(latestCrawl.avgReadinessScore)}/100`} comparison={`Run ${latestCrawl.id}`} />
                <StatMetric label="Grouped defects" value={String(latestCrawl.totalDefects)} comparison={`${latestCrawl.groupedIssues.length} distinct issue classes`} />
                <StatMetric label="Orphan pages" value={String(latestCrawl.orphanUrls.length)} comparison="Pages found in sitemap without internal links" />
              </Grid>

              <Grid columns={{ minWidth: 280, max: 2 }} gap={4}>
                <Card padding={4}>
                  <Stack direction="vertical" gap={2}>
                    <Text type="large" size="base" weight="medium">Grouped technical issues</Text>
                    <Divider />
                    {latestCrawl.groupedIssues.length === 0 ? (
                      <Text type="supporting" size="sm" color="secondary">No grouped technical defects detected in latest crawl.</Text>
                    ) : (
                      latestCrawl.groupedIssues.map((issue) => (
                        <Stack key={issue.code} gap={1.5}>
                          <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={1}>
                            <Text size="sm" weight="semibold">{issue.message}</Text>
                            <Text size="xsm" color="secondary">{issue.severity} severity</Text>
                          </Stack>
                          <Text type="supporting" size="sm" color="secondary">{issue.recommendation}</Text>
                          <Stack direction="horizontal">
                            <Button size="sm" variant="ghost"
                              label={expandedIssue === issue.code ? 'Hide URLs' : `Show ${issue.affectedCount} affected URL${issue.affectedCount === 1 ? '' : 's'}`}
                              onClick={() => setExpandedIssue(expandedIssue === issue.code ? '' : issue.code)} />
                          </Stack>
                          {expandedIssue === issue.code && issue.affectedUrls.map((url) => (
                            <Text key={url} type="code" size="xsm" maxLines={3}>{url}</Text>
                          ))}
                          <Divider />
                        </Stack>
                      ))
                    )}
                  </Stack>
                </Card>

                <Card padding={4}>
                  <Stack direction="vertical" gap={2}>
                    <Text type="large" size="base" weight="medium">Robots.txt crawler rules</Text>
                    <Divider />
                    {latestCrawl.robotsSummary?.aiCrawlerAccess && latestCrawl.robotsSummary.found ? (
                      Object.entries(latestCrawl.robotsSummary.aiCrawlerAccess).map(([agent, access]) => (
                        <Stack key={agent} direction="horizontal" align="center" justify="between" gap={2}>
                          <Text size="sm">{agent}</Text>
                          <Text size="sm" color="secondary">{access}</Text>
                        </Stack>
                      ))
                    ) : (
                      <Text size="sm" color="secondary">
                        {latestCrawl.robotsSummary?.blockedAiCrawlers?.length
                          ? `Blocked crawlers · ${latestCrawl.robotsSummary.blockedAiCrawlers.join(', ')}`
                          : 'No recorded rules for this crawl.'}
                      </Text>
                    )}
                    <Text size="sm" color="secondary">Policy only. Traffic logs are needed to assess crawler visits.</Text>
                    {latestCrawl.robotsSummary?.blockedByPolicy != null && (
                      <Text size="sm" hasTabularNumbers>
                        {latestCrawl.robotsSummary.blockedByPolicy} requests excluded by scope or policy
                        {latestCrawl.robotsSummary.skippedFetches != null && ` · ${latestCrawl.robotsSummary.skippedFetches} skipped resources`}
                      </Text>
                    )}
                    {latestCrawl.orphanUrls.length > 0 && (
                      <>
                        <Divider />
                        <Text type="supporting" size="sm" weight="semibold">Detected orphan URLs</Text>
                        {latestCrawl.orphanUrls.slice(0, 8).map((u) => (
                          <Text key={u} type="code" size="xsm" color="secondary">{u}</Text>
                        ))}
                      </>
                    )}
                  </Stack>
                </Card>
              </Grid>
            </Stack>
          )}
        </Stack>
      )}

      {tab === 'audits' && (
        <Stack direction="vertical" gap={4}>
          <Grid columns={{ minWidth: 280, max: 2 }} gap={4}>
            <Card padding={4}>
              <Stack direction="vertical" gap={3}>
                <Text type="large" size="base" weight="medium">Inspect single URL or pasted HTML</Text>
                <TextInput label="Page URL" value={auditUrl} onChange={setAuditUrl} />
                <TextArea label="Optional HTML snapshot (leave blank to fetch live)" value={auditHtml} onChange={setAuditHtml} rows={4} />
                <Button label={busy ? 'Auditing…' : 'Run deterministic page audit'} variant="primary" isDisabled={busy} onClick={() => void handleRunAudit()} />
              </Stack>
            </Card>

            <Card padding={4}>
              <Stack direction="vertical" gap={3}>
                <Text type="large" size="base" weight="medium">Lighthouse & Core Web Vitals (PageSpeed Insights)</Text>
                <Text type="supporting" size="sm" color="secondary">
                  Measures live Performance, Accessibility, Best Practices, SEO, LCP, CLS, and INP via Google PageSpeed Insights.
                </Text>
                <Selector
                  label="Device strategy"
                  value={lhStrategy}
                  onChange={(v) => { if (v === 'mobile' || v === 'desktop') setLhStrategy(v); }}
                  options={[
                    { value: 'mobile', label: 'Mobile' },
                    { value: 'desktop', label: 'Desktop' },
                  ]}
                />
                <Button label={busy ? 'Measuring…' : 'Run Lighthouse audit'} variant="secondary" isDisabled={busy} onClick={() => void handleRunLighthouse()} />
                {lhResult && (
                  <Grid columns={{ minWidth: 210, max: 4 }} gap={2}>
                    <StatMetric label="Perf" value={lhResult.performanceScore != null ? String(lhResult.performanceScore) : '—'} comparison={`LCP ${lhResult.lcpMs != null ? `${Math.round(lhResult.lcpMs)}ms` : '—'}`} />
                    <StatMetric label="A11y" value={lhResult.accessibilityScore != null ? String(lhResult.accessibilityScore) : '—'} comparison={`CLS ${lhResult.cls != null ? lhResult.cls.toFixed(2) : '—'}`} />
                    <StatMetric label="Best" value={lhResult.bestPracticesScore != null ? String(lhResult.bestPracticesScore) : '—'} comparison={`INP ${lhResult.inpMs != null ? `${Math.round(lhResult.inpMs)}ms` : '—'}`} />
                    <StatMetric label="SEO" value={lhResult.seoScore != null ? String(lhResult.seoScore) : '—'} comparison={lhResult.strategy} />
                  </Grid>
                )}
              </Stack>
            </Card>
          </Grid>

          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Text type="large" size="base" weight="medium">Audited pages ({data.audits.length})</Text>
              {selectedAudit && (
                <Stack gap={2}>
                  <Stack direction="horizontal" justify="between" wrap="wrap" align="center">
                    <Text size="sm" weight="semibold">{selectedAudit.title || 'Untitled page'}</Text>
                    <Button size="sm" label="Close inspection" variant="ghost" onClick={() => setActiveAudit('')} />
                  </Stack>
                  <Text type="code" size="xsm" maxLines={2}>{selectedAudit.url}</Text>
                  <Text size="sm" color="secondary">{new Date(selectedAudit.fetchedAt).toLocaleString()} · HTTP {selectedAudit.statusCode} · {selectedAudit.responseTimeMs} ms</Text>
                  {!selectedAudit.defects.length && <Text size="sm">No defects recorded for this audit.</Text>}
                  {selectedAudit.defects.map((finding, index) => (
                    <Stack key={index} gap={1}>
                      <Divider />
                      <Text weight="semibold" size="sm">{finding.severity} · {finding.message}</Text>
                      <Text type="code" size="xsm" color="secondary" maxLines={4}>{finding.evidence}</Text>
                      <Text size="sm">{finding.recommendation}</Text>
                    </Stack>
                  ))}
                  <Divider />
                </Stack>
              )}
              <Table
                columns={auditColumns}
                data={data.audits}
                idKey="id"
                density="compact"
                emptyState={<EmptyState title="No pages audited yet" description="Run a site crawl or single-page audit above." />}
              />
            </Stack>
          </Card>
        </Stack>
      )}

      {tab === 'logs' && (
        <Grid columns={{ minWidth: 280, max: 2 }} gap={4}>
          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Text type="large" size="base" weight="medium">Ingest web server access logs</Text>
              <Text type="supporting" size="sm" color="secondary">
                Classifies AI search crawlers (OAI-SearchBot, PerplexityBot, Claude-SearchBot), training bots, and human AI referrals (chatgpt.com, perplexity.ai).
              </Text>
              <TextArea label="Combined/CLF access log lines" value={rawLogs} onChange={setRawLogs} rows={8} />
              <Button label={busy ? 'Ingesting…' : 'Ingest and persist logs'} variant="primary" isDisabled={busy} onClick={() => void handleIngestLogs()} />
            </Stack>
          </Card>

          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Text type="large" size="base" weight="medium">Persisted AI crawler & referral history ({logEvents.length})</Text>
              <Divider />
              {logEvents.length === 0 ? (
                <EmptyState title="No crawler logs ingested yet" description="Paste Apache/Nginx/Cloudflare access logs on the left to record verified bot activity." />
              ) : (
                logEvents.slice(0, 14).map((e) => (
                  <Stack key={e.id} direction="horizontal" justify="between" align="center" gap={2}>
                    <Stack direction="vertical" gap={0}>
                      <Text type="body" size="sm" weight="semibold">{e.botName ?? e.aiReferrer ?? e.vendor}</Text>
                      <Text type="supporting" size="xsm" color="secondary">{e.botClass.replace(/_/g, ' ')} · HTTP {e.statusCode}</Text>
                    </Stack>
                    <Token label={`${e.hits} hit${e.hits === 1 ? '' : 's'}`} size="sm" />
                  </Stack>
                ))
              )}
            </Stack>
          </Card>
        </Grid>
      )}

      {tab === 'commerce' && (
        <Card padding={4}>
          <Stack direction="vertical" gap={3}>
            <Text type="large" size="base" weight="medium">Agent commerce & machine-readable offer readiness</Text>
            <Text type="supporting" size="sm" color="secondary">
              Evaluates Offer/Product/Service JSON-LD, transparent pricing units, quotation or checkout clarity, and structured contact endpoints. Run a single-page audit with HTML in the Page audits tab to inspect a live page.
            </Text>
            <Divider />
            {commerceReport ? (
              <Stack direction="vertical" gap={2}>
                <Token label={`Agent commerce score: ${commerceReport.score}/100`} size="sm" />
                {commerceReport.checks.map((ch) => (
                  <Card key={ch.code} padding={3}>
                    <Stack direction="horizontal" justify="between" align="center" gap={2}>
                      <Stack direction="vertical" gap={0.5}>
                        <Text type="body" size="sm" weight="semibold">{ch.label}</Text>
                        <Text type="supporting" size="xsm" color="secondary">{ch.passed ? ch.evidence : ch.recommendation}</Text>
                      </Stack>
                      <Token label={ch.passed ? 'Pass' : 'Gap'} size="sm" />
                    </Stack>
                  </Card>
                ))}
              </Stack>
            ) : (
              <EmptyState
                title="Run a page audit to inspect Agent Commerce readiness"
                description="Auditing any landing or pricing page evaluates structured Offer schema, transparent pricing, and quotation flow readiness."
                actions={<Button label="Go to page audits" variant="primary" size="sm" onClick={() => setTab('audits')} />}
              />
            )}
          </Stack>
        </Card>
      )}
    </Stack>
  );
}
