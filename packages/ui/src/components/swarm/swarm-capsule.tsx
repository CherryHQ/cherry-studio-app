import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import { Pressable, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { haptics } from '../../haptics';
import { Inline } from '../../layout/content-stack';
import { pressMotion } from '../../motion/tokens';
import { cn } from '../../utils';
import { BackgroundPressExclusion } from '../background-press';
import { ActivityDot } from '../progress/activity-dot';
import { useTactilePress } from '../tactile-pressable';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';
import { SwarmAvatarStack } from './swarm-avatar-stack';
import type { SwarmCapsuleProps, SwarmVisualStatus } from './swarm.types';

function SwarmStatusMark({ status }: { readonly status: SwarmVisualStatus }) {
  if (status === 'active') return <ActivityDot active tone="primary" />;
  if (status === 'blocked') return <ActivityDot active={false} tone="warning" />;
  if (status === 'completed') return <Glyph fixed icon={CheckIcon} size="caption" tone="success" />;
  if (status === 'failed') {
    return <Glyph fixed icon={TriangleAlertIcon} size="caption" tone="destructive" />;
  }
  return <ActivityDot active={false} tone="muted" />;
}

export function SwarmCapsule({
  accessibilityLabel,
  attentionText,
  avatars,
  countText,
  onPress,
  progressRatio,
  status,
  testID,
  title,
  variant = 'floating',
}: SwarmCapsuleProps) {
  const { animatedStyle, handlePressIn, handlePressOut } = useTactilePress({
    scaleTo: pressMotion.subtleScale,
  });

  const clampedPercent = Math.max(0, Math.min(100, Math.round(progressRatio * 100)));
  const showProgressHairline = (status === 'active' || status === 'blocked') && clampedPercent > 0;
  const hasAttention = Boolean(attentionText);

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
            className={cn(
              'overflow-hidden border border-border',
              variant === 'inline' ? 'mt-2' : 'mb-2',
              hasAttention
                ? 'gap-1.5 rounded-2xl border-continuous px-3.5 py-2.5'
                : 'rounded-full px-3 py-2',
              pressed ? 'bg-secondary' : 'bg-card',
            )}
            style={animatedStyle}
          >
            <Inline gap="compact" justify="between">
              <Inline gap="compact" size="remaining">
                <SwarmAvatarStack items={avatars} maxVisible={3} size={20} />
                <Typography.Compact emphasis="medium" fit="remaining" numberOfLines={1}>
                  {title}
                </Typography.Compact>
              </Inline>

              <Inline gap="tight" size="fixed">
                {countText ? (
                  <Text
                    className="font-mono text-xs tabular-nums text-muted-foreground"
                    numberOfLines={1}
                  >
                    {countText}
                  </Text>
                ) : null}
                <SwarmStatusMark status={status} />
                <Glyph fixed icon={ChevronRightIcon} size="caption" tone="subtle" />
              </Inline>
            </Inline>

            {attentionText ? (
              <View className="flex-row items-center gap-2 border-t border-border-subtle pt-1.5">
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

            {showProgressHairline ? (
              <View
                className="absolute right-0 bottom-0 left-0 h-0.5 bg-secondary"
                pointerEvents="none"
              >
                <View
                  className={status === 'blocked' ? 'h-full bg-warning' : 'h-full bg-foreground'}
                  style={{ width: `${clampedPercent}%` }}
                />
              </View>
            ) : null}
          </Animated.View>
        )}
      </Pressable>
    </BackgroundPressExclusion>
  );
}
