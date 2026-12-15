import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Grid } from '@astryxdesign/core/Grid';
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

function rankTokenColor(rank: number | null): 'green' | 'yellow' | 'red' | 'gray' {
  if (rank === null) return 'gray';
  if (rank <= 3) return 'green';
  if (rank <= 10) return 'yellow';
  return 'red';
}

/**
 * Deterministic coordinate-based Local Rank Grid visualisation (zero external tile dependencies).
 * Orders decimal latitude/longitude observations North-to-South and West-to-East inside a pure
 * Astryx Grid using semantic Token colors, rendering unobserved ranks explicitly as "—".
 */
export function LocalRankGridMap({
  points,
  onSelect,
}: {
  points: readonly LocalGridPoint[];
  onSelect: (rowIndex: number) => void;
}) {
  const valid = points
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
    .slice()
    .sort((a, b) => (b.lat !== a.lat ? b.lat - a.lat : a.lng - b.lng));
  if (valid.length === 0) return null;

  const minLat = Math.min(...valid.map((p) => p.lat));
  const maxLat = Math.max(...valid.map((p) => p.lat));
  const minLng = Math.min(...valid.map((p) => p.lng));
  const maxLng = Math.max(...valid.map((p) => p.lng));

  return (
    <Card padding={4}>
      <Stack gap={3}>
        <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
          <Stack gap={1}>
            <Text weight="semibold" size="sm">Local search rank grid map</Text>
            <Text size="xsm" color="secondary">
              Ordered North→South, West→East from imported decimal coordinates ({minLat.toFixed(4)}°..{maxLat.toFixed(4)}° N, {minLng.toFixed(4)}°..{maxLng.toFixed(4)}° E). Missing ranks stay blank (—).
            </Text>
          </Stack>
          <Stack direction="horizontal" gap={1} wrap="wrap">
            <Token size="sm" color="green" label="Top 3" />
            <Token size="sm" color="yellow" label="4–10" />
            <Token size="sm" color="red" label="11+" />
            <Token size="sm" color="gray" label="— Unobserved" />
          </Stack>
        </Stack>
        <Grid columns={{ minWidth: 160, max: 5 }} gap={2}>
          {valid.slice(0, 60).map((pt) => {
            const rankText = pt.rank === null ? '—' : `#${pt.rank}`;
            const deltaText =
              pt.rank !== null && pt.priorRank !== null
                ? pt.priorRank - pt.rank === 0
                  ? '0'
                  : pt.priorRank - pt.rank > 0
                    ? `+${pt.priorRank - pt.rank}`
                    : `${pt.priorRank - pt.rank}`
                : '—';
            return (
              <Card key={pt.index} padding={2}>
                <Stack gap={1.5}>
                  <Stack direction="horizontal" justify="between" align="center" gap={1}>
                    <Token
                      size="sm"
                      color={rankTokenColor(pt.rank)}
                      label={rankText}
                      description={`Rank ${pt.rank ?? 'unobserved'} at ${pt.location}`}
                    />
                    <Text size="xsm" color="secondary">
                      Δ {deltaText}
                    </Text>
                  </Stack>
                  <Text size="xsm" weight="medium">
                    {pt.location || pt.business}
                  </Text>
                  <Text size="xsm" color="secondary">
                    {pt.lat.toFixed(4)}, {pt.lng.toFixed(4)}
                  </Text>
                  <Button
                    size="sm"
                    variant="ghost"
                    label="Inspect point"
                    onClick={() => onSelect(pt.index)}
                  />
                </Stack>
              </Card>
            );
          })}
        </Grid>
      </Stack>
    </Card>
  );
}

