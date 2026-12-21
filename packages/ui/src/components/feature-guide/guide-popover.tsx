import { useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '../button';
import { Badge } from '../chip/badge';
import { getAnchoredPanelLayout } from '../menu/anchored-panel-layout';
import { MenuSurface } from '../menu/menu-surface';
import { useMenuMotion } from '../menu/use-menu-motion';
import { Typography } from '../typography';
import type {
  GuideAnchorRect,
  GuidePopoverLabels,
  GuidePopoverPlacement,
} from './feature-guide.types';

const PREFERRED_WIDTH = 304;
const PREFERRED_MAX_HEIGHT = 280;

export function GuidePopover({
  anchor,
  body,
  isLastStep,
  isModal,
  labels,
  onPrimaryPress,
  onSkipPress,
  placement = 'auto',
  testID = 'feature-guide-popover',
  title,
  visible,
}: {
  anchor: GuideAnchorRect;
  body: string;
  isLastStep: boolean;
  isModal: boolean;
  labels: GuidePopoverLabels;
  onPrimaryPress: () => void;
  onSkipPress?: () => void;
  placement?: GuidePopoverPlacement;
  testID?: string;
  title: string;
  visible: boolean;
}) {
  const insets = useSafeAreaInsets();
  const { height, width } = useWindowDimensions();
  const [panelHeight, setPanelHeight] = useState(0);
  const { progress } = useMenuMotion(visible, panelHeight > 0);

  const anchorCenterX = anchor.x + anchor.width / 2;
  const isCenteredAnchor = Math.abs(anchorCenterX - width / 2) < width * 0.15;

  const layout = getAnchoredPanelLayout({
    anchor: {
      height: anchor.height,
      pageX: anchor.x,
      pageY: anchor.y,
      width: anchor.width,
    },
    height,
    insets,
    panelHeight,
    preferredAlign: anchorCenterX < width / 2 ? 'start' : 'end',
    preferredMaxHeight: PREFERRED_MAX_HEIGHT,
    preferredPlacement: placement === 'auto' ? 'below' : placement,
    preferredWidth: PREFERRED_WIDTH,
    width,
  });

  const left = isCenteredAnchor
    ? Math.max(
        insets.left + 16,
        Math.min(anchorCenterX - layout.width / 2, width - insets.right - 16 - layout.width),
      )
    : layout.left;

  const lift = layout.opensAbove ? 6 : -6;
  const animatedStyle = useAnimatedStyle(() => {
    const value = progress.value;
    return {
      opacity: Math.min(1, Math.max(0, value)),
      transform: [{ translateY: lift * (1 - value) }, { scale: 0.94 + 0.06 * value }],
    };
  });

  const primaryLabel = isLastStep ? labels.done : labels.next;

  return (
    <Animated.View
      accessibilityViewIsModal={isModal}
      className="absolute"
      onLayout={({ nativeEvent }) => {
        const next = Math.ceil(nativeEvent.layout.height);
        setPanelHeight((current) => (current === next ? current : next));
      }}
      style={[
        { left, maxHeight: layout.maxHeight, top: layout.top, width: layout.width },
        animatedStyle,
      ]}
      testID={testID}
    >
      <MenuSurface>
        <View className="gap-3 p-4">
          <View className="gap-1.5">
            {labels.versionBadge || labels.progress ? (
              <View className="flex-row items-center justify-between gap-2">
                {labels.versionBadge ? <Badge label={labels.versionBadge} /> : <View />}
                {labels.progress ? (
                  <Typography.Caption format="numeric">{labels.progress}</Typography.Caption>
                ) : null}
              </View>
            ) : null}
            <Typography.Body emphasis="strong">{title}</Typography.Body>
            <Typography.Description>{body}</Typography.Description>
          </View>
          <View className="flex-row items-center justify-end gap-2">
            {onSkipPress && labels.skip ? (
              <Button
                haptic="selection"
                onPress={onSkipPress}
                size="sm"
                testID="feature-guide-skip"
                variant="ghost"
              >
                <Button.Label>{labels.skip}</Button.Label>
              </Button>
            ) : null}
            <Button
              haptic="selection"
              onPress={onPrimaryPress}
              size="sm"
              testID={isLastStep ? 'feature-guide-done' : 'feature-guide-next'}
              variant="default"
            >
              <Button.Label>{primaryLabel}</Button.Label>
            </Button>
          </View>
        </View>
      </MenuSurface>
    </Animated.View>
  );
}
