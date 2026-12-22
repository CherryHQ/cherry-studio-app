import InfoIcon from '@cherrystudio/app-icons/icons/info';
import { useRef, useState } from 'react';
import { type LayoutChangeEvent, Text, View } from 'react-native';

import { Button } from '../button';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';

const USAGE_TEXT_HIT_SLOP = { bottom: 9, left: 4, right: 9, top: 9 } as const;
const MAX_CACHED_CANDIDATE_WIDTHS = 16;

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
  const availableWidthRef = useRef<number | null>(null);
  const candidateWidthsRef = useRef(new Map<string, number>());

  const candidateSignature = candidates.join('\0');
  const [tierState, setTierState] = useState<{
    signature: string;
    tier: number | null;
  }>(() => ({
    signature: candidateSignature,
    tier: candidates.length > 0 ? 0 : null,
  }));
  if (tierState.signature !== candidateSignature) {
    setTierState({
      signature: candidateSignature,
      tier: candidates.length > 0 ? 0 : null,
    });
  }

  const syncVisibleTier = () => {
    const nextTier = selectFittingUsageCandidateIndex(
      availableWidthRef.current,
      candidates,
      candidateWidthsRef.current,
    );
    setTierState((current) =>
      current.signature === candidateSignature && current.tier === nextTier
        ? current
        : { signature: candidateSignature, tier: nextTier },
    );
  };

  const handleSlotLayout = (event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width;
    if (nextWidth < 0 || nextWidth === availableWidthRef.current) return;
    availableWidthRef.current = nextWidth;
    syncVisibleTier();
  };

  const handleCandidateLayout = (candidate: string, nextWidth: number) => {
    if (nextWidth <= 0) return;
    const widths = candidateWidthsRef.current;
    if (widths.size >= MAX_CACHED_CANDIDATE_WIDTHS && !widths.has(candidate)) {
      const active = new Set(candidates);
      for (const key of widths.keys()) {
        if (!active.has(key)) widths.delete(key);
      }
    }
    if (widths.get(candidate) !== nextWidth) {
      widths.set(candidate, nextWidth);
    }
    syncVisibleTier();
  };

  const activeTier =
    tierState.signature === candidateSignature ? tierState.tier : candidates.length > 0 ? 0 : null;
  const visibleSummary = activeTier === null ? undefined : candidates[activeTier];

  return (
    <View className="min-h-7 w-full items-end justify-center" onLayout={handleSlotLayout}>
      {candidates.length > 0 ? (
        <View
          accessibilityElementsHidden
          className="absolute start-0 top-0 h-0 w-0 overflow-hidden opacity-0"
          collapsable={false}
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
        >
          <View className="absolute start-0 top-0 w-250 items-start" key={candidateSignature}>
            {candidates.map((candidate) => (
              <Text
                className="text-xs tabular-nums"
                key={candidate}
                numberOfLines={1}
                onLayout={(event) =>
                  handleCandidateLayout(candidate, event.nativeEvent.layout.width)
                }
              >
                {candidate}
              </Text>
            ))}
          </View>
        </View>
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
