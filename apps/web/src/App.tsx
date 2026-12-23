import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Avatar } from '@astryxdesign/core/Avatar';
import { AppShell } from '@astryxdesign/core/AppShell';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { CommandPalette } from '@astryxdesign/core/CommandPalette';
import { Drawer } from '@astryxdesign/core/Drawer';
import { Dialog } from '@astryxdesign/core/Dialog';
import { Divider } from '@astryxdesign/core/Divider';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { Navigation, sections, cleanFilters, useAppearance, useMedia, parseRoute, routeQuery, validRange, saveSetting, readSetting, type Route, type Section as SectionId, type Navigate } from './navigation.js';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Icon } from '@astryxdesign/core/Icon';
import { Selector } from '@astryxdesign/core/Selector';
import { SideNav, SideNavItem, SideNavSection } from '@astryxdesign/core/SideNav';
import { Stack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Theme } from '@astryxdesign/core/theme';
import { Token } from '@astryxdesign/core/Token';
import { TopNav } from '@astryxdesign/core/TopNav';
import { themes, defaultThemeSlug } from './astryx-themes';
import {
  Activity,
  Bookmark,
  Bot,
  Compass,
  FileBarChart2,
  FileEdit,
  Globe,
  Lightbulb,
  Plus,
  PanelsTopLeft, FileSearch, AudioLines, Bell, ChevronRight, RefreshCw, X, LogOut,
  Search,
  Settings,
} from 'lucide-react';
import {
  setActiveTenant,
  ownveroRankApi,
  type IntegrationStatusItem,
  type OverviewResponse,
  type ProjectRecord,
  type SavedViewRecord,
} from './api.js';
import type { SessionContextValue } from './AuthGate.js';
import { isActive } from './worklist.js';
import { V21Role } from './components/V21Shared.js';
// Defer section families until the workspace actually needs them.
const Pages = React.lazy(() => import('./views/Pages.js').then(m => ({ default: m.Pages })));
const OnboardingView = React.lazy(() => import('./views/OnboardingView.js').then(m => ({ default: m.OnboardingView })));
const OverviewSection = React.lazy(() => import('./views/Overview.js').then(m => ({ default: m.OverviewSection })));
const ResearchSection = React.lazy(() => import('./views/OverviewAndResearchViews.js').then(m => ({ default: m.ResearchSection })));
const VisibilitySection = React.lazy(() => import('./views/VisibilityAndWebsiteViews.js').then(m => ({ default: m.VisibilitySection })));
const WebsiteSection = React.lazy(() => import('./views/VisibilityAndWebsiteViews.js').then(m => ({ default: m.WebsiteSection })));
const ContentSection = React.lazy(() => import('./views/OpportunitiesAndContentViews.js').then(m => ({ default: m.ContentSection })));
const OpportunitiesSection = React.lazy(() => import('./views/OpportunitiesAndContentViews.js').then(m => ({ default: m.OpportunitiesSection })));
const AutomationSection = React.lazy(() => import('./views/AutomationReportsSettingsViews.js').then(m => ({ default: m.AutomationSection })));
const ReportsSection = React.lazy(() => import('./views/AutomationReportsSettingsViews.js').then(m => ({ default: m.ReportsSection })));
const SettingsSection = React.lazy(() => import('./views/AutomationReportsSettingsViews.js').then(m => ({ default: m.SettingsSection })));

const icons = { overview: PanelsTopLeft, pages: FileSearch, research: Search, visibility: Compass, website: Globe, opportunities: Lightbulb,
  content: FileEdit, automation: Bot, reports: FileBarChart2, settings: Settings, onboarding: Plus };
