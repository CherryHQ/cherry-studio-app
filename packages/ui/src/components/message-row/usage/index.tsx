import InfoIcon from '@cherrystudio/app-icons/icons/info';
import { Button } from '@ui/components/button';
import { Typography } from '@ui/components/typography';
import { Glyph } from '@ui/components/typography/glyph';
import { useState } from 'react';
import { Text, View } from 'react-native';

const USAGE_TEXT_HIT_SLOP = { bottom: 9, left: 4, right: 9, top: 9 } as const;

export type MessageUsageProps = {
  accessibilityHint?: string;
  accessibilityLabel: string;
  /** Ordered single-line summaries from richest to most compact; empty renders an info icon. */
  candidates: readonly string[];
  onPress: () => void;
  testID?: string;
};

/**
 * Picks the richest candidate that fits within `availableWidth`, or `null` when even the shortest
 * candidate overflows and the trigger should collapse to an icon button. `null` width means the
 * slot has not been measured yet, so the richest candidate remains optimistic on the first frame.
 */
export function selectFittingUsageCandidateIndex(
  availableWidth: number | null,
  candidates: readonly string[],
  measuredWidths: ReadonlyMap<string, number>,
): number | null {
  if (candidates.length === 0) return null;
  if (availableWidth === null) return 0;

  const usableWidth = Math.floor(availableWidth);
  if (usableWidth <= 0) return null;

  for (let index = 0; index < candidates.length; index += 1) {
    const measuredWidth = measuredWidths.get(candidates[index]!);
    if (measuredWidth === undefined || measuredWidth <= 0) return index;
    if (Math.ceil(measuredWidth) <= usableWidth) return index;
  }

  return null;
}

/**
 * Right-aligned single-line footer usage trigger that steps down semantically as horizontal space
 * tightens instead of wrapping the footer or truncating numbers mid-label.
 */
export function MessageUsage({
  accessibilityHint,
  accessibilityLabel,
  candidates,
  onPress,
  testID,
}: MessageUsageProps) {
  const [availableWidth, setAvailableWidth] = useState<number | null>(null);
  const [widths, setWidths] = useState<ReadonlyMap<string, number>>(() => new Map());
  const activeTier = selectFittingUsageCandidateIndex(availableWidth, candidates, widths);
  const visibleSummary = activeTier === null ? undefined : candidates[activeTier];

  return (
    <View
      className="min-h-7 w-full items-end justify-center"
      onLayout={(event) => setAvailableWidth(event.nativeEvent.layout.width)}
    >
      {/* One stable native paragraph measures every alternative. No clipped subtree to reparent
          when an animated footer is recycled or removed. */}
      {candidates.length > 0 ? (
        <Text
          accessibilityElementsHidden
          accessible={false}
          className="absolute start-0 top-0 w-250 text-xs tabular-nums opacity-0"
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
          onTextLayout={({ nativeEvent: { lines } }) => {
            const measured = new Map(
              lines.map(({ text, width }) => [text.replace(/\r?\n$/, ''), width]),
            );
            setWidths((previous) =>
              previous.size === measured.size &&
              [...measured].every(([label, width]) => previous.get(label) === width)
                ? previous
                : measured,
            );
          }}
        >
          {candidates.join('\n')}
        </Text>
      ) : null}
      {visibleSummary ? (
        <View className="max-w-full">
          <Button
            accessibilityHint={accessibilityHint}
            accessibilityLabel={accessibilityLabel}
            hitSlop={USAGE_TEXT_HIT_SLOP}
            onPress={onPress}
            size="inline"
            testID={testID}
            variant="ghost"
          >
            <Typography.Caption fit="compress" format="numeric" numberOfLines={1}>
              {visibleSummary}
            </Typography.Caption>
          </Button>
        </View>
      ) : (
        <Button
          accessibilityHint={accessibilityHint}
          accessibilityLabel={accessibilityLabel}
          icon={<Glyph icon={InfoIcon} size="message" tone="muted" />}
          onPress={onPress}
          size="xs"
          testID={testID}
          variant="ghost"
        />
      )}
    </View>
  );
}

MessageUsage.displayName = 'MessageFooter.Usage';
