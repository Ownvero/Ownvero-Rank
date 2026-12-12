export type WindowKey = '7d' | '30d' | '90d' | 'all';
export type EvidenceSource = 'live_observed' | 'imported' | 'demo_seed';

export interface PeriodMetrics {
  observations: number;
  mentions: number;
  citations: number;
  recommendations: number;
  pages: number;
  readiness: number | null;
  events: number;
  conversions: number;
  conversionValue: number;
  lastEvidence: string | null;
}
export interface ProjectSummary {
  projectId: string;
  source: EvidenceSource;
  current: PeriodMetrics;
  previous: PeriodMetrics | null;
  priorities: number;
  approvals: number;
}
export interface Portfolio {
  asOf: string;
  range: WindowKey;
  projects: ProjectSummary[];
}
