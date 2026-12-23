import { useEffect, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { Drawer } from '@astryxdesign/core/Drawer';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Grid } from '@astryxdesign/core/Grid';
import { Selector } from '@astryxdesign/core/Selector';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { Stack, StackItem } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { ArrowUpRight, ArrowRight, X, Activity, Globe, CircleDollarSign, MessageCircle, Clock3 } from 'lucide-react';
import type { PeriodMetrics, Portfolio, WindowKey } from '@ownvero-rank/contracts';
import { wilsonConfidenceInterval } from '@ownvero-rank/contracts/statistics';
import { apiFetch, ownveroRankApi, type ProjectRecord, type OverviewResponse } from '../api.js';
import { PageHighlights } from './Pages.js';
import { V21OverviewPanels } from '../components/V21OverviewPanels.js';
import { SearchPortfolio } from '../components/SearchPortfolio.js';
import { PerformancePulse } from '../components/PerformancePulse.js';
import { PageReviewEvidence } from '../components/PageReviewEvidence.js';
import { ownerOf, worklist } from '../worklist.js';
import { KnowledgeGraphPanel, OriginToken } from '../components/RankPrimitives.js';
import { useNavigation, useMedia } from '../navigation.js';
import { dateLabel, selectAnswers, money, percentage, evidenceSource, sources } from '../evidence.js';

type Opportunity = OverviewResponse['opportunities'][number];
function assignment(opp: Opportunity, viewer: { id: string; name: string }) {
  const ref = ownerOf(opp);
  return ref ? 'Assigned · ' + (ref === viewer.id ? viewer.name : ref) : 'Unassigned';
}
const pct = (n: number | null) => n == null ? '—' : n + '%';
const citation = (p: PeriodMetrics) => percentage(p.citations, p.observations);
const mention = (p: PeriodMetrics) => percentage(p.mentions, p.observations);
function change(current: number | null, previous: number | null | undefined, unit = ' pp') {
  if (current == null || previous == null) return 'No comparison';
  const diff = Math.round((current - previous) * 10) / 10;
  return (diff > 0 ? '+' : '') + diff + unit + ' vs prior';
}

