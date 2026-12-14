import { useEffect, useState } from 'react';
import { ArrowUpRight, CheckCircle2, FileCode2, ScanSearch, Search } from 'lucide-react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Divider } from '@astryxdesign/core/Divider';
import { Drawer } from '@astryxdesign/core/Drawer';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Grid } from '@astryxdesign/core/Grid';
import { Icon } from '@astryxdesign/core/Icon';
import { Selector } from '@astryxdesign/core/Selector';
import { Stack } from '@astryxdesign/core/Stack';
import { Table, proportional, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Token } from '@astryxdesign/core/Token';
import { apiFetch, type OverviewResponse } from '../api.js';
import { OriginToken } from '../components/SignalPrimitives.js';
import { SectionTabs } from '../components/SectionTabs.js';
import { useMedia, useNavigation } from '../navigation.js';
import { changes, compareFindings, groupFindings, uniquePages, type Audit, type Investigation,
  type Issue, type Occurrence, type Run } from './website-findings.js';

type Props = { data: OverviewResponse; onAudit: (url?: string) => void };
const stamp = (date: string) => new Date(date).toLocaleString('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
}) + ' UTC';
const runOption = (run: Run) => ({ value: run.id, label: stamp(run.startedAt) + ' · ' + run.pagesCrawled + ' pages · ' + run.id.slice(-5) });
const changeKeys = Object.keys(changes) as (keyof typeof changes)[];
const label = (row: Audit) => row.dataOrigin === 'imported' ? 'HTML snapshot' : 'HTTP ' + row.statusCode;

function useEvidence<T>(path: string, refresh: unknown) {
  const [result, setResult] = useState<{ path: string; value?: T; error?: string }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    apiFetch<T>(path, { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) setResult({ path, value });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ path, error: error instanceof Error ? error.message : 'Could not retrieve evidence.' });
    });
    return () => controller.abort();
  }, [path, refresh, retry]);
  return {
    value: result?.path === path ? result.value : undefined,
    error: result?.path === path ? result.error : undefined,
    retry: () => { setResult(undefined); setRetry(count => count + 1); },
  };
}

function Metric({ title, value, note }: { title: string; value: string | number; note: string }) {
  return <Stack gap={1}>
    <Text size="sm" color="secondary">{title}</Text>
    <Text type="display-3" weight="medium" size="2xl" hasTabularNumbers>{value}</Text>
    <Text size="xsm" color="secondary">{note}</Text>
  </Stack>;
}

function Status({ item }: { item: Occurrence }) {
  return <Stack direction="horizontal" align="center" wrap="wrap" gap={1.5}>
    {item.change === 'resolved' && <Icon size="sm" icon={CheckCircle2} color="accent" />}
    <Text size="sm" weight="medium">{changes[item.change]}</Text>
    <Text size="sm" color="secondary">{item.before && item.before.severity !== item.finding.severity
      ? item.before.severity + ' → ' + item.finding.severity : item.finding.severity}</Text>
  </Stack>;
}

