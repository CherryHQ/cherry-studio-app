import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  Keyboard,
  type LayoutChangeEvent,
  Pressable,
  useWindowDimensions,
  View,
  type ViewInstance,
} from 'react-native';
import Animated, {
  interpolate,
  measure,
  useAnimatedRef,
  useAnimatedStyle,
  useDerivedValue,
  useFrameCallback,
  useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { MenuInteraction, useMenuInteraction } from '../../../menu/menu-interaction';
import {
  menuFadeMotion,
  menuOpenMotion,
  menuRestingScale,
  menuSlideDistance,
} from '../../../menu/menu-motion';
import { KeyboardMenuOverlay } from '../../../menu/menu-overlay';
import { MenuPanel } from '../../../menu/menu-panel';
import { MenuRow } from '../../../menu/menu-row';
import { useMenuSurfaceRadius } from '../../../menu/menu-surface';
import type { MenuAnchor } from '../../../menu/menu.types';
import { useMenuMotion } from '../../../menu/use-menu-motion';
import { useMenuState } from '../../../menu/use-menu-state';
import { SwitchIndicator } from '../../../switch/switch-indicator';
import { composerActionSize } from '../../utils/composer-layout';
import type { MorphMenuItemProps, MorphMenuProps, MorphMenuToggleProps } from './morph-menu.types';

// It sits in the composer's toolbar, so it defaults to the same circle as the
// tools beside it.
const defaultTriggerSize = composerActionSize;
// A floor, not a size: a menu of three short labels would otherwise hug them and
// read as a tooltip. Content wider than this drives the panel instead.
//
// Proportional rather than fixed, because what has to fit is a translated label
// beside a trailing control, and that pair scales with the screen, not with a
// number chosen on one device. Labels stop growing past phone widths, so tablets
// and split panes keep the widest phone's floor instead of a window-wide panel.
const defaultPanelWidthRatio = 0.6;
const panelWidthReferenceMax = 440;
// Only ever on screen for the frame before the first measurement lands.
const fallbackPanelHeight = 172;
const anchorSettleFrames = 6;

/**
 * The open menu's own controls, for content rendered inside it. Anything that
 * finishes what the menu was opened for — a picker's confirm button, a second
 * level's cancel — needs to close it, and only something inside the panel can
 * be sure it is talking to the menu it lives in.
 */
export function useComposerMenu() {
  const { close } = useMenuInteraction();
  return { close };
}

/**
 * `Composer.Menu` — a circular trigger that morphs into a panel: the container
 * animates its size and corner radius while the plus and the menu swap places.
 * Private to the composer, since the morph is tuned to open out of a toolbar
 * button.
 *
 * The panel is always laid out at full size; the closed state is a clip window
 * over it. That keeps the children's layout pass off the animation's critical
 * path — animating the container's size would otherwise re-measure them on
 * every frame, and it is what lets both axes be measured before anything opens.
 */
function MorphMenuRoot({
  accessibilityLabel,
  children,
  style,
  testID,
  triggerRef: providedTriggerRef,
  triggerSize = defaultTriggerSize,
  width,
}: MorphMenuProps) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const maxPanelWidth = Math.max(0, windowWidth - insets.left - insets.right - 32);
  const minPanelWidth = Math.min(
    width ?? Math.round(Math.min(windowWidth, panelWidthReferenceMax) * defaultPanelWidthRatio),
    maxPanelWidth,
  );
  const fallbackTriggerRef = useRef<ViewInstance>(null);
  const triggerRef = providedTriggerRef ?? fallbackTriggerRef;
  const { anchor, close, finishClose, isOpen, open } = useMenuState(triggerRef);
  const { progress, isVisible } = useMenuMotion(isOpen);
  const cornerRadius = useMenuSurfaceRadius();
  const panelHeight = useSharedValue(fallbackPanelHeight);
  const panelWidth = useSharedValue(minPanelWidth);
  const footprintRef = useAnimatedRef<ViewInstance>();
  const liveAnchor = useSharedValue<MenuAnchor | null>(null);
  const tracking = useSharedValue<{ generation: number; settledFrames: number | null }>({
    generation: 0,
    settledFrames: 0,
  });
  const latestTrackingGeneration = useRef(0);
  const openRequest = useRef(0);
  const isPresented = Boolean(anchor);
  // Measure the real footprint on the UI thread, including its ancestors'
  // keyboard and composer transforms. A one-time JS measurement becomes stale
  // when the keyboard is still moving at the moment the menu opens.
  const trackingFrame = useFrameCallback(() => {
    'worklet';
    const { generation, settledFrames } = tracking.get();
    // Null marks a stop already scheduled on JS.
    if (settledFrames === null) return;

    const next = measure(footprintRef);
    const current = liveAnchor.get();
    if (!next || next.pageX !== current?.pageX || next.pageY !== current?.pageY) {
      if (settledFrames > 0) tracking.set({ generation, settledFrames: 0 });
      if (next) {
        liveAnchor.set({
          pageX: next.pageX,
          pageY: next.pageY,
          width: next.width,
          height: next.height,
        });
      }
      return;
    }

    const unchangedFrames = Math.min(settledFrames + 1, anchorSettleFrames);
    const currentProgress = progress.get();
    if (
      unchangedFrames === anchorSettleFrames &&
      (currentProgress === 0 || currentProgress === 1)
    ) {
      tracking.set({ generation, settledFrames: null });
      scheduleOnRN(stopTracking, generation);
    } else if (unchangedFrames !== settledFrames) {
      tracking.set({ generation, settledFrames: unchangedFrames });
    }
  }, false);

  function stopTracking(generation: number) {
    // A keyboard or layout event can arrive before the scheduled stop runs on JS.
    if (generation === latestTrackingGeneration.current) trackingFrame.setActive(false);
  }

  const startTracking = useCallback(() => {
    if (!isPresented) return;
    tracking.set({ generation: ++latestTrackingGeneration.current, settledFrames: 0 });
    trackingFrame.setActive(true);
  }, [isPresented, tracking, trackingFrame]);

  useEffect(() => {
    startTracking();
    return () => {
      latestTrackingGeneration.current += 1;
      trackingFrame.setActive(false);
    };
  }, [
    startTracking,
    trackingFrame,
    isOpen,
    windowWidth,
    windowHeight,
    insets.top,
    insets.right,
    insets.bottom,
    insets.left,
  ]);

  useEffect(() => {
    if (!isPresented) return;
    const subscriptions = [
      Keyboard.addListener('keyboardWillShow', startTracking),
      Keyboard.addListener('keyboardDidShow', startTracking),
      Keyboard.addListener('keyboardWillHide', startTracking),
      Keyboard.addListener('keyboardDidHide', startTracking),
    ];
    return () => subscriptions.forEach((subscription) => subscription.remove());
  }, [isPresented, startTracking]);
  useEffect(
    () => () => {
      openRequest.current += 1;
    },
    [],
  );
  // Keep the popover surface until its animation and overlay removal finish.
  const surfaceClassName = anchor ? 'bg-popover' : 'bg-secondary';
  const triggerFootprint = useMemo(
    () => ({ height: triggerSize, width: triggerSize }),
    [triggerSize],
  );

  const toggle = () => {
    if (isOpen) {
      close();
      return;
    }

    const request = ++openRequest.current;
    // Seed the first floating frame, then keep following the mounted footprint.
    footprintRef.current?.measureInWindow((pageX, pageY, width, height) => {
      if (request !== openRequest.current) return;
      const next = { pageX, pageY, width, height };
      liveAnchor.set(next);
      open(next);
    });
  };
  // Every item subscribes to this, so a fresh object each render would re-render
  // the whole panel on any parent update.
  const contextValue = useMemo(() => ({ close, isOpen }), [close, isOpen]);

  const floatingStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: liveAnchor.get()?.pageX ?? 0 },
      { translateY: liveAnchor.get()?.pageY ?? 0 },
    ],
  }));
  const maxPanelHeight = useDerivedValue(() =>
    Math.max(
      0,
      (isPresented
        ? (liveAnchor.get()?.pageY ?? 0) + triggerSize
        : windowHeight - insets.bottom - 16) -
        insets.top -
        16,
    ),
  );
  const panelBoundsStyle = useAnimatedStyle(() => ({ maxHeight: maxPanelHeight.get() }));
  const containerStyle = useAnimatedStyle(() => ({
    borderRadius: interpolate(progress.value, [0, 1], [triggerSize / 2, cornerRadius]),
    height: Math.min(
      maxPanelHeight.get(),
      interpolate(
        progress.value,
        [0, 1],
        [triggerSize, Math.min(panelHeight.get(), maxPanelHeight.get())],
      ),
    ),
    width: interpolate(progress.value, [0, 1], [triggerSize, panelWidth.value]),
  }));
  // Fade out over the first 200/350 of the open so the plus is gone before the
  // panel is readable, rather than the two ghosting through each other.
  const plusStyle = useAnimatedStyle(() => {
    const fade = Math.min(progress.value / (menuFadeMotion.duration / menuOpenMotion.duration), 1);

    return {
      opacity: 1 - fade,
      transform: [
        { translateX: -menuSlideDistance * progress.value },
        { rotate: `${45 * progress.value}deg` },
        { scale: 1 - (1 - menuRestingScale) * progress.value },
      ],
    };
  });

  // The panel lays out inline before it ever opens, so these land while nothing
  // is on screen at that size and there are no frames to animate through. The
  // guard is for sub-pixel layout noise on subsequent passes.
  const handlePanelLayout = (event: LayoutChangeEvent) => {
    const { height, width } = event.nativeEvent.layout;

    if (Math.abs(panelHeight.value - height) > 1) {
      panelHeight.set(Math.ceil(height));
    }

    if (Math.abs(panelWidth.value - width) > 1) {
      panelWidth.set(Math.ceil(width));
    }
  };

  // Rows and dismissal remain shared; this overlay preserves the input context.
  const menu = (
    <>
      <Animated.View style={[panelAnchorStyle, containerStyle]}>
        <MenuPanel
          contentStyle={[
            panelContentStyle,
            { minWidth: minPanelWidth, maxWidth: maxPanelWidth },
            panelBoundsStyle,
          ]}
          elevated={isPresented}
          isOpen={isOpen}
          onLayout={handlePanelLayout}
          progress={progress}
          surfaceClassName={surfaceClassName}
          testID={testID ? `${testID}-panel` : undefined}
        >
          {children}
        </MenuPanel>
      </Animated.View>

      <Pressable
        accessibilityElementsHidden={Boolean(anchor)}
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        accessibilityState={{ expanded: isOpen }}
        className="absolute bottom-0 left-0 items-center justify-center"
        importantForAccessibility={anchor ? 'no-hide-descendants' : 'auto'}
        onPress={toggle}
        pointerEvents={isOpen ? 'none' : 'auto'}
        ref={triggerRef}
        style={triggerFootprint}
        testID={testID ? `${testID}-trigger` : undefined}
      >
        <Animated.View style={plusStyle}>
          <PlusIcon className="size-6 text-foreground" />
        </Animated.View>
      </Pressable>
    </>
  );

  return (
    <>
      {/* Reserves the closed footprint in the parent's flow, and is what gets
          measured — the floating copy is positioned from it. */}
      <Animated.View
        className="relative"
        collapsable={false}
        onLayout={startTracking}
        ref={footprintRef}
        style={[triggerFootprint, style]}
      >
        {anchor ? null : <MenuInteraction value={contextValue}>{menu}</MenuInteraction>}
      </Animated.View>

      {anchor ? (
        <KeyboardMenuOverlay
          isOpen={isOpen}
          isVisible={isVisible}
          onClose={close}
          onClosed={finishClose}
          testID={testID}
        >
          <Animated.View
            accessibilityLabel={accessibilityLabel}
            className="absolute top-0 left-0"
            role="menu"
            style={[triggerFootprint, floatingStyle]}
          >
            {menu}
          </Animated.View>
        </KeyboardMenuOverlay>
      ) : null}
    </>
  );
}

