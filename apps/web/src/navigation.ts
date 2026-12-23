import { createContext, useContext, useEffect, useState } from 'react';
import type { WindowKey } from '@ownvero-rank/contracts';

export const sections = {
  overview: 'Overview', research: 'Research', pages: 'Pages', visibility: 'Visibility', website: 'Website',
  opportunities: 'Opportunities', content: 'Content', automation: 'Automation',
  reports: 'Reports', settings: 'Settings', onboarding: 'Add a website',
} as const;
export type Section = keyof typeof sections;
export type Filters = Record<string, unknown>;
export interface Route {
  section: Section;
  project: string;
  tenant: string;
  range: WindowKey;
  filters: Filters;
}
const keys = ['tab', 'dataset', 'snapshot', 'q', 'intent', 'origin', 'movement', 'sort', 'page', 'columns', 'keywordId',
  'source', 'engine', 'answer', 'opportunity', 'category', 'panel', 'chart', 'metric', 'prompt', 'audit', 'cohort',
  'dimension', 'focus', 'term', 'period', 'offsetPage', 'crawl', 'baseline', 'issue', 'change',
  'compare', 'domain', 'pageKey', 'segment', 'layout', 'insight', 'group', 'priorityState', 'owner'];
export function cleanFilters(filters: Filters): Record<string, string> {
  return Object.fromEntries(keys.flatMap(key => {
    const value = filters[key];
    return typeof value === 'string' && value && value.length <= 512 ? [[key, value]] : [];
  }));
}
export function validRange(value: unknown): WindowKey {
  return value === '7d' || value === '90d' || value === 'all' ? value : '30d';
}
export function readSetting(key: string) {
  try { return localStorage.getItem('ownvero-rank.' + key) ?? ''; } catch { return ''; }
}
export function saveSetting(key: string, value: string) {
  try { localStorage.setItem('ownvero-rank.' + key, value); } catch { /* Session-only preference. */ }
}
export function parseRoute(search: string, memberships: string[], fallbackProject = '', fallbackTenant = ''): Route {
  const params = new URLSearchParams(search);
  const section = params.get('section') ?? '';
  const tenant = params.get('tenant') || fallbackTenant;
  return {
    section: Object.hasOwn(sections, section) ? section as Section : 'overview',
    tenant: memberships.includes(tenant) ? tenant : memberships[0] ?? '',
    project: params.get('project') || fallbackProject,
    range: validRange(params.get('range')),
    filters: cleanFilters(Object.fromEntries(params)),
  };
}
export function routeQuery(route: Route) {
  const params = new URLSearchParams({ section: route.section, tenant: route.tenant, range: route.range });
  if (route.project) params.set('project', route.project);
  for (const [key, value] of Object.entries(cleanFilters(route.filters))) params.set(key, value);
  return '?' + params.toString();
}

export type Navigate = (section: Section, filters?: Filters, project?: string) => void;
export const Navigation = createContext<{
  dirty: { current: boolean }; route: Route; go: Navigate; filter: (patch: Filters, push?: boolean) => void;
} | null>(null);

export function useNavigation() {
  const nav = useContext(Navigation);
  if (!nav) throw new Error('Navigation context missing');
  return nav;
}
export function useTab<T extends string>(allowed: readonly T[]): [T, (tab: T) => void] {
  const { route, filter } = useNavigation();
  const tab = route.filters.tab as T;
  return [allowed.includes(tab) ? tab : allowed[0]!, value => filter({ tab: value }, true)];
}
export type Preference = 'system' | 'light' | 'dark';
export function useMedia(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const listener = window.matchMedia(query);
    const update = () => setMatches(listener.matches);
    update();
    listener.addEventListener('change', update);
    return () => listener.removeEventListener('change', update);
  }, [query]);
  return matches;
}
export function useAppearance() {
  const [preference, setValue] = useState<Preference>(() => {
    const stored = readSetting('appearance');
    return stored === 'dark' || stored === 'light' ? stored : 'system';
  });
  const isDark = useMedia('(prefers-color-scheme: dark)');
  const mode = preference === 'system' ? isDark ? 'dark' : 'light' : preference;
  return { preference, mode, setPreference(value: Preference) {
    saveSetting('appearance', value);
    setValue(value);
  } };
}