function IssueEvidence({ issue, data, onAudit }: Props & { issue: Issue }) {
  const { filter, go } = useNavigation();
  return <Stack gap={4}>
    <Stack gap={1}>
      <Text size="lg" weight="semibold">{issue.message}</Text>
      <Text color="secondary" type="code" size="xsm" wordBreak="break-all">{issue.code}</Text>
    </Stack>
    <Stack gap={1}>
      <Text weight="semibold" size="sm">Recommended change</Text>
      <Text size="sm">{issue.recommendation}</Text>
    </Stack>
    <Stack gap={1}>
      <Text weight="semibold" size="sm">How to verify</Text>
      <Text color="secondary" size="sm">{issue.occurrences.some(row => row.siteCheck)
        ? 'Repeat the same crawl and check the full affected set, including linked pages and policy files.'
        : 'Repeat the same check after the change. Confirm the URL loads successfully and the rule clears. An imported snapshot verifies only the pasted HTML.'}</Text>
    </Stack>
    <Text weight="semibold">Recorded URLs · {issue.occurrences.length}</Text>
    {issue.occurrences.map(item => {
      const task = data.opportunities.find(o => o.targetUrl === item.url && o.status !== 'dismissed');
      const inspect = (audit: Audit) => filter({ tab: 'audits', issue: '', audit: audit.id }, true);
      return <Stack key={item.url} gap={2}>
        <Divider />
        <Status item={item} />
        <Text size="sm" type="code" wordBreak="break-all">{item.url}</Text>
        <Text size="sm">{item.reason}</Text>
        <Text color="secondary" size="sm" wordBreak="break-word">{item.siteCheck ? 'Group sample' :
          item.change === 'resolved' || !item.current ? 'Earlier evidence' : 'Evidence'} · {item.finding.evidence}</Text>
        {item.before && item.before.evidence !== item.finding.evidence &&
          <Text size="sm" color="secondary" wordBreak="break-word">Earlier · {item.before.evidence}</Text>}
        {item.finding.recommendation !== issue.recommendation && <Text size="sm">{item.finding.recommendation}</Text>}
        <Stack direction="horizontal" gap={1} wrap="wrap">
          {item.current && <Button size="sm" label="Inspect page" onClick={() => inspect(item.current!)} />}
          {item.prior && <Button size="sm" variant="ghost" label="Earlier audit" onClick={() => inspect(item.prior!)} />}
          {!item.siteCheck && <Button size="sm" variant="ghost" label="Check URL again" onClick={() => onAudit(item.url)} />}
          {task && <Button size="sm" variant="ghost" label="Related opportunity" icon={<Icon icon={ArrowUpRight} size="sm" />}
            onClick={() => go('opportunities', { opportunity: task.id })} />}
        </Stack>
      </Stack>;
    })}
  </Stack>;
}

