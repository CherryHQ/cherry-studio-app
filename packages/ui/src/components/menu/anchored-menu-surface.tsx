import { type ReactNode, useEffect, useState } from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import { KeyboardEvents } from 'react-native-keyboard-controller';
import Animated, { interpolate, useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getAnchoredPanelLayout } from './anchored-panel-layout';
import type { MenuInteractionValue } from './menu-interaction';
import { MenuOverlay } from './menu-overlay';
import { MenuPanel } from './menu-panel';
import type { MenuAnchor } from './menu.types';
import { useMenuMotion } from './use-menu-motion';

type AnchoredMenuSurfaceProps = {
  anchor: MenuAnchor;
  children: ReactNode;
  isOpen: boolean;
  menuTestID?: string;
  onClose: MenuInteractionValue['close'];
  onClosed: () => void;
  preferredAlign?: 'start' | 'end';
  preferredMaxHeight?: number;
  preferredPlacement?: 'above' | 'below';
  preferredWidth?: number;
};

/**
 * Shared overlay positioning, keyboard dismissal, and open/close animation container for anchored
 * menus and liquid-glass popovers.
 */
export function AnchoredMenuSurface({
  anchor,
  children,
  isOpen,
  menuTestID,
  onClose,
  onClosed,
  preferredAlign,
  preferredMaxHeight = 480,
  preferredPlacement,
  preferredWidth = 208,
}: AnchoredMenuSurfaceProps) {
  const insets = useSafeAreaInsets();
  const { height, width } = useWindowDimensions();
  const [panelHeight, setPanelHeight] = useState(0);
  const { progress, isVisible } = useMenuMotion(isOpen, panelHeight > 0);

  useEffect(() => {
    if (Platform.OS !== 'android' || !isOpen) return;
    // The keyboard can move the trigger without changing the window dimensions.
    const subscriptions = (['keyboardWillShow', 'keyboardWillHide'] as const).map((event) =>
      KeyboardEvents.addListener(event, () => onClose()),
    );
    return () => subscriptions.forEach((subscription) => subscription.remove());
  }, [isOpen, onClose]);

  const {
    left,
    maxHeight,
    opensAbove,
    top,
    visibleHeight,
    width: menuWidth,
  } = getAnchoredPanelLayout({
    anchor,
    height,
    insets,
    panelHeight,
    preferredAlign,
    preferredMaxHeight,
    preferredPlacement,
    preferredWidth,
    width,
  });
  const slideDirection = anchor.pageX + anchor.width / 2 < left + menuWidth / 2 ? -1 : 1;

  const containerStyle = useAnimatedStyle(() => {
    const animatedHeight = interpolate(progress.value, [0, 1], [32, visibleHeight]);
    return {
      height: animatedHeight,
      left,
      opacity: Math.min(progress.value * 4, 1),
      top: opensAbove ? top + visibleHeight - animatedHeight : top,
      width: interpolate(progress.value, [0, 1], [32, menuWidth]),
    };
  });

  return (
    <MenuOverlay
      isOpen={isOpen}
      isVisible={isVisible}
      onClose={onClose}
      onClosed={onClosed}
      testID={menuTestID}
    >
      <Animated.View className="absolute" role="menu" style={containerStyle}>
        <MenuPanel
          contentStyle={{
            position: 'absolute',
            width: menuWidth,
            ...(opensAbove ? { bottom: 0 } : { top: 0 }),
          }}
          isOpen={isOpen}
          maxHeight={maxHeight}
          onLayout={({ nativeEvent }) => {
            const nextHeight = Math.ceil(nativeEvent.layout.height);
            setPanelHeight((current) =>
              Math.abs(current - nextHeight) > 1 ? nextHeight : current,
            );
          }}
          progress={progress}
          slideDirection={slideDirection}
          testID={menuTestID}
        >
          {children}
        </MenuPanel>
      </Animated.View>
    </MenuOverlay>
  );
}
