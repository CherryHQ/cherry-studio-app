import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import { Pressable, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { haptics } from '../../haptics';
import { Inline } from '../../layout/content-stack';
import { pressMotion } from '../../motion/tokens';
import { BackgroundPressExclusion } from '../background-press';
import { ActivityDot } from '../progress/activity-dot';
import { ProgressTrack } from '../progress/progress-track';
import { ShimmerText } from '../shimmer-text';
import { useTactilePress } from '../tactile-pressable';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';
import { SwarmAvatarStack } from './swarm-avatar-stack';
import type { SwarmCapsuleProps, SwarmVisualStatus } from './swarm.types';

const CAPSULE_BASE_CLASS =
  'mb-2 gap-2.5 overflow-hidden rounded-2xl border-continuous border border-border px-3.5 py-3';

function SwarmStatusIndicator({
  status,
  statusLabel,
}: {
  readonly status: SwarmVisualStatus;
  readonly statusLabel: string;
}) {
  return (
    <Inline gap="tight" size="fixed">
      {status === 'active' ? (
        <>
          <ActivityDot active tone="primary" />
          <ShimmerText className="font-medium text-xs" numberOfLines={1}>
            {statusLabel}
          </ShimmerText>
        </>
      ) : status === 'blocked' ? (
        <>
          <ActivityDot active={false} tone="warning" />
          <Typography.Caption emphasis="medium" numberOfLines={1} tone="warning">
            {statusLabel}
          </Typography.Caption>
        </>
      ) : status === 'completed' ? (
        <>
          <Glyph fixed icon={CheckIcon} size="caption" tone="success" />
          <Typography.Caption numberOfLines={1}>{statusLabel}</Typography.Caption>
        </>
      ) : status === 'failed' ? (
        <>
          <Glyph fixed icon={TriangleAlertIcon} size="caption" tone="destructive" />
          <Typography.Caption emphasis="medium" numberOfLines={1} tone="destructive">
            {statusLabel}
          </Typography.Caption>
        </>
      ) : (
        <Typography.Caption numberOfLines={1} tone="subtle">
          {statusLabel}
        </Typography.Caption>
      )}
      <Glyph fixed icon={ChevronRightIcon} size="caption" tone="subtle" />
    </Inline>
  );
}

export function SwarmCapsule({
  accessibilityLabel,
  attentionText,
  avatars,
  onPress,
  progressRatio,
  status,
  statusLabel,
  summaryText,
  testID,
  title,
}: SwarmCapsuleProps) {
  const { animatedStyle, handlePressIn, handlePressOut } = useTactilePress({
    scaleTo: pressMotion.subtleScale,
  });

  return (
    <BackgroundPressExclusion>
      <Pressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        onPress={() => {
          haptics.light();
          onPress();
        }}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        testID={testID}
      >
        {({ pressed }) => (
          <Animated.View
            className={`${CAPSULE_BASE_CLASS} ${pressed ? 'bg-secondary' : 'bg-card'}`}
            style={animatedStyle}
          >
            <Inline gap="control" justify="between">
              <Inline gap="compact" size="remaining">
                <SwarmAvatarStack items={avatars} maxVisible={4} size={22} />
                <Typography.Compact emphasis="medium" fit="remaining" numberOfLines={1}>
                  {title}
                </Typography.Compact>
              </Inline>
              <SwarmStatusIndicator status={status} statusLabel={statusLabel} />
            </Inline>

            <View className="gap-1.5">
              <Typography.Caption numberOfLines={1} tone="subtle">
                {summaryText}
              </Typography.Caption>
              <ProgressTrack percent={Math.round(progressRatio * 100)} variant="usage" />
            </View>

            {attentionText ? (
              <View className="flex-row items-center gap-2 border-t border-border-subtle pt-2">
                <View className="size-1.5 shrink-0 rounded-full bg-warning" />
                <Typography.Caption
                  emphasis="medium"
                  fit="remaining"
                  numberOfLines={1}
                  tone="warning"
                >
                  {attentionText}
                </Typography.Caption>
              </View>
            ) : null}
          </Animated.View>
        )}
      </Pressable>
    </BackgroundPressExclusion>
  );
}