const groups: [string, SectionId[]][] = [
  ['Intelligence', ['overview', 'research', 'pages', 'visibility', 'website']],
  ['Execution', ['opportunities', 'content', 'automation']],
  ['Workspace', ['reports', 'settings']],
];
const ranges = [{ value: '7d', label: 'Last 7 days' }, { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' }, { value: 'all', label: 'All time' }];

export function App({ session, signOut }: SessionContextValue) {
  const tenants = session.memberships.map(m => m.tenantId);
  const [route, setRoute] = useState(() => parseRoute(location.search, tenants, readSetting('activeProjectId'), readSetting('activeTenantId')));
  const { section: activeSection, project: activeProjectId, tenant: activeTenantId, range: dateRange } = route;
  const currentMembership = session.memberships.find(m => m.tenantId === activeTenantId);
  const { mode, preference, setPreference } = useAppearance();
  const small = useMedia('(max-width: 46rem)');
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [integrations, setIntegrations] = useState<IntegrationStatusItem[]>([]);
  const [savedViews, setSavedViews] = useState<SavedViewRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [onboardingNotice, setOnboardingNotice] = useState<string | null>(null);
  const [contentPrefill, setContentPrefill] = useState<{ opportunityId?: string; title: string; targetUrl: string; targetQuery: string; briefNote?: string } | null>(null);
  const [labPrefill, setLabPrefill] = useState<{ query: string; baselineText?: string } | null>(null);
  const [palette, setPalette] = useState(false);
  const [alerts, setAlerts] = useState(false);
  const [saveName, setSaveName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saved, setSaved] = useState('');
  const active = useRef(route);
  const dirty = useRef(false);
  const generation = useRef(0);
  const project = overview?.project;

  function move(next: Route, push = true) {
    if (!Object.hasOwn(sections, next.section) || !tenants.includes(next.tenant)) return;
    const before = active.current;
    const changed = next.tenant !== before.tenant || next.project !== before.project;
    if (dirty.current && (changed || next.section !== before.section)) {
      if (!window.confirm('Leave the editor and discard unsaved changes or source notes?')) {
        history.replaceState(null, '', routeQuery(before));
        return;
      }
      dirty.current = false;
    }
    if (changed) {
      generation.current++;
      setLoading(true);
      setOverview(null);
      setIntegrations([]);
      setContentPrefill(null);
      setLabPrefill(null);
      setOnboardingNotice(null);
      if (next.tenant !== before.tenant) {
        setActiveTenant(next.tenant);
        setProjects([]); setSavedViews([]);
      }
    }
    setSaved(''); setSaveName(null); setAlerts(false); setPalette(false);
    active.current = next;
    setRoute(next);
    const url = routeQuery(next);
    if (url !== location.search) {
      if (push) history.pushState(null, '', url);
      else history.replaceState(null, '', url);
    }
    saveSetting('activeTenantId', next.tenant);
    saveSetting('activeProjectId', next.project);
    if (next.section !== 'content') setContentPrefill(null);
    if (next.section !== 'automation') setLabPrefill(null);
    if (changed || next.section !== before.section) {
      document.getElementById('astryx-app-shell-main')?.scrollTo(0, 0);
    }
  }
  const go: Navigate = (section, filters = {}, projectId = route.project) => {
    if (route.project !== active.current.project || route.tenant !== active.current.tenant) return;
    move({ ...route, section, project: projectId, filters: cleanFilters(filters) });
  };
  function setActiveSection(section: SectionId) { go(section); }
  function handleSelectProject(id: string) { go(route.section, {}, id); }
  function openView(view: SavedViewRecord) {
    if (view.projectId && !projects.some(p => p.id === view.projectId)) {
      setError('The project for this saved view is unavailable.'); return;
    }
    if (Object.hasOwn(sections, view.section)) move({
      ...route, section: view.section as SectionId, project: view.projectId || route.project,
      range: validRange(view.filters?.dateRange), filters: cleanFilters(view.filters ?? {}),
    });
  }

  async function loadAuxiliary() {
    if (active.current.tenant !== activeTenantId || active.current.project !== activeProjectId) return;
    const [integrations, views] = await Promise.allSettled([ownveroRankApi.getIntegrationsStatus(activeProjectId), ownveroRankApi.listSavedViews()]);
    if (active.current.tenant !== activeTenantId || active.current.project !== activeProjectId) return;
    if (integrations.status === 'fulfilled') setIntegrations(integrations.value.integrations);
    if (views.status === 'fulfilled') setSavedViews(views.value.savedViews);
    else setError('Could not refresh saved views.');
  }
  async function loadAll(targetProjectId = activeProjectId) {
    if (active.current.tenant !== activeTenantId || active.current.project !== activeProjectId) return;
    const seq = ++generation.current;
    setActiveTenant(activeTenantId || null);
    setLoading(true); setError(null);
    try {
      const [list] = await Promise.all([ownveroRankApi.listProjects(), loadAuxiliary()]);
      if (generation.current !== seq) return;
      setProjects(list.projects);
      const chosen = list.projects.find(p => p.id === targetProjectId)?.id || list.projects[0]?.id || '';
      if (chosen !== active.current.project) {
        move({ ...active.current, project: chosen, filters: targetProjectId ? {} : active.current.filters }, false);
        return;
      }
      const response = chosen ? await ownveroRankApi.getOverview(chosen) : null;
      if (generation.current === seq) setOverview(response);
    } catch (err) {
      if (generation.current === seq) setError(err instanceof Error ? err.message : 'Unable to load workspace');
    } finally {
      if (generation.current === seq) setLoading(false);
    }
  }
  useEffect(() => {
    history.replaceState(null, '', routeQuery(active.current));
    void loadAll();
    return () => { generation.current++; };
  }, [activeTenantId, activeProjectId]);
  useEffect(() => {
    const update = () => move(parseRoute(location.search, tenants), false);
    function key(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault(); setPalette(v => !v);
      }
    }
    window.addEventListener('popstate', update);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('popstate', update); window.removeEventListener('keydown', key); };
  }, [session]);
  useEffect(() => { document.title = [sections[activeSection], project?.name, 'Ownvero Rank'].filter(Boolean).join(' · '); }, [activeSection, project]);

  async function saveView() {
    if (!saveName?.trim() || saving) return;
    setSaving(true); setSaveError('');
    try {
      const { savedView } = await ownveroRankApi.createSavedView({
        projectId: route.project || undefined, section: activeSection,
        name: saveName.trim(), filters: { ...cleanFilters(route.filters), dateRange },
      });
      if (active.current !== route) return;
      setSavedViews(items => [savedView, ...items]);
      setSaveName(null); setSaved(savedView.name);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save this view');
    } finally { setSaving(false); }
  }

  const commands = useMemo(() => {
    const items: { id: string; label: string; kind: string; run: () => void }[] = [];
    function add(kind: string, label: string, run: () => void) { items.push({ id: 'cmd_' + items.length, kind, label, run }); }
    for (const id of Object.keys(sections) as SectionId[]) add('Go to', sections[id], () => go(id));
    add('Review', 'Pending approvals', () => go('automation', { tab: 'approvals' }));
    add('Import', 'Keywords and backlinks', () => go('research', { tab: 'imports' }));
    add('Search Console', 'Search performance', () => go('research', { tab: 'performance' }));
    add('Research', 'Backlink history, local rankings and product offers', () => go('research', { tab: 'snapshots' }));
    add('Pages', 'Pages with declining ranks', () => go('pages', { segment: 'declining' }));
    add('Pages', 'Cited landing pages', () => go('pages', { segment: 'cited' }));
    add('Compare', 'Project portfolio', () => go('overview', { panel: 'portfolio' }));
    for (const item of savedViews) add('Saved view', item.name, () => openView(item));
    for (const p of projects) add('Project', p.name, () => go('overview', {}, p.id));
    for (const k of overview?.keywords ?? []) add('Keyword', k.term, () => go('research', { q: k.term, keywordId: k.id }));
    for (const o of overview?.opportunities ?? []) add('Priority', o.title, () => go('overview', { opportunity: o.id }));
    for (const p of overview?.prompts ?? []) add('Prompt', p.text, () => go('visibility', { prompt: p.text }));
    for (const a of overview?.audits ?? []) add('Audit', a.url, () => go('website', { tab: 'audits', audit: a.id }));
    return { items, bootstrap: () => items.slice(0, 13),
      search: (query: string) => items.filter(i => (i.kind + ' ' + i.label).toLowerCase().includes(query.toLowerCase())).slice(0, 35) };
  }, [route, projects, savedViews, overview]);

  const pending = overview?.approvals.filter(a => a.status === 'pending_approval') ?? [];
  const failed = overview?.jobs.filter(j => j.status === 'failed') ?? [];
  const activeWork = overview?.opportunities.filter(isActive).length ?? 0;
  const attention = pending.length + failed.length;
  const [minimised, setMinimised] = useState(() => readSetting('collapsed') === 'true');
  const collapsed = !small && minimised;
  const sideNav = (
    <Theme theme={themes[defaultThemeSlug]} mode="dark"><Card padding={0} height="100%">
    <SideNav collapsible={{ isCollapsed: collapsed, onCollapsedChange: v => {
      setMinimised(v);
      saveSetting('collapsed', String(v));
    } }}
      header={collapsed ? undefined : <Stack direction="horizontal" justify="between" align="center" paddingInline={2} paddingBlock={2}>
        <Stack direction="horizontal" gap={2} align="center">
          <img src="/icon.svg" width={28} height={28} alt="" />
          <Text type="large" size="xl" weight="bold">Ownvero Rank</Text>
        </Stack>
        <IconButton icon={<Icon icon={Plus} size="sm" />} variant="ghost" size="sm" label="Add a website" onClick={() => go('onboarding')} />
      </Stack>}
      topContent={collapsed ? undefined : <Stack gap={2} paddingInline={2}>
        {session.memberships.length > 1 && <Selector label="Workspace" isLabelHidden size="sm" value={activeTenantId}
          onChange={v => { if (typeof v === 'string') move({ ...route, section: 'overview', tenant: v, project: '', filters: {} }); }}
          options={session.memberships.map(m => ({ value: m.tenantId, label: m.tenantName }))} />}
        {!!projects.length && <Selector label="Project" isLabelHidden size="sm" value={activeProjectId}
          onChange={v => { if (typeof v === 'string') handleSelectProject(v); }}
          options={projects.map(p => ({ value: p.id, label: p.name }))} />}
        <Button icon={<Icon icon={Search} size="sm" />} variant="secondary" label="Search or jump   ⌘K" size="sm" onClick={() => setPalette(true)} />
      </Stack>}
      footer={collapsed ? undefined : <Stack gap={2} paddingInline={2} paddingBlock={2}>
        <Divider />
        <Stack direction="horizontal" align="center" justify="between">
          <Avatar name={session.user.name} size="sm"/>
          <Stack gap={0.5} maxWidth="65%">
            <Text weight="semibold" size="sm" maxLines={1}>{session.user.name}</Text>
            <Text color="secondary" size="xsm" maxLines={1}>{currentMembership?.tenantName} · {currentMembership?.role}</Text>
          </Stack>
          <IconButton label="Sign out" variant="ghost" icon={<Icon icon={LogOut} size="sm" />} onClick={() => { if (!dirty.current || window.confirm('Discard unsaved changes and sign out?')) void signOut(); }} />
        </Stack>
        <Stack direction="horizontal" gap={1} align="center">
          {(['light', 'dark', 'system'] as const).map((p, i) => (
            <Button key={p} label={['Light','Dark','System'][i]!}
              size="sm" variant={p === preference ? 'secondary' : 'ghost'} onClick={() => setPreference(p)} />
          ))}
        </Stack>
      </Stack>}>
      {groups.map(([name, ids]) => <SideNavSection key={name} title={name}>
        {ids.map(id => <SideNavItem key={id} label={sections[id]} icon={<Icon icon={icons[id]} size="sm" />}
          isSelected={id === activeSection} onClick={() => go(id)}
          endContent={id === 'opportunities' && activeWork ? <Token label={String(activeWork)} size="sm" />
            : id === 'automation' && pending.length ? <Token label={String(pending.length)} size="sm" /> : undefined} />)}
      </SideNavSection>)}
      {!!savedViews.length && <SideNavSection title="Saved views">
        {savedViews.slice(0, 6).map(v => <SideNavItem key={v.id} icon={<Icon icon={Bookmark} size="sm" />} label={v.name} onClick={() => openView(v)} />)}
      </SideNavSection>}
    </SideNav></Card></Theme>
  );
  const dates = <Selector label="Date range" isLabelHidden size="sm" value={dateRange}
    onChange={v => move({ ...route, range: validRange(v) })} options={ranges} />;
  const save = <Button label="Save view" variant="ghost" icon={<Icon icon={Bookmark} size="sm" />} size="sm" onClick={() => {
    setSaveError(''); setSaveName(sections[activeSection] + ' · ' + (route.filters.q || route.filters.tab || dateRange));
  }} />;
  const dated = ['overview', 'visibility', 'pages'].includes(activeSection);
  const topNav = <TopNav heading={<Stack direction="horizontal" align="center" gap={2} paddingInline={small ? 0 : 3}>
    {!small && project && <>
      <Button label={project.primaryDomain} variant="ghost" size="sm" onClick={() => go('overview')} />
      <Icon icon={ChevronRight} size="xsm" color="secondary" />
    </>}
    <Text as="h1" size={small ? 'base' : 'lg'} weight="semibold">{sections[activeSection]}</Text>
  </Stack>} endContent={<Stack direction="horizontal" gap={1} align="center">
    {small ? <IconButton label="Search" variant="ghost" icon={<Icon icon={Search} size="sm" />} onClick={() => setPalette(true)} /> : <>{dated && dates}{save}</>}
    <IconButton label="Refresh" size="sm" variant="ghost" icon={<Icon icon={RefreshCw} size="sm" />} isDisabled={loading} onClick={() => void loadAll()} />
    <IconButton label={`Notifications (${attention})`} variant="ghost" icon={<Icon icon={Bell} size="sm" color={attention ? 'accent' : 'primary'} />} onClick={() => setAlerts(true)} />
  </Stack>} />;

  return (
    <Theme theme={themes[defaultThemeSlug]} mode={mode}>
      <Navigation.Provider value={{ dirty, route, go, filter: (patch, push = false) => {
        if (active.current === route) move({ ...route, filters: cleanFilters({ ...route.filters, ...patch }) }, push);
      } }}>
      <V21Role.Provider value={currentMembership?.role}>
      <CommandPalette label="Search Ownvero Rank" isOpen={palette} onOpenChange={setPalette} searchSource={commands}
        onValueChange={id => commands.items.find(i => i.id === id)?.run()}
        renderItem={item => <Stack direction="horizontal" align="center" justify="between" gap={3}>
          <Text size="sm" maxLines={1}>{item.label}</Text><Text size="sm" color="secondary">{item.kind}</Text>
        </Stack>} />
      <Drawer label="Notifications" isOpen={alerts} onOpenChange={setAlerts} padding={5}>
        <Stack gap={4}>
          <Stack direction="horizontal" align="center" justify="between">
            <Text as="h2" weight="semibold">Needs attention</Text>
            <IconButton label="Close notifications" variant="ghost" icon={<Icon icon={X} />} onClick={() => setAlerts(false)} />
          </Stack>
          {!attention && <Text color="secondary">No pending approvals or failed jobs for this project.</Text>}
          {pending.map(item => <Stack key={item.id} gap={2}><Text weight="medium">{item.title}</Text>
            <Text size="sm" color="secondary">{item.summary}</Text>
            <Button label="Review approval" variant="secondary" onClick={() => go('automation', { tab: 'approvals' })} /><Divider />
          </Stack>)}
          {failed.slice(0, 20).map(job => <Stack key={job.id} gap={2}>
            <Text weight="medium">{job.type.replaceAll('_', ' ')} failed</Text>
            <Text size="sm">{job.errorMessage || 'No detail returned'} · {job.attempts} attempts</Text>
            <Button label="Inspect jobs" variant="secondary" onClick={() => go('automation', { tab: 'schedules' })} />
          </Stack>)}
        </Stack>
      </Drawer>
      <Dialog isOpen={saveName !== null} onOpenChange={open => { if (!open) setSaveName(null); }} padding={5}>
        <Stack gap={4}>
          <Text as="h2" weight="semibold">Save view</Text>
          <TextInput label="View name" value={saveName ?? ''} onChange={setSaveName} />
          {saveError && <Banner status="error" title="Unable to save" description={saveError} />}
          <Stack direction="horizontal" justify="end" gap={2}>
            <Button label="Cancel" variant="ghost" onClick={() => setSaveName(null)} />
            <Button label="Save" variant="primary" isDisabled={!saveName?.trim() || saving} onClick={() => void saveView()} />
          </Stack>
        </Stack>
      </Dialog>
      <AppShell variant="wash" sideNav={sideNav} topNav={topNav} contentPadding={small ? 3 : 6} height="fill">
        <Stack gap={5}>
          {small && <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={1}>
            {dated ? dates : <Text size="sm" maxLines={1}>{project?.primaryDomain}</Text>}{save}
          </Stack>}
          {error && <Banner status="error" title="Workspace update failed" description={error} />}
          {saved && <Banner status="success" title={`Saved “${saved}”`} />}
          {onboardingNotice && <Banner status="info" title="Website added" description={onboardingNotice} />}
          <React.Suspense fallback={<Stack gap={4}><Skeleton height={42}/><Skeleton height={328}/></Stack>}>
          {loading && !overview ? (
            <Stack gap={4} aria-label="Loading workspace"><Skeleton height={42} /><Skeleton height={108} /><Skeleton height={328} /></Stack>
          ) : activeSection === 'onboarding' ? (
            <OnboardingView
              onCancel={projects.length ? () => setActiveSection('overview') : undefined}
              onCreated={(id, result) => {
                setError(null);
                go('overview', {}, id);
                setOnboardingNotice(
                  `Workspace created for ${result.project.name}: ${result.initialAudit.completed} page(s) audited, ${result.portfolio.keywords} keywords & ${result.portfolio.prompts} prompts seeded.${result.monitoring.status === 'needs_provider_key' ? ' Add an AI provider key in Settings → Integrations to enable live AI citation monitoring.' : ''}`,
                );
              }}
            />
          ) : activeSection === 'settings' ? (
            <SettingsSection
              key={activeTenantId + activeProjectId}
              projects={projects}
              activeProjectId={activeProjectId}
              membershipRole={currentMembership?.role}
              integrations={integrations}
              savedViews={savedViews}
              onSelectProject={(id) => void handleSelectProject(id)}
              onNavigate={(s) => setActiveSection(s as SectionId)}
              onRefreshAll={() => loadAll(activeProjectId)}
              onRefreshIntegrations={loadAuxiliary}
              onRefreshSavedViews={loadAuxiliary}
            />
          ) : !overview ? (
            error ? null : (
              <EmptyState
                title="No projects yet"
                description="Enter a website address. Ownvero Rank reads the site, shows what it found, and starts auditing once you confirm."
                actions={<Button label="Add a website" variant="primary" onClick={() => setActiveSection('onboarding')} />}
              />
            )
          ) : (
            <React.Fragment key={activeTenantId + activeProjectId}>
              {activeSection === 'overview' && (
                <OverviewSection
                  viewer={session.user}
                  data={overview}
                  dateRange={dateRange}
                  projects={projects}
                  onNavigate={(s) => setActiveSection(s as SectionId)}
                  onDraftOpportunity={(opp) => {
                    setContentPrefill({
                      opportunityId: opp.id,
                      title: opp.title,
                      targetUrl: opp.targetUrl ?? `https://${overview.project.primaryDomain}/`,
                      targetQuery: opp.targetQuery ?? opp.title,
                      briefNote: opp.proposedSolution ?? opp.summary,
                    });
                    setActiveSection('content');
                  }}
                  onRefresh={() => loadAll(activeProjectId)}
                />
              )}
              {activeSection === 'pages' && <Pages data={overview} onRefresh={() => loadAll(activeProjectId)} />}
              {activeSection === 'research' && (
                <ResearchSection
                  filters={route.filters}
                  onFiltersChange={(next) => {
                    const opening = Boolean(next.keywordId && next.keywordId !== route.filters.keywordId);
                    move({ ...route, filters: cleanFilters(next) }, opening || next.tab !== route.filters.tab);
                  }}
                  data={overview}
                  onRefresh={() => loadAll(activeProjectId)}
                  onNavigate={(s) => setActiveSection(s as SectionId)}
                />
              )}
              {activeSection === 'visibility' && (
                <VisibilitySection
                  data={overview}
                  integrations={integrations}
                  onRefresh={() => loadAll(activeProjectId)}
                  onNavigate={(s) => setActiveSection(s as SectionId)}
                />
              )}
              {activeSection === 'website' && (
                <WebsiteSection data={overview} onRefresh={() => loadAll(activeProjectId)} />
              )}
              {activeSection === 'opportunities' && (
                <OpportunitiesSection
                  data={overview}
                  onRefresh={() => loadAll(activeProjectId)}
                  userId={session.user.id}
                  onDraftInContent={(opp) => {
                    setContentPrefill({
                      opportunityId: opp.id,
                      title: opp.title,
                      targetUrl: opp.targetUrl ?? `https://${overview.project.primaryDomain}/`,
                      targetQuery: opp.targetQuery ?? opp.title,
                      briefNote: opp.proposedSolution ?? opp.summary,
                    });
                    setActiveSection('content');
                  }}
                  onTestInAutomation={(opp) => {
                    setLabPrefill({ query: opp.targetQuery ?? opp.title });
                    setActiveSection('automation');
                  }}
                />
              )}
              {activeSection === 'content' && (
                <ContentSection
                  data={overview}
                  prefill={contentPrefill}
                  onRefresh={() => loadAll(activeProjectId)}
                  onNavigate={(s) => setActiveSection(s as SectionId)}
                />
              )}
              {activeSection === 'automation' && (
                <AutomationSection
                  membershipRole={currentMembership?.role}
                  data={overview}
                  labPrefill={labPrefill}
                  onRefresh={() => loadAll(activeProjectId)}
                  onNavigate={(s) => setActiveSection(s as SectionId)}
                />
              )}
              {activeSection === 'reports' && (
                <ReportsSection data={overview} onRefresh={() => loadAll(activeProjectId)} />
              )}
            </React.Fragment>
          )}
          </React.Suspense>
        </Stack>
      </AppShell>
      </V21Role.Provider>
      </Navigation.Provider>
    </Theme>
  );
}
