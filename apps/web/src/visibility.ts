import type { OverviewResponse, ProjectRecord } from './api.js';
import { percentage } from './evidence.js';

// The overview returns the stored language and detection spans even on older clients.
export type Answer = OverviewResponse['observations'][number] & {
  language?: string;
  rawResponseRestricted?: boolean;
  brandDetection?: { matchedAliases?: string[]; evidenceSpans?: string[] };
};
type Citation = Answer['citations'][number];
type Rival = ProjectRecord['competitors'][number];

export function surface(id: string) {
  const names = new Map([
    ['chatgpt', 'ChatGPT'], ['perplexity', 'Perplexity'], ['gemini', 'Gemini'], ['claude', 'Claude'],
    ['google_ai_overviews', 'AI Overviews'], ['google_ai_mode', 'AI Mode'], ['grok', 'Grok'], ['copilot', 'Copilot'],
  ]);
  return names.get(id) ?? id.replaceAll('_', ' ');
}

export function pct(count: number, denominator: number) {
  const value = percentage(count, denominator);
  return value == null ? '—' : value + '%';
}

export function citationLink(url: string) {
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return null;
    return parsed;
  } catch { return null; }
}

function cleanDomain(name: string) {
  return name.toLowerCase().trim().replace(/^www\./, '').replace(/\.$/, '');
}

export function citationDomain(citation: Citation) {
  // Prefer the actual host over a stale display label in historical records.
  return cleanDomain(citationLink(citation.url)?.hostname || citation.normalizedDomain) || 'Unclassified';
}

function attributedTo(domain: string, c: Citation, rivals: Rival[]) {
  if (c.belongsToBrand) return null;
  const tracked = rivals.find(r => {
    if (!r.domain) return false;
    const host = cleanDomain(r.domain);
    return domain === host || domain.endsWith('.' + host);
  });
  return tracked?.name || c.belongsToCompetitor || null;
}

export type EvidenceRow = {
  answer: Answer;
  hosts: Set<string>;
  rivals: Set<string>;
  gap: boolean;
  linkCount: number;
};

export type SourceRow = {
  name: string;
  domains: Set<string>;
  category: string;
  links: number;
  answers: Set<string>;
  gaps: Set<string>;
  shared: Set<string>;
  owner: string;
};

function newSource(name: string, owner: string, category = ''): SourceRow {
  return { name, domains: new Set(), category, links: 0, answers: new Set(), gaps: new Set(), shared: new Set(), owner };
}

function addLink(group: SourceRow, domain: string, answer: Answer) {
  group.links++;
  group.domains.add(domain);
  group.answers.add(answer.id);
  if (answer.cited) group.shared.add(answer.id);
  else group.gaps.add(answer.id);
}

export function visibilityEvidence(answers: Answer[], competitors: Rival[]) {
  // Assign a host to the most specific configured domain. One source can
  // appear several times in a response but reaches that response only once.
  const rivals = [...competitors].sort((a, b) => (b.domain?.length || 0) - (a.domain?.length || 0));
  const domains = new Map<string, SourceRow>();
  const publishers = new Map(competitors.map(r => [r.name, newSource(r.name, 'Competitor')]));
  const owned = newSource('Your domains', 'Owned');
  let totalLinks = 0;
  const rows: EvidenceRow[] = [];
  const prompts = new Map<string, EvidenceRow[]>();
  for (const answer of answers) {
    const urls = new Set<string>();
    const hosts = new Set<string>();
    const names = new Set<string>();
    for (const c of answer.citations) {
      if (urls.has(c.url)) continue;
      urls.add(c.url);
      const domain = citationDomain(c);
      hosts.add(domain);
      const rival = attributedTo(domain, c, rivals);
      const owner = c.belongsToBrand ? 'Owned' : rival || 'Other';
      const group = domains.get(domain) ?? newSource(domain, owner, c.domainCategory);
      if (group.owner !== owner) group.owner = 'Mixed';
      if (group.category !== c.domainCategory) group.category = 'mixed';
      domains.set(domain, group);
      addLink(group, domain, answer);
      if (c.belongsToBrand) addLink(owned, domain, answer);
      if (rival) {
        names.add(rival);
        const record = publishers.get(rival) ?? newSource(rival, 'Recorded competitor');
        publishers.set(rival, record);
        addLink(record, domain, answer);
      }
    }
    totalLinks += urls.size;
    const row = { answer, hosts, rivals: names, gap: !answer.cited && names.size > 0, linkCount: urls.size };
    rows.push(row);
    if (!prompts.has(answer.query)) prompts.set(answer.query, []);
    prompts.get(answer.query)!.push(row);
  }
  const ranked = (a: SourceRow, b: SourceRow) => b.links - a.links || a.name.localeCompare(b.name);
  return { rows, totalLinks, domains: [...domains.values()].sort(ranked), owned, prompts,
    competitors: [...publishers.values()].sort(ranked), gaps: rows.filter(row => row.gap) };
}

export function matchesFor(answer: Answer, sample: Answer[]) {
  // Keep the comparison pool independent of any current surface or gap filter.
  // Cross-engine contrasts are descriptive, never changes over time.
  return sample.filter(o => o.id !== answer.id && o.query === answer.query && o.dataOrigin === answer.dataOrigin &&
    o.market === answer.market && o.language === answer.language)
    .sort((a, b) => Number(b.engine === answer.engine) - Number(a.engine === answer.engine) ||
      Math.abs(Date.parse(a.observedAt) - Date.parse(answer.observedAt)) - Math.abs(Date.parse(b.observedAt) - Date.parse(answer.observedAt)));
}

export function compareCitations(first: Answer, second: Answer) {
  const left = new Set(first.citations.map(c => c.url));
  const right = new Set(second.citations.map(c => c.url));
  return {
    shared: [...left].filter(url => right.has(url)),
    firstOnly: [...left].filter(url => !right.has(url)),
    secondOnly: [...right].filter(url => !left.has(url)),
  };
}


export function filterEvidence(rows: EvidenceRow[], filters: Record<string, unknown>) {
  return rows.filter(({ answer, gap, rivals, hosts }) => {
    if (typeof filters.domain === 'string' && !hosts.has(filters.domain)) return false;
    if (typeof filters.category === 'string' && !rivals.has(filters.category)) return false;
    switch (filters.metric) {
      case 'cited': return answer.cited;
      case 'uncited': return !answer.cited;
      case 'mentioned': return answer.mentioned;
      case 'recommended': return answer.recommended;
      case 'unlinked': return answer.mentioned && !answer.cited;
      case 'gap': return gap;
      default: return true;
    }
  });
}
