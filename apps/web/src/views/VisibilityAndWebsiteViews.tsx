import { V21AiEvidencePanel, V21CommercePanel, V21LocalPanel, V21WebsiteDepthPanel } from '../components/V21VisibilityWebsitePanels.js';
import { useNavigation, useMedia, useTab } from '../navigation.js';
import { summarizeVisibilityObservations } from '@ownvero-rank/contracts/statistics';
import { evidenceSource, sources, selectAnswers } from '../evidence.js';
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
  ownveroRankApi,
  type IntegrationStatusItem,
  type OverviewResponse,
} from '../api.js';
import { EngineVisibilityChart, OriginToken, StatMetric } from '../components/RankPrimitives.js';

import { Icon } from '@astryxdesign/core/Icon';
import { Globe, Link2, MessageCircle, Plus, Radio, ThumbsUp } from 'lucide-react';
import { filterEvidence, pct, surface, visibilityEvidence } from '../visibility.js';
import { AnswerEvidence } from '../components/AnswerEvidence.js';
import { VisibilityCapture, type Capture } from '../components/VisibilityCapture.js';
import { AnswerTable, GapPanel, SourceTable } from '../components/VisibilityTables.js';

// ============================================================================
// 3. Visibility. Keep the observation sample independent of table drilldowns.
// ============================================================================
type VisibilityTab = 'monitor' | 'prompts' | 'competitors' | 'citations' | 'evidence' | 'local';
const clearFocus = { answer: '', compare: '', page: '', domain: '', category: '', metric: '' };

