import { View } from 'react-native';

import { ContentStack, Inline } from '../../layout/content-stack';
import { cn } from '../../utils';
import { Spinner } from '../loading/spinner';
import { Typography } from '../typography';

export const STORAGE_BREAKDOWN_TONES = [
  'chart-1',
  'chart-2',
  'chart-3',
  'chart-4',
  'warning',
  'chart-5',
] as const;

export type StorageBreakdownTone = (typeof STORAGE_BREAKDOWN_TONES)[number];

/** Complete static utility classes so Uniwind compiles every semantic token for light and dark. */
const segmentFillClasses: Record<StorageBreakdownTone, string> = {
  'chart-1': 'bg-chart-1',
  'chart-2': 'bg-chart-2',
  'chart-3': 'bg-chart-3',
  'chart-4': 'bg-chart-4',
  warning: 'bg-warning',
  'chart-5': 'bg-chart-5',
};

const MIN_VISIBLE_SHARE = 0.025;

export type StorageBreakdownSegment = {
  id: string;
  label: string;
  value: number;
  formattedValue: string;
  tone: StorageBreakdownTone;
  accessibilityLabel?: string;
};

export type StorageBreakdownShare = {
  id: string;
  tone: StorageBreakdownTone;
  share: number;
  ratio: number;
};

export type StorageBreakdownSwatchProps = {
  tone: StorageBreakdownTone;
  size?: 'sm' | 'md';
  testID?: string;
};

export type StorageBreakdownBarProps = {
  segments: readonly StorageBreakdownSegment[];
  totalLabel?: string;
  totalValue?: string;
  totalAccessibilityLabel?: string;
  loading?: boolean;
  loadingLabel?: string;
  emptyLabel?: string;
  showLegend?: boolean;
  accessibilityLabel?: string;
  testID?: string;
};

/**
 * Computes visual segment flex shares from positive byte counts.
 * Non-zero segments keep a small floor so smaller categories remain visible beside large ones,
 * while zero or invalid values are omitted from the segmented track.
 */
export function computeSegmentShares(
  segments: readonly Pick<StorageBreakdownSegment, 'id' | 'tone' | 'value'>[],
): StorageBreakdownShare[] {
  const positive = segments
    .filter((segment) => Number.isFinite(segment.value) && segment.value > 0)
    .map((segment) => ({
      id: segment.id,
      tone: segment.tone,
      value: segment.value,
    }));

  if (positive.length === 0) return [];

  const total = positive.reduce((sum, segment) => sum + segment.value, 0);
  if (total <= 0) return [];

  const floor = Math.min(MIN_VISIBLE_SHARE, 1 / positive.length);
  const raw = positive.map((segment) => ({
    ...segment,
    ratio: segment.value / total,
  }));

  const belowFloor = raw.filter((segment) => segment.ratio < floor);
  if (belowFloor.length === 0) {
    return raw.map((segment) => ({
      id: segment.id,
      tone: segment.tone,
      share: segment.ratio,
      ratio: segment.ratio,
    }));
  }

  const floorPool = belowFloor.length * floor;
  const remainingPool = Math.max(0, 1 - floorPool);
  const aboveFloorTotal = raw
    .filter((segment) => segment.ratio >= floor)
    .reduce((sum, segment) => sum + segment.ratio, 0);

  return raw.map((segment) => ({
    id: segment.id,
    tone: segment.tone,
    ratio: segment.ratio,
    share:
      segment.ratio < floor
        ? floor
        : aboveFloorTotal > 0
          ? (segment.ratio / aboveFloorTotal) * remainingPool
          : floor,
  }));
}

function StorageBreakdownSwatch({ tone, size = 'md', testID }: StorageBreakdownSwatchProps) {
  return (
    <View
      accessibilityElementsHidden
      className={cn(
        'shrink-0 rounded-full',
        size === 'sm' ? 'size-2' : 'size-2.5',
        segmentFillClasses[tone],
      )}
      importantForAccessibility="no-hide-descendants"
      testID={testID}
    />
  );
}

function StorageBreakdownBarRoot({
  segments,
  totalLabel,
  totalValue,
  totalAccessibilityLabel,
  loading = false,
  loadingLabel,
  emptyLabel,
  showLegend = true,
  accessibilityLabel,
  testID,
}: StorageBreakdownBarProps) {
  const shares = loading ? [] : computeSegmentShares(segments);
  const hasUsage = shares.length > 0;
  const summaryLabel =
    accessibilityLabel ??
    segments.map((segment) => `${segment.label} ${segment.formattedValue}`).join(', ');

  return (
    <ContentStack gap="item" testID={testID}>
      {totalLabel !== undefined || totalValue !== undefined ? (
        <Inline align="baseline" gap="item" justify="between">
          {totalLabel !== undefined ? (
            <Typography.Description fit="shrink">{totalLabel}</Typography.Description>
          ) : null}
          {loading ? (
            <Inline gap="compact">
              <Spinner size="sm" />
              {loadingLabel ? <Typography.Caption>{loadingLabel}</Typography.Caption> : null}
            </Inline>
          ) : totalValue !== undefined ? (
            <Typography.SectionTitle
              accessibilityLabel={totalAccessibilityLabel}
              format="numeric"
              testID={testID ? `${testID}-total` : 'storage-breakdown-total'}
            >
              {totalValue}
            </Typography.SectionTitle>
          ) : null}
        </Inline>
      ) : null}

      <View
        accessible
        accessibilityLabel={loading ? (loadingLabel ?? summaryLabel) : summaryLabel}
        accessibilityRole={loading ? 'progressbar' : 'summary'}
        className="h-2.5 flex-row gap-0.5 overflow-hidden rounded-full bg-secondary"
        testID={testID ? `${testID}-track` : 'storage-breakdown-track'}
      >
        {shares.map((segment) => (
          <View
            key={segment.id}
            accessibilityElementsHidden
            className={segmentFillClasses[segment.tone]}
            importantForAccessibility="no-hide-descendants"
            style={{ flex: segment.share }}
            testID={`storage-breakdown-segment-${segment.id}`}
          />
        ))}
      </View>

      {!loading && !hasUsage && emptyLabel ? (
        <Typography.Caption testID="storage-breakdown-empty">{emptyLabel}</Typography.Caption>
      ) : null}

      {showLegend && segments.length > 0 ? (
        <View
          className="flex-row flex-wrap gap-x-4 gap-y-2"
          testID={testID ? `${testID}-legend` : 'storage-breakdown-legend'}
        >
          {segments.map((segment) => (
            <View
              key={segment.id}
              accessible
              accessibilityLabel={
                segment.accessibilityLabel ?? `${segment.label}: ${segment.formattedValue}`
              }
              className="flex-row items-center gap-1.5"
              testID={`storage-breakdown-legend-${segment.id}`}
            >
              <StorageBreakdownSwatch size="sm" tone={segment.tone} />
              <Typography.Caption fit="shrink" numberOfLines={1}>
                {segment.label}
              </Typography.Caption>
              <Typography.Caption format="numeric" tone="default">
                {segment.formattedValue}
              </Typography.Caption>
            </View>
          ))}
        </View>
      ) : null}
    </ContentStack>
  );
}

StorageBreakdownBarRoot.displayName = 'StorageBreakdownBar';
StorageBreakdownSwatch.displayName = 'StorageBreakdownBar.Swatch';

export const StorageBreakdownBar = Object.assign(StorageBreakdownBarRoot, {
  Swatch: StorageBreakdownSwatch,
});