function MorphMenuItem({ icon, label, onPress, selected, testID, trailing }: MorphMenuItemProps) {
  return (
    <MenuRow
      accessibilityState={{ selected }}
      icon={icon}
      label={label}
      onPress={onPress}
      testID={testID}
      trailing={trailing}
    />
  );
}

/**
 * A setting rather than an action, shown as a switch. It still closes the menu
 * on press like every other row: the menu is a single decision either way, and
 * a row that stayed put after being pressed would read as a different kind of
 * control than the ones above it.
 */
function MorphMenuToggle({
  disabled,
  icon,
  label,
  onValueChange,
  testID,
  value,
}: MorphMenuToggleProps) {
  return (
    <MenuRow
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      icon={icon}
      label={label}
      onPress={() => onValueChange(!value)}
      testID={testID}
      trailing={<SwitchIndicator disabled={disabled} size="sm" value={value} />}
    />
  );
}

MorphMenuRoot.displayName = 'Composer.Menu';
MorphMenuItem.displayName = 'Composer.Menu.Item';
MorphMenuToggle.displayName = 'Composer.Menu.Toggle';

function MenuSeparator() {
  return <View className="my-1 h-px bg-border-subtle" />;
}

export const MorphMenu = Object.assign(MorphMenuRoot, {
  Separator: MenuSeparator,
  Item: MorphMenuItem,
  Toggle: MorphMenuToggle,
});

// Pinned bottom-left so the panel grows up and to the right out of the button,
// which is where the composer's add button sits.
const panelAnchorStyle = { bottom: 0, left: 0, position: 'absolute' } as const;
const panelContentStyle = { left: 0, position: 'absolute', bottom: 0 } as const;

export type { MorphMenuItemProps, MorphMenuProps, MorphMenuToggleProps } from './morph-menu.types';
