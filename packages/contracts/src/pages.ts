import type { EvidenceSource, WindowKey } from './portfolio.js';

export type PageSegment = 'all' | 'declining' | 'fix' | 'near' | 'cited' | 'converting' | 'unreviewed' | 'coverage' | 'attention';
export type PageRecord = {
  key: string;
  url: string;
  title: string | null;
  auditId: string | null;
  audited: string | null;
  readiness: number | null;
  status: number | null;
  issues: number | null;
  terms: number;
  bestRank: number | null;
  near: number;
  losing: number;
  citations: number;
  domains: number;
  conversions: number;
  revenue: number | null;
  clicks: number | null;
  impressions: number | null;
  task: string | null;
}
export interface PageInventory {
  source: EvidenceSource;
  range: WindowKey;
  from: string | null;
  asOf: string;
  latestImport: string | null;
  total: number;
  page: number;
  size: number;
  counts: Record<PageSegment,number>;
  rows: PageRecord[];
  canEdit: boolean;
}
export interface PageInvestigation {
  latestImport: string | null;
  page: PageRecord;
  advice: { title: string; reason: string; next: string; verify: string };
  terms: Array<{id: string; term: string; rank: number | null; previous: number | null}>;
  answers: Array<{id: string; query: string; engine: string; date: string}>;
  issues: Array<{code:string; message:string; recommendation:string; severity:string}>;
  sources: Array<{domain:string; anchor:string | null}>;
  events: Array<{channel:string; date:string; value:number}>;
  searches: Array<{query:string; clicks:number; impressions:number}>;
  canEdit: boolean;
}
