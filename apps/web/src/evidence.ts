import type { EvidenceSource, WindowKey } from '@ownvero-rank/contracts';
import type { OverviewResponse } from './api.js';

export function evidenceSource(data: OverviewResponse, value: unknown): EvidenceSource {
  if (value === 'imported' || value === 'live_observed' || value === 'demo_seed') return value;
  return data.project.dataOrigin === 'demo_seed' ? 'demo_seed' : 'live_observed';
}
export const sources = [
  { value: 'live_observed', label: 'Live observations' },
  { value: 'imported', label: 'Imported evidence' },
  { value: 'demo_seed', label: 'Demo data' },
];
export function selectAnswers(data: OverviewResponse, range: WindowKey, source: EvidenceSource, asOf = Date.now()) {
  const start = range === 'all' ? -Infinity : asOf - parseInt(range, 10) * 86400000;
  return data.observations.filter(obs => {
    const time = Date.parse(obs.observedAt);
    return obs.dataOrigin === source && time >= start && time <= asOf &&
      obs.engine !== 'google_organic' && obs.engine !== 'bing_organic';
  });
}
export function percentage(n: number, d: number) {
  return d ? Math.round(n * 1000 / d) / 10 : null;
}
export const dateLabel = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const money = (amount: number, currency: string) => {
  try { return new Intl.NumberFormat('en-GB', { style: 'currency', currency, maximumFractionDigits: 2, minimumFractionDigits: 0 }).format(amount / 100); }
  catch { return (amount / 100).toLocaleString('en-GB') + ' ' + currency; }
};
