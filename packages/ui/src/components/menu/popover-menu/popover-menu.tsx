import { type ReactElement, type ReactNode, useCallback, useRef, useState } from 'react';
import {
  type AccessibilityState,
  type AccessibilityValue,
  type LayoutChangeEvent,
  Platform,
  Pressable,
  ScrollView,
  useWindowDimensions,
  View,
  type ViewInstance,
} from 'react-native';
import { Pressable as GesturePressable } from 'react-native-gesture-handler';
import Animated, { type SharedValue, useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { supportsLiquidGlass } from '../../../materials/glass-capability';
import { useLiveReducedTransparency } from '../../../transparency-preferences';
import { cn } from '../../../utils';
import { GestureTouchBarrier } from '../../../utils/gesture-touch-barrier';
import { pressSurface } from '../../../utils/press-surface';
import { AnchoredMenuSurface } from '../anchored-menu-surface';
import { getAnchoredPanelLayout } from '../anchored-panel-layout';
import { AnchoredTrigger } from '../anchored-trigger';
import {
  MenuInteraction,
  type MenuInteractionValue,
  useMenuInteraction,
} from '../menu-interaction';
import { popoverCloseMotion, popoverOpenMotion } from '../menu-motion';
import { MenuOverlay } from '../menu-overlay';
import { MenuRow } from '../menu-row';
import { MenuSurface } from '../menu-surface';
import type { MenuAnchor } from '../menu.types';
import { useAndroidMenuKeyboardDismiss } from '../use-android-menu-keyboard-dismiss';
import { useMenuMotion } from '../use-menu-motion';
import { useMenuState } from '../use-menu-state';

const POPOVER_MOTION = { closeMotion: popoverCloseMotion, openMotion: popoverOpenMotion } as const;
const fillStyle = { height: '100%', width: '100%' } as const;
const INERT_MENU_INTERACTION: MenuInteractionValue = {
  close: () => {},
  isOpen: false,
  shouldUseNativePresses: false,
};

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
  /** Allow space for the two-line identity header while respecting screen edges. */
  preferredWidth?: number | 'identity';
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
      <GestureTouchBarrier>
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
      </GestureTouchBarrier>
      {anchor ? (
        <View className="absolute">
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
            preferredWidth={preferredWidth === 'identity' ? 256 : preferredWidth}
          />
        </View>
      ) : null}
    </>
  );
}

function groupPopoverItems(items: readonly PopoverMenuItem[]): PopoverMenuItem[][] {
  const groups: PopoverMenuItem[][] = [];
  for (const item of items) {
    const current = groups[groups.length - 1];
    if (!current || current[0].group !== item.group) {
      groups.push([item]);
    } else {
      current.push(item);
    }
  }
  return groups;
}

type PopoverMenuContentProps = {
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
};

function PopoverMenuItems({
  header,
  headerAccessibilityLabel,
  headerTestID,
  items,
  onHeaderPress,
}: Pick<
  PopoverMenuContentProps,
  'header' | 'headerAccessibilityLabel' | 'headerTestID' | 'items' | 'onHeaderPress'
>) {
  const itemGroups = groupPopoverItems(items);
  return (
    <View className="gap-1.5">
      {header ? (
        <PopoverMenuHeader
          accessibilityLabel={headerAccessibilityLabel}
          onPress={onHeaderPress}
          testID={headerTestID}
        >
          {header}
        </PopoverMenuHeader>
      ) : null}
      {itemGroups.map((group) => (
        <View className="gap-0.5" key={group[0].id}>
          {group.map((item) => (
            <MenuRow
              accessibilityValue={item.accessibilityValue}
              destructive={item.destructive}
              disabled={item.disabled}
              icon={item.icon}
              key={item.id}
              label={item.label}
              onPress={item.onPress}
              testID={item.testID}
              trailing={item.trailing}
              variant="compact"
            />
          ))}
        </View>
      ))}
    </View>
  );
}

function PopoverMenuContent(props: PopoverMenuContentProps) {
  if (Platform.OS === 'android') {
    return <AndroidPopoverMenuContent {...props} />;
  }
  return <IosPopoverMenuContent {...props} />;
}

/**
 * Android uses the shared expanding overshoot panel directly: LiquidGlassSurfaceView handles
 * `onSizeChanged` cleanly and does not need iOS GlassView's opacity/mount deferral workarounds.
 */
function AndroidPopoverMenuContent({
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
}: PopoverMenuContentProps) {
  return (
    <AnchoredMenuSurface
      anchor={anchor}
      isOpen={isOpen}
      menuTestID={menuTestID}
      onClose={onClose}
      onClosed={onClosed}
      preferredAlign={preferredAlign}
      preferredPlacement={preferredPlacement}
      preferredWidth={preferredWidth}
    >
      <PopoverMenuItems
        header={header}
        headerAccessibilityLabel={headerAccessibilityLabel}
        headerTestID={headerTestID}
        items={items}
        onHeaderPress={onHeaderPress}
      />
    </AnchoredMenuSurface>
  );
}