export function WebsiteInvestigation({ data, onAudit }: Props) {
  const { route, filter } = useNavigation();
  const f = route.filters;
  const compact = useMedia('(max-width: 55rem)');
  const params = new URLSearchParams();
  const focus = typeof f.focus === 'string' ? f.focus.slice(0, 256) : '';
  const [url, setUrl] = useState(focus);
  useEffect(() => setUrl(focus), [focus]);
  if (focus) params.set('url', focus);
  for (const key of ['crawl', 'baseline', 'page']) if (typeof f[key] === 'string' && f[key]) params.set(key, f[key]);
  const { value, error, retry } = useEvidence<Investigation>(
    '/api/projects/' + encodeURIComponent(data.project.id) + '/website/investigation?' + params, data.audits);
  if (error) return <Banner status="error" title="Could not load crawl history" description={error}
    endContent={<Button size="sm" label={params.size ? 'Return to latest' : 'Retry'}
      onClick={() => params.size ? filter({ crawl: '', baseline: '', issue: '', change: '', page: '', focus: '' }, true) : retry()} />} />;
  if (!value) return <Text size="sm" color="secondary">Loading technical findings…</Text>;
  const { current, prior, past, history, candidates } = value;
  const recent = (data.audits as Audit[]).filter(a => !a.crawlRunId);
  const origin = current?.dataOrigin ?? recent[0]?.dataOrigin;
  const members = (run?: Run | null) => run ? value.audits.filter(a => a.crawlRunId === run.id) : [];
  const pages = current ? members(current) : [...uniquePages(recent.filter(a => a.dataOrigin === origin)).values()];
  const previous = members(prior);
  const view = value.window;
  const urls = new Set([...pages, ...previous].map(a => a.url));
  const groups = (items: NonNullable<Investigation['current']>['groupedIssues'] = []) => !view ? items :
    items.map(item => ({ ...item, affectedUrls: item.affectedUrls.filter(target =>
      urls.has(target) || (view.page === 1 && !focus && ['REDIRECT_LOOP', 'ROBOTS_BLOCKS_AI_SEARCH_BOTS'].includes(item.code))) }));
  const comparison = compareFindings(pages, previous, members(past), groups(current?.groupedIssues), groups(prior?.groupedIssues));
  const totals = view && current ? current.groupedIssues : undefined;
  const move = (page: number) => filter({ page: String(page), issue: '', crawl: current?.id }, true);
  const search = (term: string) => filter({ focus: term.trim(), page: '', issue: '', crawl: current?.id }, true);
  const rows = comparison.rows;
  const active = rows.filter(row => !['resolved', 'unverified'].includes(row.change));
  const rules = totals?.length ?? groupFindings(active).length;
  const q = typeof f.q === 'string' ? f.q : '';
  const change = changeKeys.find(c => c === f.change);
  const visible = rows.filter(item => (!change || item.change === change) &&
    [item.url, item.finding.message, item.finding.code, item.finding.severity, item.finding.category]
      .some(text => text?.toLowerCase().includes(q.trim().toLowerCase())));
  const issues = groupFindings(visible);
  const detail = issues.find(issue => issue.code === f.issue);
  const selected = f.panel === 'urls' || (f.panel === 'policy' && current) ? f.panel : 'findings';
  const clear = { issue: '', q: '', change: '' };
  const score = current?.avgReadinessScore ?? (pages.length
    ? pages.reduce((total, page) => total + page.readinessScore, 0) / pages.length : null);
  const columns: TableColumn<Issue>[] = [
    { key: 'message', header: 'Technical issue', width: proportional(3), renderCell: row => <Stack gap={0.5}>
      <Text size="sm" weight="medium" wordBreak="break-word" maxLines={2}>{row.message}</Text>
      <Text size="xsm" color="secondary">{compact && row.severity + ' · '}{row.category?.replaceAll('_', ' ')}</Text>
    </Stack> },
    { key: 'severity', header: 'Priority', renderCell: row => <Token label={row.severity} size="sm" /> },
    { key: 'movement', header: prior ? 'Change by URL' : 'Scope', width: proportional(2),
      renderCell: row => <Text size="sm" color="secondary">{prior
        ? changeKeys.map(c => [changes[c], row.occurrences.filter(x => x.change === c).length] as const)
          .filter(([, n]) => n).map(([name, n]) => name + ' ' + n).join(' · ')
        : row.occurrences.some(x => x.siteCheck) ? 'Site check' : 'Page check'}</Text> },
    { key: 'urls', header: 'Evidence', align: 'end', renderCell: row =>
      <Button label={row.occurrences.length + (row.occurrences.length === 1 ? ' URL' : ' URLs')} size="sm"
        icon={<Icon icon={ScanSearch} size="sm" />} onClick={() => filter({ issue: row.code }, true)} /> },
  ];
  const pageColumns: TableColumn<Audit>[] = [
    { key: 'url', header: 'Page', width: proportional(3), renderCell: row => <Text size="sm" type="code" wordBreak="break-all">{row.url}</Text> },
    { key: 'score', header: 'Readiness', renderCell: row => <Text size="sm" hasTabularNumbers>{row.readinessScore}/100</Text> },
    { key: 'defects', header: 'Evidence', align: 'end', renderCell: row => <Button label={'Inspect (' + row.defects.length + ')'}
      size="sm" onClick={() => filter({ tab: 'audits', audit: row.id, issue: '' }, true)} /> },
  ];
  if (!current && !pages.length) return <EmptyState title="Start with one page"
    description="Paste a public page’s HTML to inspect its metadata, headings and structured data offline. Repeat a crawl to compare site changes."
    actions={<Button label="Open page audit" icon={<Icon icon={FileCode2} />} onClick={() => onAudit()} />} />;
  return <Stack gap={4}>
    <Stack direction="horizontal" align="center" justify="between" wrap="wrap" gap={2}>
      <Stack direction="horizontal" align="center" gap={2} wrap="wrap">
        <Text as="h2" size="lg" weight="semibold">{current ? 'Crawl investigation' : 'Recent page findings'}</Text>
        {origin && <OriginToken origin={origin} />}
      </Stack>
      <SectionTabs label="Investigation view" value={selected} options={[
        { value: 'findings', label: 'Issues' }, { value: 'urls', label: 'Pages' },
        ...(current ? [{ value: 'policy', label: 'Robots.txt' }] : []),
      ]} onChange={panel => filter({ ...clear, panel }, true)} />
    </Stack>
    {current && <Stack gap={2}>
      <Grid gap={3} columns={{ minWidth: 230, max: 2 }}>
        <Selector label="Crawl" size="sm" value={current.id} options={history.map(runOption)}
          onChange={crawl => { if (crawl) filter({ ...clear, crawl, baseline: '', page: '', focus: '' }, true); }} />
        {prior && <Selector label="Compare with" size="sm" value={prior.id} options={candidates.map(runOption)}
          onChange={baseline => { if (baseline) filter({ ...clear, crawl: current.id, baseline, page: '' }, true); }} />}
      </Grid>
      <Text size="sm" color="secondary" wordBreak="break-all">{current.seedUrl} · {current.maxPages} page limit</Text>
      {!prior && <Text size="sm" color="secondary">Repeat with the same seed, source and page limit to compare completed crawls.</Text>}
    </Stack>}
    {!current && <Text size="sm" color="secondary">No completed site crawl yet. Showing the latest check per URL from recent single-page audits with the same source.</Text>}
    <Grid gap={3} columns={{ minWidth: 134, max: 4 }}>
      <Metric title="Pages checked" value={current?.pagesCrawled ?? pages.length} note={current ? current.pagesDiscovered + ' discovered' : 'Recent sample'} />
      <Metric title="Readiness" value={score == null ? '—' : Math.round(score) + '/100'} note="Mean across pages" />
      <Metric title="Open findings" value={totals?.reduce((sum, group) => sum + group.affectedCount, 0) ?? active.length}
        note={rules + (rules === 1 ? ' distinct rule' : ' distinct rules')} />
      <Metric title="High priority" value={totals
        ? totals.filter(group => ['critical', 'high'].includes(group.severity)).reduce((sum, group) => sum + group.affectedCount, 0)
        : active.filter(row => ['critical', 'high'].includes(row.finding.severity)).length} note="Critical or high severity" />
    </Grid>
    {view && selected !== 'policy' && <Stack gap={2}>
      <Stack direction="horizontal" align="center" wrap="wrap" gap={2}>
        <TextInput size="sm" type="search" label="Find a crawl URL" isLabelHidden placeholder="URL contains…" value={url}
          onChange={term => setUrl(term.slice(0, 256))} onEnter={() => search(url)} />
        <Button size="sm" label="Find URL" onClick={() => search(url)} />
        {focus && <Button size="sm" label="Clear URL" variant="ghost" onClick={() => search('')} />}
        <Button size="sm" label="Previous URLs" isDisabled={view.page <= 1} onClick={() => move(view.page - 1)} />
        <Text size="sm" hasTabularNumbers>Page {view.page}</Text>
        <Button size="sm" label="Next URLs" isDisabled={!view.hasNext} onClick={() => move(view.page + 1)} />
      </Stack>
      <Text size="sm" color="secondary">Totals cover the whole crawl. Findings and changes below cover {view.size} {view.size === 1 ? 'URL' : 'URLs'} on this page. Site checks show sample evidence.</Text>
    </Stack>}
    {prior && <Text color="secondary" size="sm">{comparison.matched} URLs returned successful responses at the same destination in both runs. Missing URLs and earlier site checks stay unverified.</Text>}
    <Divider />
    {selected === 'findings' && <Stack gap={3}>
      <Stack direction="horizontal" align="center" justify="between" gap={2} wrap="wrap">
        <Text size="sm" weight="medium">Prioritised by severity and affected URLs</Text>
        <TextInput label="Filter issues" isLabelHidden size="sm" type="search" hasClear placeholder="Issue, severity or URL"
          startIcon={<Icon icon={Search} size="sm" />} value={q} onChange={term => filter({ q: term.slice(0, 200), issue: '' })} />
      </Stack>
      {prior && <Stack direction="horizontal" gap={1} wrap="wrap">
        <Button size="sm" label={'All ' + rows.length} variant={!change ? 'primary' : 'ghost'} onClick={() => filter({ change: '' })} />
        {changeKeys.map(c => {
          const count = rows.filter(row => row.change === c).length;
          return count || ['new', 'regressed', 'resolved', 'unchanged'].includes(c)
            ? <Button key={c} size="sm" label={changes[c] + ' ' + count} variant={c === change ? 'primary' : 'ghost'}
              isDisabled={!count} onClick={() => filter({ change: c, issue: '' }, true)} /> : null;
        })}
      </Stack>}
      <Stack isScrollable>
        <Table density="compact" hasHover idKey="code" data={issues}
          columns={columns.filter(col => !compact || ['message', 'urls'].includes(col.key))}
          emptyState={<EmptyState title={rows.length ? 'No matching findings' : 'No findings recorded on these pages'}
            description={rows.length ? 'Clear the filters to review every issue.' : 'Check page coverage before drawing conclusions about the wider site.'}
            actions={rows.length ? <Button size="sm" label="Clear filters" onClick={() => filter(clear)} /> : undefined} />} />
      </Stack>
    </Stack>}
    {selected === 'urls' && <Stack isScrollable><Table density="compact" hasHover idKey="id" data={pages}
      columns={pageColumns.filter(col => !compact || col.key !== 'score')}
      emptyState={<EmptyState title="No stored pages" description="Run another crawl to collect page evidence." />} /></Stack>}
    {selected === 'policy' && current && <Stack gap={2}>
      <Text weight="medium">Robots.txt crawler rules</Text>
      <Text size="sm" color="secondary">Policy alone cannot confirm a visit. {current.robotsSummary?.blockedByPolicy ?? '—'} excluded · {current.robotsSummary?.skippedFetches ?? '—'} skipped</Text>
      {current.robotsSummary?.found && current.robotsSummary.aiCrawlerAccess
        ? Object.entries(current.robotsSummary.aiCrawlerAccess).map(([name, access]) =>
          <Stack key={name} direction="horizontal" gap={2} justify="between"><Text size="sm">{name}</Text><Text size="sm" color="secondary">{access}</Text></Stack>)
        : <Text size="sm">No crawler rules recorded.</Text>}
      <Divider />
      <Text weight="medium">Orphan pages · {current.groupedIssues.find(group => group.code === 'ORPHAN_PAGE')?.affectedCount ?? current.orphanUrls.length}
        {current.orphanUrls.length === 20 && ' · Showing up to 20 URLs'}</Text>
      {current.orphanUrls.map(url => <Text key={url} size="sm" type="code" wordBreak="break-all">{url}</Text>)}
    </Stack>}
    <Drawer label="Issue evidence" isOpen={Boolean(f.issue)} onOpenChange={open => { if (!open) filter({ issue: '' }); }} padding={5} width={470}>
      <Stack gap={4}>
        <Stack direction="horizontal" justify="between" align="center">
          <Text as="h2" weight="semibold">Issue evidence</Text>
          <Button label="Close issue" size="sm" variant="ghost" onClick={() => filter({ issue: '' })} />
        </Stack>
        {detail ? <IssueEvidence issue={detail} data={data} onAudit={onAudit} /> : <Text>This issue is outside the selected results.</Text>}
      </Stack>
    </Drawer>
  </Stack>;
}

