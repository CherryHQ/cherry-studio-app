import { Fragment, type ReactElement, type ReactNode, useEffect, useRef, useState } from 'react';
import {
  type AccessibilityState,
  type AccessibilityValue,
  Platform,
  Pressable,
  useWindowDimensions,
  View,
  type ViewInstance,
} from 'react-native';
import { Pressable as GesturePressable } from 'react-native-gesture-handler';
import { KeyboardEvents } from 'react-native-keyboard-controller';
import Animated, { interpolate, useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { cn } from '../../../utils';
import { getAnchoredPanelLayout } from '../anchored-panel-layout';
import { AnchoredTrigger } from '../anchored-trigger';
import { type MenuInteractionValue, useMenuInteraction } from '../menu-interaction';
import { MenuOverlay } from '../menu-overlay';
import { MenuPanel } from '../menu-panel';
import { MenuRow } from '../menu-row';
import type { MenuAnchor } from '../menu.types';
import { useMenuMotion } from '../use-menu-motion';
import { useMenuState } from '../use-menu-state';

export type PopoverMenuItem = Readonly<{
  accessibilityValue?: AccessibilityValue;
  destructive?: boolean;
  disabled?: boolean;
  group?: string;
  icon?: ReactNode;
  id: string;
  label: string;
  onPress: () => void;
  testID?: string;
  trailing?: ReactNode;
}>;

export type PopoverMenuProps = {
  accessibilityLabel?: string;
  accessibilityState?: AccessibilityState;
  accessibilityValue?: AccessibilityValue;
  children: ReactElement;
  disabled?: boolean;
  header?: ReactNode;
  headerAccessibilityLabel?: string;
  headerTestID?: string;
  items: readonly PopoverMenuItem[];
  menuTestID?: string;
  onHeaderPress?: () => void;
  preferredAlign?: 'start' | 'end';
  preferredPlacement?: 'above' | 'below';
  preferredWidth?: number;
  testID?: string;
};

/**
 * Cross-platform Liquid Glass popover menu (elevated MenuSurface on iOS 26+, crisp popover on
 * Android/older iOS) supporting an optional header card and grouped compact items.
 */
export function PopoverMenu({
  accessibilityLabel,
  accessibilityState,
  accessibilityValue,
  children,
  disabled = false,
  header,
  headerAccessibilityLabel,
  headerTestID,
  items,
  menuTestID,
  onHeaderPress,
  preferredAlign = 'end',
  preferredPlacement = 'below',
  preferredWidth = 244,
  testID,
}: PopoverMenuProps) {
  const triggerRef = useRef<ViewInstance>(null);
  const { anchor, close, finishClose, isOpen, open } = useMenuState(triggerRef);

  return (
    <>
      <AnchoredTrigger
        accessibilityLabel={accessibilityLabel}
        accessibilityState={accessibilityState}
        accessibilityValue={accessibilityValue}
        disabled={disabled}
        isOpen={isOpen}
        onOpen={open}
        testID={testID}
        triggerRef={triggerRef}
      >
        {children}
      </AnchoredTrigger>
      {anchor ? (
        <PopoverMenuContent
          anchor={anchor}
          header={header}
          headerAccessibilityLabel={headerAccessibilityLabel}
          headerTestID={headerTestID}
          isOpen={isOpen}
          items={items}
          menuTestID={menuTestID}
          onClose={close}
          onClosed={finishClose}
          onHeaderPress={onHeaderPress}
          preferredAlign={preferredAlign}
          preferredPlacement={preferredPlacement}
          preferredWidth={preferredWidth}
        />
      ) : null}
    </>
  );
}

function PopoverMenuContent({
  anchor,
  header,
  headerAccessibilityLabel,
  headerTestID,
  isOpen,
  items,
  menuTestID,
  onClose,
  onClosed,
  onHeaderPress,
  preferredAlign,
  preferredPlacement,
  preferredWidth,
}: {
  anchor: MenuAnchor;
  header?: ReactNode;
  headerAccessibilityLabel?: string;
  headerTestID?: string;
  isOpen: boolean;
  items: readonly PopoverMenuItem[];
  menuTestID?: string;
  onClose: MenuInteractionValue['close'];
  onClosed: () => void;
  onHeaderPress?: () => void;
  preferredAlign: 'start' | 'end';
  preferredPlacement: 'above' | 'below';
  preferredWidth: number;
}) {
  const insets = useSafeAreaInsets();
  const { height, width } = useWindowDimensions();
  const [panelHeight, setPanelHeight] = useState(0);
  const { progress, isVisible } = useMenuMotion(isOpen, panelHeight > 0);

  useEffect(() => {
    if (Platform.OS !== 'android' || !isOpen) return;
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
    preferredMaxHeight: 480,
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
          {header ? (
            <>
              <PopoverMenuHeader
                accessibilityLabel={headerAccessibilityLabel}
                onPress={onHeaderPress}
                testID={headerTestID}
              >
                {header}
              </PopoverMenuHeader>
              {items.length > 0 ? <View className="mx-3 my-1 h-px bg-border" /> : null}
            </>
          ) : null}
          {items.map((item, index) => (
            <Fragment key={item.id}>
              {index > 0 && item.group !== items[index - 1]?.group ? (
                <View className="mx-3 my-1 h-px bg-border" />
              ) : null}
              <MenuRow
                accessibilityValue={item.accessibilityValue}
                destructive={item.destructive}
                disabled={item.disabled}
                icon={item.icon}
                label={item.label}
                onPress={item.onPress}
                testID={item.testID}
                trailing={item.trailing}
                variant="compact"
              />
            </Fragment>
          ))}
        </MenuPanel>
      </Animated.View>
    </MenuOverlay>
  );
}

function PopoverMenuHeader({
  accessibilityLabel,
  children,
  onPress,
  testID,
}: {
  accessibilityLabel?: string;
  children: ReactNode;
  onPress?: () => void;
  testID?: string;
}) {
  const { close, isOpen, shouldUseNativePresses } = useMenuInteraction();
  if (!onPress) {
    return <View className="rounded-xl px-2.5 py-2">{children}</View>;
  }

  const handlePress = () => {
    if (isOpen) close(onPress);
  };

  if (shouldUseNativePresses) {
    return (
      <GesturePressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        onPress={handlePress}
        testID={testID}
      >
        {({ pressed }) => (
          <View className={cn('rounded-xl px-2.5 py-2', pressed && 'bg-secondary-active')}>
            {children}
          </View>
        )}
      </GesturePressable>
    );
  }

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      className="rounded-xl px-2.5 py-2 active:bg-secondary-active"
      onPress={handlePress}
      testID={testID}
    >
      {children}
    </Pressable>
  );
}