function IosPopoverMenuContent({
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
}: PopoverMenuContentProps) {
  const insets = useSafeAreaInsets();
  const { height, width } = useWindowDimensions();
  const reducedTransparency = useLiveReducedTransparency();
  const usesNativeLiquidGlass =
    Platform.OS === 'ios' && supportsLiquidGlass() && !reducedTransparency;
  const [panelHeight, setPanelHeight] = useState(0);
  const [isOverlayShown, setIsOverlayShown] = useState(false);
  const [presentationKey, setPresentationKey] = useState(0);
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setPresentationKey((current) => current + 1);
    }
  }
  const isMeasured = panelHeight > 0;
  const isReady = isMeasured && isOverlayShown;
  const { isVisible, progress } = useMenuMotion(isOpen, isReady, POPOVER_MOTION);
  if (!isVisible && isOverlayShown) {
    setIsOverlayShown(false);
  }
  const handleOverlayShow = useCallback(() => setIsOverlayShown(true), []);

  useAndroidMenuKeyboardDismiss(isOpen, onClose);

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
  const handleLayout = ({ nativeEvent }: LayoutChangeEvent) => {
    const nextHeight = Math.ceil(nativeEvent.layout.height);
    setPanelHeight((current) => (Math.abs(current - nextHeight) > 1 ? nextHeight : current));
  };
  const menuBody = (
    <ScrollView
      bounces={false}
      className="shrink"
      contentContainerClassName={`gap-0.5 ${pressSurface.menu.containerPaddingClassName}`}
      keyboardShouldPersistTaps="handled"
    >
      <PopoverMenuItems
        header={header}
        headerAccessibilityLabel={headerAccessibilityLabel}
        headerTestID={headerTestID}
        items={items}
        onHeaderPress={onHeaderPress}
      />
    </ScrollView>
  );

  return (
    <MenuOverlay
      focusReady={isReady}
      isOpen={isOpen}
      isVisible={isVisible}
      onClose={onClose}
      onClosed={onClosed}
      onShow={handleOverlayShow}
      testID={menuTestID}
    >
      {isReady ? (
        <PopoverMenuPanel
          anchor={anchor}
          isOpen={isOpen}
          left={left}
          maxHeight={maxHeight}
          menuTestID={menuTestID}
          menuWidth={menuWidth}
          onLayout={handleLayout}
          opensAbove={opensAbove}
          presentationKey={presentationKey}
          progress={progress}
          top={top}
          usesNativeLiquidGlass={usesNativeLiquidGlass}
          visibleHeight={visibleHeight}
        >
          {menuBody}
        </PopoverMenuPanel>
      ) : isOpen ? (
        <MenuInteraction value={INERT_MENU_INTERACTION}>
          <View
            accessibilityElementsHidden
            className="absolute opacity-0"
            importantForAccessibility="no-hide-descendants"
            onLayout={handleLayout}
            pointerEvents="none"
            style={{ left, maxHeight, top, width: menuWidth }}
          >
            {menuBody}
          </View>
        </MenuInteraction>
      ) : null}
    </MenuOverlay>
  );
}

function PopoverMenuPanel({
  anchor,
  children,
  isOpen,
  left,
  maxHeight,
  menuTestID,
  menuWidth,
  onLayout,
  opensAbove,
  presentationKey,
  progress,
  top,
  usesNativeLiquidGlass,
  visibleHeight,
}: {
  anchor: MenuAnchor;
  children: ReactNode;
  isOpen: boolean;
  left: number;
  maxHeight: number;
  menuTestID?: string;
  menuWidth: number;
  onLayout: (event: LayoutChangeEvent) => void;
  opensAbove: boolean;
  presentationKey: number;
  progress: SharedValue<number>;
  top: number;
  usesNativeLiquidGlass: boolean;
  visibleHeight: number;
}) {
  const clampedAnchorX = Math.max(
    left,
    Math.min(anchor.pageX + anchor.width / 2, left + menuWidth),
  );
  const pivotX = clampedAnchorX - (left + menuWidth / 2);
  const pivotY = opensAbove ? visibleHeight / 2 : -visibleHeight / 2;
  const lift = opensAbove ? 8 : -8;
  const containerStyle = useAnimatedStyle(() => {
    const value = Math.min(1, Math.max(0, progress.value));
    const scale = 0.86 + 0.14 * value;
    const offsetFactor = 1 - scale;
    return {
      // UIKit drops UIGlassEffect when an ancestor mounts with low opacity; keep GlassView opaque while opening.
      opacity: isOpen ? (usesNativeLiquidGlass ? 1 : Math.min(1, value * 3)) : value,
      transform: [
        { translateX: pivotX * offsetFactor || 0 },
        { translateY: pivotY * offsetFactor + lift * (1 - value) || 0 },
        { scale },
      ],
    };
  });
  const contentStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, progress.value)),
  }));

  return (
    <Animated.View
      className="absolute"
      role="menu"
      style={[{ height: visibleHeight, left, top, width: menuWidth }, containerStyle]}
    >
      <MenuSurface
        contentStyle={fillStyle}
        key={presentationKey}
        style={fillStyle}
        tintClassName="bg-popover"
      >
        <Animated.View
          accessibilityElementsHidden={!isOpen}
          importantForAccessibility={isOpen ? 'auto' : 'no-hide-descendants'}
          onLayout={onLayout}
          pointerEvents={isOpen ? 'auto' : 'none'}
          style={[
            {
              maxHeight,
              position: 'absolute',
              width: menuWidth,
              ...(opensAbove ? { bottom: 0 } : { top: 0 }),
            },
            contentStyle,
          ]}
          testID={menuTestID}
        >
          {children}
        </Animated.View>
      </MenuSurface>
    </Animated.View>
  );
}

const POPOVER_HEADER_CLASS_NAME = `${pressSurface.menu.itemRadiusClassName} px-3 py-2`;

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
    return <View className={POPOVER_HEADER_CLASS_NAME}>{children}</View>;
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
          <View
            className={cn(POPOVER_HEADER_CLASS_NAME, pressed && 'bg-secondary-active')}
            collapsable={false}
          >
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
      className={cn(POPOVER_HEADER_CLASS_NAME, 'active:bg-secondary-active')}
      onPress={handlePress}
      testID={testID}
    >
      {children}
    </Pressable>
  );
}