export function OverviewSection({ viewer, data, dateRange, projects, onDraftOpportunity, onRefresh }: {
  viewer: { id: string; name: string };
  data: OverviewResponse;
  dateRange: WindowKey;
  projects: ProjectRecord[];
  onNavigate: (section: string) => void;
  onDraftOpportunity: (opp: Opportunity) => void;
  onRefresh: () => Promise<void>;
}) {
  const small = useMedia('(max-width: 38rem)');
  const { go, route, filter } = useNavigation();
  const [result, setResult] = useState<{ key: string; portfolio: Portfolio }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const source = evidenceSource(data, route.filters.source);
  const comparing = route.filters.panel === 'portfolio';
  const kpiPanel = route.filters.panel === 'kpi';
  const organic = comparing && route.filters.layout === 'organic';
  const focus = data.opportunities.find(o => o.id === route.filters.opportunity);
  const key = dateRange + (comparing ? 'auto' : source);
  useEffect(() => {
    const abort = new AbortController();
    setError('');
    apiFetch<Portfolio>('/api/portfolio?range=' + dateRange + (comparing ? '' : '&source=' + source), { signal: abort.signal })
      .then(portfolio => { if (!abort.signal.aborted) setResult({ key, portfolio }); })
      .catch(err => { if (!abort.signal.aborted) setError(err.message); });
    return () => abort.abort();
  }, [data, key]);

  async function generate() {
    setBusy(true); setError(''); setNotice('');
    try {
      const { generated } = await ownveroRankApi.generateOpportunities(data.project.id);
      setNotice(`Updated priorities from project evidence · ${generated.length} generated`);
      await onRefresh();
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to generate opportunities'); }
    finally { setBusy(false); }
  }

  const portfolio = result?.key === key ? result.portfolio : undefined;
  const row = portfolio?.projects.find(p => p.projectId === data.project.id);
  const current = row?.current;
  const previous = row?.previous;
  const answers = selectAnswers(data, dateRange, source, portfolio ? Date.parse(portfolio.asOf) : Date.now());
  const wide = useMedia('(min-width: 74rem)');
  const interval = current && wilsonConfidenceInterval(current.citations, current.observations);
  const priorities = worklist(data.opportunities, viewer.id, {priorityState:'active'});
  const metricItems = current && interval ? [
    { label: 'AI citation rate', icon: Activity, value: pct(citation(current)),
      note: current.observations ? `${current.citations} of ${current.observations} answers · 95% CI ${Math.round(interval.low*100)}–${Math.round(interval.high*100)}%` : 'No answers',
      delta: change(citation(current), previous && citation(previous)), open: () => go('visibility', { source }) },
    { label: 'Brand mention rate', icon: MessageCircle, value: pct(mention(current)),
      note: `${current.mentions} mentions · ${current.recommendations} recommendations`,
      delta: change(mention(current), previous && mention(previous)), open: () => go('visibility', { source, tab: 'competitors' }) },
    { label: 'Website readiness', icon: Globe, value: current.readiness == null ? '—' : current.readiness + '/100',
      note: current.pages ? `Latest audit of ${current.pages} ${current.pages===1?'URL':'URLs'}` : 'No audits', delta: change(current.readiness, previous?.readiness ?? null, ' pts'),
      open: () => go('website', { tab: 'audits' }) },
    { label: 'Conversion value', icon: CircleDollarSign, value: current.events ? money(current.conversionValue, data.project.currency) : '—',
      note: `${current.conversions} conversions · ${current.events} total events`, delta: previous?.events && current.events
        ? money(current.conversionValue - previous.conversionValue, data.project.currency) + ' vs prior' : 'No comparison',
      open: () => go('reports') },
  ] : [];
  const clipped = data.kpis.keywordCount > data.keywords.length || data.kpis.auditCount > data.audits.length;
  return <Stack gap={4}>
    <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={3}>
      <Stack gap={1}>
        <Text as="h2" size={small?"xl":"2xl"} weight="semibold">{comparing ? 'Project portfolio' : data.project.name}</Text>
        <Stack direction="horizontal" gap={1.5} align="center" wrap="wrap">
          <Icon icon={Clock3} size="xsm" color="secondary" />
          <Text size="sm" color="secondary">{organic ? 'Google Search Console · imported evidence' : comparing ? 'Live observations or labelled demo records per project'
            : current?.lastEvidence ? 'Latest evidence ' + dateLabel(current.lastEvidence) : portfolio ? 'No evidence in this period' : 'Loading evidence…'}</Text>
          {!comparing && source === 'demo_seed' && <Text size="sm" color="accent" weight="medium">Fictional workspace data</Text>}
        </Stack>
      </Stack>
      <Stack direction="horizontal" gap={2} wrap="wrap">
        {comparing && <Button label={organic ? 'Project summary' : 'Organic search'} size="sm" variant="secondary"
          onClick={() => filter({ layout: organic ? '' : 'organic' }, true)} />}
        {!comparing && <Selector label="Evidence source" isLabelHidden size="sm" options={sources} value={source}
          onChange={v => filter({ source: v }, true)} />}
        {!comparing && <Button label={kpiPanel ? 'Hide KPI boards' : 'KPI boards & margins'} size="sm" variant="secondary"
          onClick={() => filter({ panel: kpiPanel ? '' : 'kpi' }, true)} />}
        <Button label={comparing ? 'Back to project' : 'Compare projects'} size="sm" variant="secondary"
          onClick={() => filter({ panel: comparing ? '' : 'portfolio', layout: '', q: '', sort: '', chart: '' }, true)} />
        <Button label="Add a website" size="sm" variant="primary" onClick={() => go('onboarding')} />
      </Stack>
    </Stack>
    {error && <Banner status="error" title="Update failed" description={error} />}
    {kpiPanel && <V21OverviewPanels projectId={data.project.id} />}
    {notice && <Banner status="success" title={notice} />}
    {!organic && !portfolio && !error && <Skeleton height={128} />}
    {organic ? <SearchPortfolio key={route.tenant + dateRange} projects={projects} /> : comparing ? <Card padding={4}><Stack gap={3}>
      {portfolio?.projects.map(p => {
        const project = projects.find(item => item.id === p.projectId);
        if (!project) return null;
        const m = p.current;
        return <Stack key={p.projectId} gap={3}>
          <Stack direction="horizontal" align="center" justify="between" gap={2} wrap="wrap">
            <Button label={project.name} size="sm" variant="ghost" icon={<Icon icon={ArrowUpRight} size="sm" />}
              onClick={() => go('overview', {}, p.projectId)} />
            <OriginToken origin={p.source} />
          </Stack>
          <Grid columns={{ minWidth: 145, max: 5 }} gap={2}>
            <Text size="sm" hasTabularNumbers>Cited {pct(citation(m))} · n={m.observations}</Text>
            <Text size="sm">Readiness {m.readiness ?? '—'}</Text>
            <Text size="sm">Converted {m.events ? money(m.conversionValue, project.currency) : '—'}</Text>
            <Text size="sm">{p.priorities} priorities · {p.approvals} pending</Text>
            <Text size="sm" color="secondary">{m.lastEvidence ? dateLabel(m.lastEvidence) : 'No recent evidence'}</Text>
          </Grid><Divider />
        </Stack>;
      })}
    </Stack></Card> : <>
      {!!metricItems.length &&
        <Grid columns={wide?4:2} gap={small?2:4}>
          {metricItems.map(item => <Card key={item.label} padding={small?3:4}><Stack gap={1}>
            <Stack direction="horizontal" align="center" justify="between" gap={1}>
              <Stack direction="horizontal" align="center" gap={2}>
              {!small && <Icon icon={item.icon} size="sm" color="accent" />}
              <Text size="sm" weight="medium">{item.label}</Text></Stack>
              <IconButton size="sm" variant="ghost" label={'Inspect ' + item.label} icon={<Icon icon={ArrowUpRight} size="xsm" />} onClick={item.open} />
            </Stack>
            <Text type="display-3" size={small ? "xl" : "3xl"} weight="semibold" hasTabularNumbers>{item.value}</Text>
            <Text size={small?"xsm":"sm"} color="secondary" hasTabularNumbers>{item.note}</Text>
            {dateRange !== 'all' && item.delta !== 'No comparison' && <Text size="sm" weight="medium">{item.delta}</Text>}
          </Stack></Card>)}
        </Grid>}
      <Stack direction={wide?'horizontal':'vertical'} gap={4}>
        <StackItem size="fill">
          <PerformancePulse key={data.project.id+source+dateRange} data={data} answers={answers} source={source} total={current?.observations}/>
        </StackItem>
        <Stack width={wide?'41%':'100%'}>
        <Card padding={4} height="100%"><Stack gap={2} height="100%" justify="between">
          <Stack direction="horizontal" align="center" justify="between" wrap="wrap" gap={2}>
            <Text as="h2" size="lg" weight="semibold">What to do next</Text>
            <Button label="All priorities" size="sm" variant="ghost" icon={<Icon icon={ArrowRight} size="sm" />} onClick={() => go('opportunities')} />
          </Stack>
          {!!data.kpis.pendingApprovals && <Stack direction="horizontal" align="center" justify="between" wrap="wrap">
            <Text color="accent" size="sm" weight="medium">{data.kpis.pendingApprovals} awaiting approval</Text>
            <Button label="Review" size="sm" variant="secondary" onClick={() => go('automation', { tab: 'approvals' })} />
          </Stack>}
          {priorities.slice(0, 3).map(o => <Stack key={o.id} gap={1.5}>
            <Divider />
            <Stack direction="horizontal" align="center" gap={3}>
              <Text color="accent" size="xl" weight="semibold" hasTabularNumbers>{o.category==='page_review'?'—':Math.round(o.priorityScore)}</Text>
              <StackItem size="fill"><Stack gap={0.5}>
              <Text weight="medium" size="base" maxLines={2}>{o.title}</Text>
            <Text size="sm" color="secondary" maxLines={1}>{o.category==='page_review'?'Page review':o.effortLevel+' effort'} · {assignment(o, viewer)}</Text>
              </Stack></StackItem>
              <IconButton size="sm" variant="ghost" label="Inspect" icon={<Icon icon={ArrowUpRight} size="sm" />} onClick={() => filter({ opportunity: o.id }, true)} />
            </Stack>
          </Stack>)}
          {!priorities.length && <Text color="secondary">Run a crawl or add keywords, then generate priorities from the findings.</Text>}
          <Stack direction="horizontal" align="center" gap={2} justify="between" wrap="wrap">
            <Text size="sm" color="secondary">Priority score · all dates</Text>
            <Button size="sm" variant="secondary" label="Refresh priorities" isDisabled={busy} onClick={() => void generate()} />
          </Stack>
        </Stack></Card></Stack>
      </Stack>
      <PageHighlights data={data}/>
      <Card padding={4}><Stack gap={3}>
        <Stack direction="horizontal" align="center" justify="between" wrap="wrap" gap={2}>
          <Text as="h2" size="lg" weight="semibold">Organic search</Text>
          <Text color="secondary" size="sm">{data.kpis.keywordCount.toLocaleString()} tracked terms · latest known ranks</Text>
        </Stack>
        <Divider />
        <Stack direction="horizontal" wrap="wrap" gap={2}>
          <Button variant="secondary" size="sm" label="Quick wins" onClick={() => go('research', { movement: 'quick' })} />
          <Button variant="secondary" size="sm" label="Declining rankings" onClick={() => go('research', { movement: 'declining' })} />
          <Button variant="ghost" size="sm" label="Search Console" onClick={() => go('research', { tab: 'performance', period:dateRange })} />
          <Button variant="ghost" size="sm" label="Connect a provider" onClick={() => go('settings')} />
        </Stack>
      </Stack></Card>
      <Grid columns={{ minWidth: 400, max: 2 }} gap={4}>
        <Card padding={4}><Stack gap={3}>
          <Text as="h2" size="base" weight="semibold">Activity and budget</Text>
          <Text size="sm">Provider meter · {money(data.kpis.monthlySpendCents, 'USD')} spent of {money(data.kpis.monthlyBudgetCents, 'USD')} USD</Text>
          <Text size="sm">Verified outcomes · {data.opportunities.filter(o => o.status === 'verified').length} verified priorities</Text>
          <Text size="sm">{data.kpis.backlinksCount ?? 0} backlinks · {data.kpis.auditCount} page audits</Text>
          {data.jobs.slice(0, 5).map(j => <Stack key={j.id} gap={2}>
            <Divider /><Text size="sm">{dateLabel(j.createdAt)} · {j.type.replaceAll('_',' ')} · {j.status}</Text>
          </Stack>)}
          <Button label="Schedules and jobs" variant="secondary" size="sm" onClick={() => go('automation', { tab: 'schedules' })} />
        </Stack></Card>
        <Stack gap={2}>
          {clipped && <Text size="sm" color="secondary">Graph preview covers up to 200 keywords. Website shows the latest 100 audits.</Text>}
          <KnowledgeGraphPanel graph={data.knowledgeGraph} />
        </Stack>
      </Grid>
    </>}
    <Drawer label="Priority evidence" isOpen={!!focus} onOpenChange={v => { if (!v) filter({ opportunity: '' }); }} padding={5}>
      {focus && <Stack gap={4}>
        <Stack direction="horizontal" align="center" justify="between">
          <OriginToken origin={focus.dataOrigin} />
          <IconButton label="Close priority" icon={<Icon icon={X} />} variant="ghost" onClick={() => filter({ opportunity: '' })} />
        </Stack>
        <Text as="h2" size="lg" weight="semibold">{focus.title}</Text>
        {focus.category==='page_review'&&<Text weight="medium" size="sm">When the review started</Text>}
        <Text size="sm">{focus.summary}</Text>
        <Text size="sm">{assignment(focus, viewer)} · {focus.status.replaceAll('_',' ')}</Text>
        <Divider />
        <Text weight="semibold">Suggested action</Text>
        <Text size="sm">{focus.proposedSolution ?? 'Investigate the supporting evidence before drafting.'}</Text>
        {focus.category==='page_review'?<PageReviewEvidence opportunity={focus} data={data}/>:<>
        <Text size="sm" color="secondary">{Math.round(focus.confidence * 100)}% confidence · {focus.effortLevel} effort · {focus.riskLevel} risk</Text>
        <Text size="sm">Estimated monthly value {money(focus.estimatedMonthlyValueCents, data.project.currency)} · estimated cost {money(focus.estimatedCostCents, data.project.currency)}</Text></>}
        <Text weight="semibold">Verification</Text>
        <Text size="sm">{focus.successCriteria ?? 'Verification criteria have not been recorded.'}</Text>
        {(focus.affectedPages ?? []).slice(0, 8).map(url => <Text key={url} size="sm" maxLines={2}>{url}</Text>)}
        <Button label="Draft in content" variant="primary" onClick={() => onDraftOpportunity(focus)} />
        <Button label="Manage priority" variant="secondary" onClick={() => go('opportunities', { opportunity: focus.id })} />
      </Stack>}
    </Drawer>
  </Stack>;
}