type ChangePreviews = { sitemap: string; robots: string; schema?: string; redirect?: string };

function ChangePreviewsPanel({ previews }: { previews: ChangePreviews }) {
  const [visible, setVisible] = useState(false);
  return <Stack gap={2}>
    <Button size="sm" label={visible ? 'Hide change previews' : 'Preview SEO changes'} onClick={() => setVisible(!visible)} />
    {visible && <>
      <Text size="sm" color="secondary">Drafts for this recorded page only. Confirm indexability and get approval before making changes. Nothing has been published.</Text>
      <TextArea label="Single URL sitemap" isReadOnly rows={5} value={previews.sitemap} onChange={() => {}} />
      <TextArea label="Robots.txt addition" description="Only add this line if the sitemap is served at that address. Keep existing rules."
        isReadOnly rows={2} value={previews.robots} onChange={() => {}} />
      {previews.schema && <TextArea label="WebPage JSON-LD" description="Check the name against the visible page and review any existing markup."
        isReadOnly rows={6} value={previews.schema} onChange={() => {}} />}
      {previews.redirect && <TextArea label="Redirect mapping" description="Check the final destination and confirm the move is permanent."
        isReadOnly rows={5} value={previews.redirect} onChange={() => {}} />}
    </>}
  </Stack>;
}

