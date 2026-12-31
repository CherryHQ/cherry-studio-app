import BoxIcon from '@cherrystudio/app-icons/icons/box';
import { type ReactNode, useMemo, useState } from 'react';
import { type LayoutChangeEvent, Pressable, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, {
  cancelAnimation,
  type DerivedValue,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { haptics } from '../../haptics';
import { edgePanelInsets } from '../../layout/edge-panel';
import { spring } from '../../motion/tokens';
import { useBreathingOpacity } from '../../motion/use-breathing-opacity';
import { cn } from '../../utils/cn';
import { pressSurface } from '../../utils/press-surface';
import { useCommittedCallback } from '../../utils/use-committed-callback';
import { BackgroundPressExclusion } from '../background-press';
import { Surface } from '../surface';
import { Glyph } from '../typography/glyph';
import { PanelContents, PanelSection, PanelTask } from './panel-contents';
import {
  avoidTurnDirectoryY,
  clampHandleY,
  DEFAULT_HANDLE_DOCK,
  HANDLE_HEIGHT,
  HANDLE_WIDTH,
  ratioToY,
  type PanelDock,
  resolvePopoverWidth,
  resolveSnapSide,
  yToRatio,
} from './panel-geometry';
import type { useDockedPanel } from './use-docked-panel';
import { usePanelClip } from './use-panel-clip';
export type DockedPanelProps = {
  children: ReactNode;
  controller: ReturnType<typeof useDockedPanel>;
  handleLabel: string;
  handleHint: string;
  active: boolean;
  initialDock?: PanelDock | null;
  onDockChange: (dock: PanelDock) => void;
  idPrefix?: string;

  bottomAccessoryHeight: SharedValue<number>;
  contentBottomInset: number;
  contentTopInset: number;
  dockLift?: SharedValue<number>;
  hasTurnDirectory: boolean;
  keyboardOffset: number;
};

const HANDLE_SIZE = { width: HANDLE_WIDTH, height: HANDLE_HEIGHT };
const BAR_WIDTH = 4.5;

function DockedPanelPopover({
  bottomY,
  children,
  close,
  dockY,
  edgeProgress,
  idPrefix,
  isOpen,
  minY,
  panelProgress,
  popoverHeight,
  setPopoverHeight,
  width,
}: {
  bottomY: DerivedValue<number>;
  children: ReactNode;
  close: () => void;
  dockY: DerivedValue<number>;
  edgeProgress: SharedValue<number>;
  idPrefix: string;
  isOpen: boolean;
  minY: number;
  panelProgress: SharedValue<number>;
  popoverHeight: number;
  setPopoverHeight: (height: number) => void;
  width: number;
}) {
  const backdropStyle = useAnimatedStyle(() => ({ opacity: 0.12 * panelProgress.get() }));
  const panelPosition = usePanelClip({
    edgeProgress,
    panelProgress,
    dockY,
    width,
    minY,
    bottomY,
    popoverHeight,
  });

  return (
    <>
      <Animated.View
        className="absolute inset-0 bg-scrim"
        pointerEvents="none"
        style={backdropStyle}
      />
      {isOpen ? (
        <BackgroundPressExclusion className="absolute inset-0">
          <Pressable
            accessible={false}
            className="absolute inset-0"
            onPress={close}
            testID={`${idPrefix}-backdrop`}
          />
        </BackgroundPressExclusion>
      ) : null}
      <Animated.View
        accessibilityElementsHidden={!isOpen}
        accessibilityViewIsModal={isOpen}
        className={cn(
          'absolute top-0 left-0 max-w-full shadow-md',
          pressSurface.panel.outerRadiusClassName,
        )}
        importantForAccessibility={isOpen ? 'auto' : 'no-hide-descendants'}
        onLayout={(event) => setPopoverHeight(event.nativeEvent.layout.height)}
        pointerEvents={isOpen ? 'auto' : 'none'}
        style={[{ width: resolvePopoverWidth(width) }, panelPosition]}
        testID={`${idPrefix}-popover`}
      >
        <Surface shape="card" tone="popover" className="border border-border-subtle bg-popover">
          {children}
        </Surface>
      </Animated.View>
    </>
  );
}

function Frame({
  children,
  controller,
  handleHint,
  handleLabel,
  active,
  initialDock: storedDock,
  onDockChange,
  idPrefix = 'docked-panel',
  bottomAccessoryHeight,
  contentBottomInset,
  contentTopInset,
  dockLift,
  hasTurnDirectory,
  keyboardOffset,
}: DockedPanelProps) {
  const {
    isOpen,
    isVisible,
    open,
    close,
    wake,
    tuck,
    panelProgress,
    wakeProgress,
    popoverHeight,
    setPopoverHeight,
    reducedMotion,
  } = controller;
  const initialDock = storedDock ?? DEFAULT_HANDLE_DOCK;
  const persistDock = useCommittedCallback((dock: PanelDock) => {
    onDockChange(dock);
    haptics.light();
  });
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const { height: keyboardHeight, progress: keyboardProgress } = useReanimatedKeyboardAnimation();
  const edgeProgress = useSharedValue(initialDock.side === 'left' ? 0 : 1);
  const dockRatio = useSharedValue(initialDock.yRatio);
  const panOffsetX = useSharedValue(0);
  const panOffsetY = useSharedValue(0);
  const dragStart = useSharedValue({ x: 0, y: 0 });
  const breath = useBreathingOpacity({
    active: active && !isOpen,
  });
  const { width, height } = viewport;
  const maxX = Math.max(0, width - HANDLE_WIDTH);
  const {
    triggerRightInset: turnDirectoryInset,
    top: minY,
    bottom,
  } = edgePanelInsets(contentTopInset, contentBottomInset);
  const bottomClearance = useDerivedValue(
    () =>
      bottomAccessoryHeight.get() +
      (dockLift?.get() ??
        Math.max(0, -keyboardHeight.get() - keyboardProgress.get() * keyboardOffset)),
  );
  const bottomY = useDerivedValue(() =>
    Math.max(minY, height - contentBottomInset - bottomClearance.get() - 12),
  );
  const maxY = useDerivedValue(() => Math.max(minY, bottomY.get() - HANDLE_HEIGHT));
  // The directory adds 8 points of hit slop beyond its visual trigger.
  const rightDockHasRail = hasTurnDirectory && turnDirectoryInset < HANDLE_WIDTH + 8;
  const railCenter = useDerivedValue(() => (minY + height - bottom - bottomClearance.get()) / 2);
  const dockX = useDerivedValue(() => edgeProgress.get() * maxX);
  const dockY = useDerivedValue(() => {
    const y = ratioToY(dockRatio.get(), minY, maxY.get());
    return rightDockHasRail && edgeProgress.get() === 1
      ? avoidTurnDirectoryY(y, railCenter.get(), minY, maxY.get())
      : y;
  });

  const [handleFits, setHandleFits] = useState(true);
  useAnimatedReaction(
    () => bottomY.get() - minY >= HANDLE_HEIGHT,
    (fits, previous) => {
      if (fits !== previous) {
        scheduleOnRN(setHandleFits, fits);
      }
    },
  );
  const handlePosition = useAnimatedStyle(() => ({
    opacity: bottomY.get() - minY >= HANDLE_HEIGHT ? 1 : 0,
    transform: [
      { translateX: clampHandleY(dockX.get() + panOffsetX.get(), 0, maxX) },
      { translateY: clampHandleY(dockY.get() + panOffsetY.get(), minY, maxY.get()) },
    ],
  }));
  const barStyle = useAnimatedStyle(() => ({
    opacity: (1 - wakeProgress.get()) * breath.get(),
    transform: [{ translateX: (HANDLE_WIDTH - BAR_WIDTH - 10) * edgeProgress.get() }],
  }));
  const capsuleStyle = useAnimatedStyle(() => ({
    opacity: wakeProgress.get(),
    transform: [{ scale: 0.9 + 0.1 * wakeProgress.get() }],
  }));
  const gesture = useMemo(() => {
    const pan = Gesture.Pan()
      .minDistance(6)
      .maxPointers(1)
      .onStart(() => {
        'worklet';
        wake();
        cancelAnimation(panOffsetX);
        cancelAnimation(panOffsetY);
        dragStart.set({
          x: clampHandleY(dockX.get() + panOffsetX.get(), 0, maxX),
          y: clampHandleY(dockY.get() + panOffsetY.get(), minY, maxY.get()),
        });
      })
      .onUpdate(({ translationX, translationY }) => {
        'worklet';
        const start = dragStart.get();
        panOffsetX.set(start.x + translationX - dockX.get());
        panOffsetY.set(start.y + translationY - dockY.get());
      })
      .onEnd(({ velocityX, velocityY }, success) => {
        'worklet';
        if (success) {
          const x = clampHandleY(dockX.get() + panOffsetX.get(), 0, maxX);
          const y = clampHandleY(dockY.get() + panOffsetY.get(), minY, maxY.get());
          const side = resolveSnapSide(x + HANDLE_WIDTH / 2, velocityX, width);
          const nextY =
            side === 'right' && rightDockHasRail
              ? avoidTurnDirectoryY(y, railCenter.get(), minY, maxY.get())
              : y;
          const yRatio = yToRatio(nextY, minY, maxY.get());
          edgeProgress.set(side === 'left' ? 0 : 1);
          dockRatio.set(yRatio);
          panOffsetX.set(x - (side === 'right' ? maxX : 0));
          panOffsetY.set(y - nextY);
          scheduleOnRN(persistDock, { side, yRatio });
        }
        panOffsetX.set(
          reducedMotion
            ? 0
            : withSpring(0, { ...spring.settle, velocity: success ? velocityX : 0 }),
        );
        panOffsetY.set(
          reducedMotion
            ? 0
            : withSpring(0, { ...spring.settle, velocity: success ? velocityY : 0 }),
        );
        tuck();
      });
    const tap = Gesture.Tap()
      .runOnJS(true)
      .onEnd((_event, success) => {
        if (success) open();
      });
    return Gesture.Race(pan, tap);
  }, [
    dockRatio,
    dockX,
    dockY,
    dragStart,
    edgeProgress,
    maxX,
    maxY,
    minY,
    open,
    panOffsetX,
    panOffsetY,
    railCenter,
    persistDock,
    reducedMotion,
    rightDockHasRail,
    tuck,
    wake,
    width,
  ]);

  function onLayout(event: LayoutChangeEvent) {
    const { width, height } = event.nativeEvent.layout;
    setViewport((current) =>
      current.width === width && current.height === height ? current : { width, height },
    );
  }

  return (
    <View
      className={isVisible ? 'absolute inset-0 z-10' : 'absolute inset-0'}
      onLayout={onLayout}
      pointerEvents="box-none"
    >
      {isVisible ? (
        <DockedPanelPopover
          bottomY={bottomY}
          close={close}
          dockY={dockY}
          edgeProgress={edgeProgress}
          idPrefix={idPrefix}
          isOpen={isOpen}
          minY={minY}
          panelProgress={panelProgress}
          popoverHeight={popoverHeight}
          setPopoverHeight={setPopoverHeight}
          width={width}
        >
          {children}
        </DockedPanelPopover>
      ) : null}
      {!isOpen && width > 0 ? (
        <Animated.View
          accessibilityElementsHidden={!handleFits}
          className="absolute top-0 left-0"
          importantForAccessibility={handleFits ? 'auto' : 'no-hide-descendants'}
          pointerEvents={handleFits ? 'auto' : 'none'}
          style={[HANDLE_SIZE, handlePosition]}
        >
          <BackgroundPressExclusion>
            <GestureDetector gesture={gesture}>
              <View
                accessible
                accessibilityActions={[{ name: 'activate' }]}
                accessibilityHint={handleHint}
                accessibilityLabel={handleLabel}
                accessibilityRole="button"
                accessibilityState={{ expanded: false }}
                onAccessibilityAction={(event) => {
                  if (event.nativeEvent.actionName === 'activate') open();
                }}
                className="items-center justify-center"
                collapsable={false}
                style={HANDLE_SIZE}
                testID={`${idPrefix}-handle`}
              >
                <Animated.View
                  className="absolute left-[5px] h-10 rounded-full bg-foreground"
                  style={[{ width: BAR_WIDTH }, barStyle]}
                />
                <Animated.View style={capsuleStyle}>
                  <Surface
                    interactive
                    shape="pill"
                    tone="chrome"
                    className="border border-border-subtle bg-popover shadow-sm"
                  >
                    <View className="h-11 w-9 items-center justify-center">
                      <Glyph icon={BoxIcon} />
                    </View>
                  </Surface>
                </Animated.View>
              </View>
            </GestureDetector>
          </BackgroundPressExclusion>
        </Animated.View>
      ) : null}
    </View>
  );
}

export const DockedPanel = Object.assign(Frame, {
  Contents: PanelContents,
  Section: PanelSection,
  Task: PanelTask,
});