export function VisibilitySection({ data, integrations, onRefresh, onNavigate }: {
  data: OverviewResponse;
  integrations: IntegrationStatusItem[];
  onRefresh: () => Promise<void>;
  onNavigate: (section: string) => void;
}) {
  const [tab] = useTab<VisibilityTab>(['monitor', 'prompts', 'competitors', 'citations', 'evidence', 'local']);
  const { route, filter, go } = useNavigation();
  const source = evidenceSource(data, route.filters.source);
  const small = useMedia('(max-width: 52rem)');
  const engine = String(route.filters.engine || 'all');
  const prompt = String(route.filters.prompt || '');
  const [capture, setCapture] = useState<Capture | null>(null);
  const [newPrompt, setNewPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ status: 'info' | 'error'; text: string } | null>(null);
  const sample = useMemo(() => selectAnswers(data, route.range, source), [data, source, route.range]);
  const observations = useMemo(() => sample.filter(a => (engine === 'all' || a.engine === engine) && (!prompt || a.query === prompt)),
    [sample, engine, prompt]);
  const stats = useMemo(() => summarizeVisibilityObservations(observations), [observations]);
  const evidence = useMemo(() => visibilityEvidence(observations, data.project.competitors), [observations, data.project.competitors]);
  const rows = filterEvidence(evidence.rows, route.filters);
  const sequence = rows.map(r => r.answer);
  const selected = sequence.find(o => o.id === route.filters.answer);
  const promptNames = [...new Set([...(data.prompts ?? []).map(p => p.text), ...sample.map(a => a.query)])];
  const surfaces = data.engines.filter(e => !e.engine.endsWith('_organic'));
  const total = observations.length;
  const interval = stats.citationRate;
  const metrics = [
    { name: 'Citation rate', value: pct(interval.successes, total), icon: Link2,
      note: total ? interval.successes + ' of ' + total + ' responses' : 'No responses' },
    { name: 'Brand mentions', value: pct(stats.mentionRate.successes, total), icon: MessageCircle,
      note: total ? stats.mentionRate.successes + ' of ' + total + ' responses' : 'No responses' },
    { name: 'Recommendations', value: pct(stats.recommendationRate.successes, total), icon: ThumbsUp,
      note: total ? stats.recommendationRate.successes + ' of ' + total + ' responses' : 'No responses' },
    { name: 'Owned link share', value: pct(evidence.owned.links, evidence.totalLinks), icon: Globe,
      note: evidence.totalLinks ? evidence.owned.links + ' of ' + evidence.totalLinks + ' citations' : 'No linked URLs' },
  ];
  function collect(mode: Capture['mode'], query = prompt, selectedEngine = engine) {
    if (route.filters.answer) filter({ answer: '', compare: '' });
    setFeedback(null);
    setCapture({ query, mode, engine: surfaces.some(e => e.engine === selectedEngine) ? selectedEngine : mode === 'live' ? 'chatgpt' : 'perplexity' });
  }
  async function savePrompt(text: string, id?: string) {
    if (busy || !text.trim() || (id && !window.confirm('Remove this prompt from the portfolio? Saved answers will remain available.'))) return;
    setBusy(true);
    try {
      if (id) {
        await ownveroRankApi.deletePrompt(data.project.id, id);
        setFeedback({ status: 'info', text: 'Prompt removed from the portfolio.' });
      } else {
        const result = await ownveroRankApi.addPrompt(data.project.id, text.trim());
        setFeedback({ status: 'info', text: result.prompt ? 'Prompt saved. Manage recurring checks in Automation.' : 'The prompt is already in the portfolio.' });
        setNewPrompt('');
      }
      await onRefresh();
    } catch (err) {
      setFeedback({ status: 'error', text: err instanceof Error ? err.message : 'Could not update the portfolio.' });
    } finally { setBusy(false); }
  }
  const showEvidence = (query: string, id: string) => {
    filter({ ...clearFocus, tab: 'monitor', prompt: query.length <= 512 ? query : '', answer: id }, true);
  };
  const tracked = new Map((data.prompts ?? []).map(record => [record.text, record]));
  const [portfolioLimit, setPortfolioLimit] = useState(15);
  const trackedQueries = promptNames.filter(query => (!prompt || prompt === query) && (tracked.has(query) || evidence.prompts.has(query)));
  const hasDrilldown = Boolean(route.filters.domain || route.filters.category || (route.filters.metric && route.filters.metric !== 'all'));

  return <Stack gap={4}>
    <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
      <SectionTabs value={tab} onChange={tab => filter({ ...clearFocus, tab }, true)} label="AI visibility tabs" options={[
        { value: 'monitor', label: 'Answer monitor' },
        { value: 'prompts', label: 'Prompt portfolio' },
        { value: 'competitors', label: 'Competitors' },
        { value: 'citations', label: 'Citation sources' },
        { value: 'evidence', label: 'Facts & surfaces' },
        { value: 'local', label: 'Local listings & reviews' },
      ]} />
      <Stack direction="horizontal" wrap="wrap" gap={2}>
        <Button label="Run live probe" icon={<Icon icon={Radio} size="sm" />} size="sm" variant="secondary" onClick={() => collect('live')} />
        <Button label="Import answer" icon={<Icon icon={Plus} size="sm" />} size="sm" variant="primary" onClick={() => collect('import')} />
      </Stack>
    </Stack>
    <Stack direction="horizontal" align="center" wrap="wrap" gap={2}>
      <Selector label="Evidence source" size="sm" isLabelHidden value={source} options={sources} presentation="adaptive"
        onChange={source => filter({ ...clearFocus, source, prompt: '' }, true)} />
      <Selector label="Surface filter" isLabelHidden size="sm" value={engine} presentation="adaptive"
        onChange={engine => filter({ ...clearFocus, engine }, true)} options={[
          { value: 'all', label: 'All surfaces' }, ...surfaces.map(e => ({ value: e.engine, label: surface(e.engine) })),
        ]} />
      <Stack maxWidth={small ? '100%' : '21rem'}>
        <Selector label="Prompt filter" size="sm" isLabelHidden hasSearch hasClear value={prompt || null} presentation="adaptive"
          placeholder="All prompts" searchPlaceholder="Search prompts" options={promptNames.filter(q => q.length <= 512).map(q => ({ value: q, label: q }))}
          onChange={prompt => filter({ ...clearFocus, prompt }, true)} />
      </Stack>
      <Text size="sm" color="secondary">{total} records · {evidence.prompts.size} prompts · {stats.byEngine.length} surfaces</Text>
      {Boolean(prompt || engine !== 'all' || hasDrilldown) && <Button label="Reset filters" size="sm" variant="ghost"
        onClick={() => filter({ ...clearFocus, engine: '', prompt: '' }, true)} />}
    </Stack>
    {feedback && <Banner status={feedback.status} title={feedback.status === 'error' ? 'Visibility notice' : 'Visibility updated'} description={feedback.text} />}

    {tab !== 'prompts' && <Card padding={small ? 3 : 5}>
      <Grid columns={small ? 2 : 4} gap={4}>
        {metrics.map((m, i) => <Stack key={m.name} gap={1}>
          <Stack direction="horizontal" gap={1.5} align="center">
            <Icon icon={m.icon} size="sm" color={i === 0 ? 'accent' : 'secondary'} />
            <Text size="sm" weight="medium">{m.name}</Text>
          </Stack>
          <Text type="display-2" hasTabularNumbers size={small ? '2xl' : '3xl'} weight="semibold" color={i === 0 ? 'accent' : 'primary'}>{m.value}</Text>
          <Text size="sm" color="secondary" hasTabularNumbers>{m.note}</Text>
        </Stack>)}
      </Grid>
    </Card>}

    {tab === 'monitor' && <>
      {hasDrilldown && <AnswerTable rows={rows} sample={sample} />}
      <Grid columns={{ minWidth: 385, max: 2 }} gap={4}>
        <EngineVisibilityChart data={stats.byEngine} observations={observations} />
        <GapPanel evidence={evidence} sample={sample} />
      </Grid>
      {!!total && <Text color="secondary" size="sm">
        95% Wilson interval for citation rate · {Math.round(interval.low * 100)}–{Math.round(interval.high * 100)}%.{' '}
        {!interval.sufficientSample && 'Small sample. '}Repeated captures count separately and may be correlated.
        {' '}{source === 'demo_seed' ? 'Fictional demo responses.' : source === 'imported' ? 'Pasted answers only.' : 'Includes search captures without an AI block.'}
      </Text>}
      {!hasDrilldown && <AnswerTable rows={rows} sample={sample} />}
    </>}

    {tab === 'prompts' && <>
      <Stack gap={2}>
        <Text as="h2" weight="semibold" size="xl">Prompt portfolio</Text>
        <Text color="secondary" size="sm">{tracked.size} saved prompts · Exact matches in the selected source and period. Saving a prompt does not start a paid schedule.</Text>
        <Grid columns={{ minWidth: 236, max: 2 }} gap={2} align="end">
          <TextInput label="New buyer question" value={newPrompt} onChange={setNewPrompt} placeholder="Enter a prompt to track" />
          <Stack direction="horizontal" gap={2} wrap="wrap">
            <Button label="Add prompt" variant="primary" isDisabled={busy || !newPrompt.trim()} onClick={() => void savePrompt(newPrompt)} />
            <Button label="Review schedules" variant="secondary" onClick={() => go('automation', { tab: 'schedules' })} />
          </Stack>
        </Grid>
      </Stack>
      <Card padding={4}><Stack gap={3}>
        <Text as="h3" size="lg" weight="semibold">Saved and observed prompts</Text>
        {!trackedQueries.length && <EmptyState title="No prompts yet" description="Save a buyer question or import a response to get started." isCompact />}
        {trackedQueries.slice(0, portfolioLimit).map(text => {
          const p = tracked.get(text);
          const group = evidence.prompts.get(text) ?? [];
          const id = group[0]?.answer.id;
          return <Stack key={text} gap={2}>
            <Divider />
            <Stack direction="horizontal" wrap="wrap" justify="between" align="center" gap={2}>
              <Stack gap={1} maxWidth={small ? '100%' : '35rem'}>
                <Text weight="medium" size="base" wordBreak="break-word">{text}</Text>
                <Text size="sm" color="secondary">{p ? 'Saved · ' + p.source : 'Observed'} · {group.length} responses · {group.filter(r => r.answer.cited).length} cited · {group.filter(r => r.gap).length} gaps</Text>
              </Stack>
              <Stack direction="horizontal" gap={1} wrap="wrap">
                {id && <Button label="Inspect" size="sm" onClick={() => showEvidence(text, id)} />}
                <Button label="Import" size="sm" onClick={() => collect('import', text)} />
                <Button label="Probe now" variant="ghost" size="sm" onClick={() => collect('live', text)} />
                <Button label={p ? 'Remove' : 'Save prompt'} variant="ghost" size="sm" isDisabled={busy} onClick={() => void savePrompt(text, p?.id)} />
              </Stack>
            </Stack>
          </Stack>;
        })}
        {trackedQueries.length > portfolioLimit && <Button label="Show more prompts" onClick={() => setPortfolioLimit(portfolioLimit + 15)} />}
      </Stack></Card>
    </>}

    {tab === 'evidence' && <V21AiEvidencePanel projectId={data.project.id} observations={sample} />}
    {tab === 'local' && <V21LocalPanel projectId={data.project.id} business={{ name: data.project.name, website: `https://${data.project.primaryDomain}/` }} />}
    {(tab === 'citations' || tab === 'competitors') && <>
      <SourceTable key={tab} evidence={evidence} publishers={tab === 'competitors'} />
      <Grid columns={{ minWidth: 325, max: 2 }} gap={4}>
        <GapPanel evidence={evidence} sample={sample} />
        <Card padding={5}><Stack gap={3}>
          <Text as="h2" size="lg" weight="semibold">{tab === 'citations' ? 'Brand identity' : 'Tracked rivals'}</Text>
          {tab === 'competitors' ? <>
            {data.project.competitors.map(c => <Stack key={c.name + c.domain} gap={0.5}>
              <Text size="sm" weight="medium">{c.name}</Text>
              <Text size="sm" color="secondary" wordBreak="break-all">{c.domain || 'No domain configured'}</Text>
            </Stack>)}
            {!data.project.competitors.length && <Text size="sm" color="secondary">No competitor domains configured.</Text>}
          </> : <>
            <Text size="sm" color="secondary" wordBreak="break-word">{data.project.brandAliases.join(' · ') || data.project.name}</Text>
            <StatMetric label="Average sentiment" value={total ? stats.avgSentimentScore.toFixed(2) : '—'} comparison="Across selected records, including neutral responses. Scale −1 to +1." />
            <Text size="sm">{evidence.domains.length} distinct cited domains</Text>
          </>}
        </Stack></Card>
      </Grid>
    </>}

    <Stack direction="horizontal" align="center" justify="between" wrap="wrap" gap={2}>
      <Text size="sm" color="secondary">Imported answers stay separate from API and search results. Organic rankings appear in Research.</Text>
      <Button label="Configure AI keys" variant="ghost" size="sm" onClick={() => onNavigate('settings')} />
    </Stack>
    {!capture && <AnswerEvidence answer={selected} sample={sample} sequence={sequence}
      onCapture={(text, engine) => collect('import', text, engine)} />}
    {capture && <VisibilityCapture initial={capture} data={data} integrations={integrations} close={() => setCapture(null)} onSettings={() => onNavigate('settings')}
      onSaved={text => { setCapture(null); setFeedback({ status: 'info', text }); void onRefresh(); }} />}
  </Stack>;
}

