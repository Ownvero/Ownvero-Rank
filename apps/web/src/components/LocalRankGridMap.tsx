import { Card } from '@astryxdesign/core/Card';
import { Stack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { Token } from '@astryxdesign/core/Token';

export interface LocalGridPoint {
  index: number;
  business: string;
  query: string;
  location: string;
  lat: number;
  lng: number;
  rank: number | null;
  priorRank: number | null;
  state: string;
}

/**
 * Deterministic coordinate-based Local Rank Grid visualisation (zero external tile dependencies).
 * Maps decimal latitude/longitude observations onto a responsive SVG grid, using semantic
 * Astryx color tokens and rendering unobserved points explicitly as "—".
 */
export function LocalRankGridMap({
  points,
  onSelect,
}: {
  points: readonly LocalGridPoint[];
  onSelect: (rowIndex: number) => void;
}) {
  const valid = points.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  if (valid.length === 0) return null;

  const minLat = Math.min(...valid.map((p) => p.lat));
  const maxLat = Math.max(...valid.map((p) => p.lat));
  const minLng = Math.min(...valid.map((p) => p.lng));
  const maxLng = Math.max(...valid.map((p) => p.lng));

  const latSpan = maxLat - minLat || 0.01;
  const lngSpan = maxLng - minLng || 0.01;

  const pad = 42;
  const width = 520;
  const height = 280;
  const plotW = width - pad * 2;
  const plotH = height - pad * 2;

  const pinColor = (rank: number | null): string => {
    if (rank === null) return 'var(--color-text-tertiary)';
    if (rank <= 3) return 'var(--color-status-success)';
    if (rank <= 10) return 'var(--color-status-warning)';
    return 'var(--color-status-error)';
  };

  return (
    <Card padding={4}>
      <Stack gap={3}>
        <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
          <Stack gap={1}>
            <Text weight="semibold" size="sm">Local search rank grid map</Text>
            <Text size="xsm" color="secondary">
              Plotted from imported decimal coordinates. Missing ranks stay blank (—). Select a point to inspect evidence.
            </Text>
          </Stack>
          <Stack direction="horizontal" gap={1} wrap="wrap">
            <Token size="sm" label="Top 3" />
            <Token size="sm" label="4–10" />
            <Token size="sm" label="11+" />
            <Token size="sm" label="— Unobserved" />
          </Stack>
        </Stack>
        <svg
          role="img"
          aria-label="Local search coordinate rank grid"
          viewBox={`0 0 ${width} ${height}`}
          style={{
            width: '100%',
            maxHeight: '18rem',
            background: 'var(--color-bg-secondary)',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--color-border-primary)',
          }}
        >
          {[0.25, 0.5, 0.75].map((f) => (
            <g key={f}>
              <line
                x1={pad}
                y1={pad + plotH * f}
                x2={width - pad}
                y2={pad + plotH * f}
                stroke="var(--color-border-primary)"
                strokeDasharray="3 3"
              />
              <line
                x1={pad + plotW * f}
                y1={pad}
                x2={pad + plotW * f}
                y2={height - pad}
                stroke="var(--color-border-primary)"
                strokeDasharray="3 3"
              />
            </g>
          ))}
          {valid.slice(0, 120).map((pt) => {
            const x = pad + ((pt.lng - minLng) / lngSpan) * plotW;
            const y = pad + (1 - (pt.lat - minLat) / latSpan) * plotH;
            const label = pt.rank === null ? '—' : String(pt.rank);
            return (
              <g
                key={pt.index}
                role="button"
                tabIndex={0}
                aria-label={`${pt.business} at ${pt.location}: rank ${pt.rank ?? 'unobserved'}`}
                onClick={() => onSelect(pt.index)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect(pt.index);
                  }
                }}
                style={{ cursor: 'pointer' }}
              >
                <circle cx={x} cy={y} r={14} fill={pinColor(pt.rank)} opacity={0.92} />
                <text
                  x={x}
                  y={y + 4}
                  textAnchor="middle"
                  fill="var(--color-bg-primary)"
                  fontSize="11"
                  fontWeight="600"
                >
                  {label}
                </text>
              </g>
            );
          })}
        </svg>
      </Stack>
    </Card>
  );
}
