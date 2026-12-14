import { Spinner, Typography } from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import { useAmbientMotion } from '@cherrystudio/ui/motion-preferences';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import Svg, { Line } from 'react-native-svg';

import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import type { CompactionAnchorData } from '@/shared/data/types/uiParts';

export function CompactionAnchorPart({ data }: { data: CompactionAnchorData }) {
  const { t } = useTranslation();
  const color = useThemeColor('muted-foreground');
  const isCompacting = data.status === 'compacting';
  const showSpinner = useAmbientMotion(isCompacting);
  if (data.status === 'skipped') return null;

  const isInLoop = data.phase === 'in-loop';
  const saved =
    data.preTokens !== undefined &&
    data.postTokens !== undefined &&
    data.preTokens > data.postTokens
      ? data.preTokens - data.postTokens
      : undefined;
  const label = isCompacting
    ? t('chat.compaction.compacting')
    : saved === undefined
      ? t('chat.compaction.compacted_plain')
      : t('chat.compaction.compacted', { count: saved });
  const showLabel = isCompacting || isInLoop || saved !== undefined;

  return (
    <Inline
      accessible
      accessibilityLabel={label}
      accessibilityLiveRegion={isCompacting ? 'polite' : 'none'}
      accessibilityState={{ busy: isCompacting }}
      gap="compact"
      size="fullWidth"
    >
      {!isInLoop ? <CompactionRule /> : null}
      {showSpinner ? (
        <Spinner className="size-3" color={color} size="sm" />
      ) : isInLoop || !showLabel || isCompacting ? (
        <View className="size-1.5 rounded-full bg-border" />
      ) : null}
      {showLabel ? <Typography.Caption fit="shrink">{label}</Typography.Caption> : null}
      {!isInLoop ? <CompactionRule /> : null}
    </Inline>
  );
}

function CompactionRule() {
  const color = useThemeColor('border-subtle');
  return (
    <View className="min-w-6 flex-1">
      <Svg height={1} width="100%">
        <Line stroke={color} strokeDasharray="4 4" x1={0} x2="100%" y1={0.5} y2={0.5} />
      </Svg>
    </View>
  );
}