export function AuditEvidence({ data, id, onAudit }: Props & { id: string }) {
  const { filter } = useNavigation();
  const { value, error, retry } = useEvidence<{ audit: Audit; prior: Audit[]; previews?: ChangePreviews | null }>(
    '/api/projects/' + encodeURIComponent(data.project.id) + '/audits/' + encodeURIComponent(id) + '/evidence', id);
  const close = () => filter({ audit: '' });
  const page = value?.audit;
  const before = value?.prior[0];
  const findings = page ? compareFindings([page], before ? [before] : [], value!.prior.slice(1)).rows : [];
  return <Drawer label="Page inspection" isOpen onOpenChange={open => { if (!open) close(); }} padding={5} width={490}>
    <Stack gap={4}>
      <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
        <Text as="h2" weight="semibold">Page inspection</Text>
        <Button label="Close inspection" variant="ghost" size="sm" onClick={close} />
      </Stack>
      {error ? <Banner status="error" title={error} endContent={<Button label="Retry" size="sm" onClick={retry} />} />
        : !page ? <Text size="sm">Loading audit…</Text> : <>
          <Stack gap={2}>
            <Stack direction="horizontal" align="center" gap={2} wrap="wrap">
              <OriginToken origin={page.dataOrigin} /><Text size="sm" color="secondary">{stamp(page.fetchedAt)}</Text>
            </Stack>
            <Text size="lg" weight="semibold" wordBreak="break-word">{page.title || 'Untitled page'}</Text>
            <Text type="code" size="sm" wordBreak="break-all">{page.url}</Text>
            {page.finalUrl !== page.url && <Text size="sm" wordBreak="break-all">Final URL · {page.finalUrl}</Text>}
            <Text size="sm" color="secondary">{label(page)}{page.dataOrigin === 'live_observed' && ' · ' + page.responseTimeMs + ' ms'} · {page.wordCount} words · {page.readinessScore}/100 readiness</Text>
          </Stack>
          <Stack direction="horizontal" gap={2} wrap="wrap">
            <Button label="Check URL again" size="sm" onClick={() => onAudit(page.url)} />
            {page.crawlRunId && <Button label="View crawl" size="sm"
              onClick={() => filter({ tab: 'crawl', crawl: page.crawlRunId, audit: '', baseline: '', issue: '', q: '', change: '', panel: '', page: '', focus: '' }, true)} />}
          </Stack>
          <Divider />
          <Stack gap={1.5}>
            <Text size="sm" wordBreak="break-word">Description · {page.metaDescription || 'Missing'}</Text>
            <Text size="sm" wordBreak="break-all">Canonical · {page.canonicalUrl || 'Missing'}</Text>
            <Text size="sm">Robots meta · {page.metaRobots || 'No directive'}</Text>
            <Text size="sm">H1 headings · {page.h1Count ?? '—'} · Images without alt text · {page.imagesWithoutAlt ?? '—'}</Text>
            <Text size="sm" wordBreak="break-word">Structured data · {page.structuredDataTypes.join(', ') || 'None detected'}</Text>
          </Stack>
          {value?.previews && <ChangePreviewsPanel key={page.id} previews={value.previews} />}
          <Text weight="semibold">{before ? 'Compared with ' + stamp(before.fetchedAt) : 'Audit findings'}</Text>
          {!findings.length && <Text size="sm">No defects reported for this page.</Text>}
          {findings.map(item => <Stack key={item.finding.code} gap={1.5}>
            <Divider />
            <Status item={item} />
            <Text weight="medium" size="sm">{item.finding.message}</Text>
            <Text type="code" color="secondary" size="xsm" wordBreak="break-word">{item.change === 'resolved' && 'Earlier · '}{item.finding.evidence}</Text>
            <Text size="sm">{item.change === 'resolved' || item.change === 'unverified' ? item.reason : item.finding.recommendation}</Text>
          </Stack>)}
        </>}
    </Stack>
  </Drawer>;
}