// ============================================================================
// 4. WEBSITE SECTION (Multi-Page Crawl, Grouped Issues, Single Audit & Lighthouse, Logs, Commerce)
// ============================================================================
import { AuditEvidence, WebsiteInvestigation } from './WebsiteInvestigation.js';

type WebsiteTab = 'crawl' | 'audits' | 'logs' | 'commerce' | 'rendered' | 'catalogue';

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
  const [tab, setTab] = useTab<WebsiteTab>(['crawl', 'audits', 'logs', 'commerce', 'rendered', 'catalogue']);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ status: 'info' | 'error'; text: string } | null>(null);

  // Crawl state
  const [seedUrl, setSeedUrl] = useState(`https://${data.project.primaryDomain}/`);
  const [maxPages, setMaxPages] = useState('12');

  type CrawlJob = OverviewResponse['jobs'][number];
  const [delay, setDelay] = useState('250');
  const budget = Number(maxPages);
  const validBudget = Number.isInteger(budget) && budget > 0 && budget <= 100_000;
  const minimumMinutes = Math.floor((budget - 1) * Number(delay) / 60_000);
  const [confirmCancel, setConfirmCancel] = useState('');
  const narrow = useMedia('(max-width: 55rem)');
  const { route, filter } = useNavigation();
  const activeAudit = route.filters.audit;
  const setActiveAudit = (audit: string) => filter({ audit }, true);
  const [auditMode, setAuditMode] = useState<'snapshot' | 'live'>('snapshot');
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
  const [lhResult, setLhResult] = useState<Awaited<ReturnType<typeof ownveroRankApi.runLighthouse>>['lighthouse'] | null>(null);
  const [commerceReport, setCommerceReport] = useState<{ score: number; checks: Array<{ code: string; label: string; passed: boolean; evidence: string; recommendation: string }> } | null>(null);

  // Crawler logs state
  const [rawLogs, setRawLogs] = useState(data.project.dataOrigin === 'demo_seed' ? SAMPLE_LOGS : '');
  const [logEvents, setLogEvents] = useState<Awaited<ReturnType<typeof ownveroRankApi.listCrawlerLogs>>['events']>([]);

  useEffect(() => {
    setSeedUrl(`https://${data.project.primaryDomain}/`);
    setAuditUrl(`https://${data.project.primaryDomain}/`);
    void ownveroRankApi.listCrawlerLogs(data.project.id).then((r) => setLogEvents(r.events)).catch(() => undefined);
  }, [data.project.id]);

  function openAudit(url?: string) {
    if (url && !auditHtml.trim()) setAuditUrl(url);
    setAuditMode('snapshot');
    setFeedback(url && auditHtml.trim() && url !== auditUrl
      ? { status: 'info', text: 'Your pasted HTML is still here. Clear it before switching the page URL.' } : null);
    filter({ tab: 'audits', issue: '', audit: '' }, true);
  }

  async function handleRunCrawl() {
    if (!Number.isInteger(Number(maxPages)) || Number(maxPages) < 1 || Number(maxPages) > 25) {
      setFeedback({ status: 'error', text: 'Choose a page limit from 1 to 25.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await ownveroRankApi.runSiteCrawl(data.project.id, {
        seedUrl: seedUrl.trim(),
        maxPages: Number(maxPages) || 12,
      });
      setFeedback({
        status: 'info',
        text: `Crawl finished with ${res.crawl.pagesCrawled} pages and ${res.crawl.totalDefects} recorded findings.`,
      });
      filter({ crawl: res.crawl.id, baseline: '', issue: '', panel: '', change: '', q: '', page: '', focus: '' }, true);
      await onRefresh();
    } catch (err) {
      setFeedback({ status: 'error', text: err instanceof Error ? err.message : 'Site crawl failed.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleRunAudit() {
    if (!auditUrl.trim() || (auditMode === 'snapshot' && !auditHtml.trim())) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await ownveroRankApi.runAudit(data.project.id, {
        url: auditUrl.trim(),
        ...(auditMode === 'snapshot' ? { html: auditHtml } : {}),
      });
      setCommerceReport(res.agentCommerce);
      setActiveAudit(res.audit.id);
      setFeedback({ status: 'info', text: `Readiness ${res.audit.readinessScore}/100 · ${res.audit.defects.length} findings recorded.` });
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
      const res = await ownveroRankApi.runLighthouse(data.project.id, auditUrl.trim(), lhStrategy);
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
      const res = await ownveroRankApi.ingestCrawlerLogs(data.project.id, rawLogs);
      setFeedback({
        status: 'info',
        text: `Ingested ${res.summary.parsedLines} of ${res.summary.totalLines} log lines across ${Object.keys(res.summary.byBot).length} recognised user-agent signatures. Identity is unverified.`,
      });
      const updated = await ownveroRankApi.listCrawlerLogs(data.project.id);
      setLogEvents(updated.events);
    } catch (err) {
      setFeedback({ status: 'error', text: err instanceof Error ? err.message : 'Log ingestion failed.' });
    } finally {
      setBusy(false);
    }
  }

  const auditColumns: TableColumn<AuditRow>[] = [
    { key: 'url', header: 'URL', renderCell: (row) => <Stack gap={0.5}><Text type="code" size="xsm" wordBreak="break-all" maxLines={2}>{row.url}</Text><Text color="secondary" size="xsm">{new Date(row.fetchedAt).toLocaleString('en-GB')}{narrow && ' · ' + row.dataOrigin.replaceAll('_', ' ')}</Text></Stack> },
    { key: 'statusCode', header: 'HTTP', align: 'end', renderCell: (row) => <Text type="body" size="sm" hasTabularNumbers>{row.dataOrigin === 'imported' ? '—' : String(row.statusCode)}</Text> },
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
      <SectionTabs value={tab} onChange={v => filter({ tab: v, issue: '', audit: '' }, true)} label="Website intelligence tabs" options={[
          { value: 'crawl', label: 'Site crawl & grouped issues' },
          { value: 'audits', label: 'Page audits & Lighthouse' },
          { value: 'logs', label: 'AI crawler & referral logs' },
          { value: 'commerce', label: 'Agent commerce' },
          { value: 'rendered', label: 'Rendered crawl & architecture' },
          { value: 'catalogue', label: 'Product catalogue' },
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
              <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
                <Text as="h2" type="large" size="base" weight="semibold">Scheduled and on-demand multi-page site crawl</Text>
                <Button label="Audit pasted HTML" variant="ghost" size="sm" onClick={() => openAudit()} />
              </Stack>
              <Grid columns={{ minWidth: 178, max: 3 }} gap={3}>
                <TextInput label="Seed URL" value={seedUrl} onChange={setSeedUrl} />
                <TextInput label="Max pages (1–100,000)" value={maxPages} onChange={setMaxPages}
                  status={validBudget ? undefined : { type: 'error', message: 'Enter a whole number from 1 to 100,000.' }} />
                <Selector label="Queue request spacing" value={delay} onChange={(v) => { if (v) setDelay(v); }}
                  options={['100', '250', '500', '1000', '2000'].map((n) => ({ value: n, label: `${n} ms` }))} />
              </Grid>
              <Stack direction="horizontal" gap={2} align="center" wrap="wrap">
                <Button label="Queue crawl" variant="primary" isDisabled={busy || !validBudget} onClick={() => void handleQueueAction()} />
                <Button label="Run now" variant="secondary" isDisabled={busy || !validBudget || budget > 25} onClick={() => void handleRunCrawl()} />
                <Text size="xsm" color="secondary">{validBudget && budget > 25
                  ? 'Use the queue for more than 25 pages. Choose a project domain. The worker resumes from the last saved page.'
                  : 'Run now checks up to 25 pages. Both modes respect robots.txt and stay on the seed origin.'}
                  {validBudget && minimumMinutes >= 1 && ' At this spacing, a full queue run takes at least ' + minimumMinutes.toLocaleString('en-GB') + ' min.'}</Text>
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
                          {job.status === 'queued' ? 'Waiting for worker or cron' : `Running · worker turn ${job.attempts}`}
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

          <WebsiteInvestigation data={data} onAudit={openAudit} />
        </Stack>
      )}

      {tab === 'audits' && (
        <Stack direction="vertical" gap={4}>
          <Grid columns={{ minWidth: 280, max: 2 }} gap={4}>
            <Card padding={4}>
              <Stack direction="vertical" gap={3}>
                <Text type="large" size="base" weight="medium">Inspect single URL or pasted HTML</Text>
                <TextInput label="Page URL" value={auditUrl} onChange={setAuditUrl} />
                <SectionTabs label="Page source" value={auditMode} options={[
                  { value: 'snapshot', label: 'Paste HTML' }, { value: 'live', label: 'Fetch live' },
                ]} onChange={v => setAuditMode(v === 'live' ? 'live' : 'snapshot')} />
                {auditMode === 'snapshot' ? <>
                  <TextArea label="HTML snapshot" value={auditHtml} onChange={setAuditHtml} rows={5} />
                  <Text size="sm" color="secondary">Remove private details first. This check saves imported findings without visiting the website.</Text>
                </> : <Text size="sm" color="secondary">Fetch the public URL once. This check does not run page scripts.</Text>}
                <Button label={busy ? 'Auditing…' : auditMode === 'snapshot' ? 'Audit HTML snapshot' : 'Run deterministic page audit'}
                  variant="primary" isDisabled={busy || !auditUrl.trim() || (auditMode === 'snapshot' && !auditHtml.trim())} onClick={() => void handleRunAudit()} />
              </Stack>
            </Card>

            <Card padding={4}>
              <Stack direction="vertical" gap={3}>
                <Text type="large" size="base" weight="medium">Lighthouse & Core Web Vitals (PageSpeed Insights)</Text>
                <Text type="supporting" size="sm" color="secondary">
                  Sends the page URL to Google PageSpeed Insights for a lab test. Requires a configured Google key. Some metrics may be unavailable.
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
              <Text type="large" size="base" weight="medium">Recent page audits · {data.audits.length} of {data.kpis.auditCount}</Text>
              {typeof activeAudit === 'string' && activeAudit && <AuditEvidence id={activeAudit} data={data} onAudit={openAudit} />}
              <Stack isScrollable><Table
                columns={auditColumns.filter(column => !narrow || ['url', 'defects'].includes(column.key))}
                data={data.audits}
                idKey="id"
                density="compact"
                emptyState={<EmptyState title="No pages audited yet" description="Run a site crawl or single-page audit above." />}
              /></Stack>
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
                Paste redacted combined access logs. Signatures and referrers are unverified. Counts group all paths by HTTP status. Repeated imports add new rows.
              </Text>
              <TextArea label="Combined access log lines" value={rawLogs} onChange={setRawLogs} rows={8} />
              <Button label={busy ? 'Ingesting…' : 'Ingest and persist logs'} variant="primary" isDisabled={busy} onClick={() => void handleIngestLogs()} />
            </Stack>
          </Card>

          <Card padding={4}>
            <Stack direction="vertical" gap={3}>
              <Text type="large" size="base" weight="medium">Persisted AI crawler & referral history ({logEvents.length})</Text>
              <Divider />
              {logEvents.length === 0 ? (
                <EmptyState title="No crawler logs ingested yet" description="Paste redacted access logs to review reported user agents and referrers. Identity is unverified." />
              ) : (
                logEvents.slice(0, 14).map((e) => (
                  <Stack key={e.id} direction="horizontal" justify="between" align="center" gap={2}>
                    <Stack direction="vertical" gap={0}>
                      <Text type="body" size="sm" weight="semibold">{e.botName ?? e.aiReferrer ?? e.vendor}</Text>
                      <Text type="supporting" size="xsm" color="secondary">{e.botClass.replace(/_/g, ' ')} · {e.dataOrigin === 'live_observed'
                        ? 'Legacy aggregate · status unknown'
                        : (e.dataOrigin === 'demo_seed' ? 'Demo' : 'Import') + ' · HTTP ' + e.statusCode} · Added {e.ingestedAt.slice(0,10)}</Text>
                    </Stack>
                    <Token label={`${e.hits} hit${e.hits === 1 ? '' : 's'}`} size="sm" />
                  </Stack>
                ))
              )}
            </Stack>
          </Card>
        </Grid>
      )}

      {tab === 'rendered' && <V21WebsiteDepthPanel projectId={data.project.id} crawls={data.crawls ?? []} primaryDomain={data.project.primaryDomain} />}
      {tab === 'catalogue' && <V21CommercePanel projectId={data.project.id} />}
      {tab === 'commerce' && (
        <Card padding={4}>
          <Stack direction="vertical" gap={3}>
            <Text type="large" size="base" weight="medium">Agent commerce & machine-readable offer readiness</Text>
            <Text type="supporting" size="sm" color="secondary">
              Evaluates Offer/Product/Service JSON-LD, transparent pricing units, quotation or checkout clarity, and structured contact endpoints. Paste a page snapshot in Page audits to inspect these checks.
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
