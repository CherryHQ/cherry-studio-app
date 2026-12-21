import ArrowLeftIcon from '@cherrystudio/app-icons/icons/arrow-left';
import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import EyeOffIcon from '@cherrystudio/app-icons/icons/eye-off';
import MonitorIcon from '@cherrystudio/app-icons/icons/monitor';
import MousePointerClickIcon from '@cherrystudio/app-icons/icons/mouse-pointer-click';
import SquareIcon from '@cherrystudio/app-icons/icons/square';
import XIcon from '@cherrystudio/app-icons/icons/x';
import {
  type ComponentType,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { toolbarMetrics } from '../../layout/toolbar-metrics';
import { ambientMotion, spring } from '../../motion/tokens';
import { useBreathingOpacity } from '../../motion/use-breathing-opacity';
import { cn } from '../../utils';
import { BackgroundPressExclusion } from '../background-press';
import { Button } from '../button';
import { composerContentGap } from '../composer/utils/composer-dock-layout';
import { Image } from '../image';
import { ActionMenu, type MenuItem } from '../menu';
import { Surface } from '../surface';
import { TactilePressable } from '../tactile-pressable';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';

const EDGE_MARGIN = 12;
const TOP_GAP = 8;
const COLLAPSED_PORTRAIT_WIDTH = 84;
const COLLAPSED_LANDSCAPE_WIDTH = 220;
const EXPANDED_PORTRAIT_WIDTH = 220;
const EXPANDED_LANDSCAPE_WIDTH = 320;
const FRAME_INSET = 4;
const TOOLBAR_HEIGHT = 48;
const TOOLBAR_GAP = 8;
const DEFAULT_ASPECT = 2.2;
const DECELERATION = 0.998;
const SCALE_STEP = 1.2;
const PIP_SNAP_SPRING = { ...spring.settle, reduceMotion: ReduceMotion.System };

export const PIP_MIN_SCALE = 0.65;
export const PIP_MAX_SCALE = 1.8;

export function clampPipScale(value: number): number {
  'worklet';
  if (!Number.isFinite(value)) return 1;
  return Math.min(PIP_MAX_SCALE, Math.max(PIP_MIN_SCALE, value));
}

export function fitPipSize(
  baseWidth: number,
  aspect: number,
  availableWidth: number,
  availableHeight: number,
  inset: number,
): { width: number; height: number } {
  const ratio = Number.isFinite(aspect) && aspect > 0 ? aspect : DEFAULT_ASPECT;
  const width = Math.max(1, availableWidth);
  const height = Math.max(1, availableHeight);
  const padding = Math.min(Math.max(0, inset), Math.min(width / 2, height / 2));
  const content = Math.min(
    Math.max(0.1, baseWidth - padding),
    Math.min(width - padding, (height - padding) / ratio),
  );
  return {
    width: Math.round(content + padding),
    height: Math.round(content * ratio + padding),
  };
}

export function projectPipVelocity(velocity: number): number {
  'worklet';
  return (velocity / 1000) * (DECELERATION / (1 - DECELERATION));
}

export function snapPipCorner(
  x: number,
  y: number,
  vx: number,
  vy: number,
  minX: number,
  maxY: number,
): { cornerX: 0 | 1; cornerY: 0 | 1 } {
  'worklet';
  const px = x + projectPipVelocity(vx);
  const py = y + projectPipVelocity(vy);
  const corners = [
    { cornerX: 0 as const, cornerY: 0 as const, cx: minX, cy: 0 },
    { cornerX: 1 as const, cornerY: 0 as const, cx: 0, cy: 0 },
    { cornerX: 0 as const, cornerY: 1 as const, cx: minX, cy: maxY },
    { cornerX: 1 as const, cornerY: 1 as const, cx: 0, cy: maxY },
  ];
  let best = corners[1];
  let bestDist = Infinity;
  for (const candidate of corners) {
    const dx = candidate.cx - px;
    const dy = candidate.cy - py;
    const dist = Math.hypot(dx, dy);
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }
  return { cornerX: best.cornerX, cornerY: best.cornerY };
}

const styles = StyleSheet.create({
  border: { borderWidth: StyleSheet.hairlineWidth },
});

type ReadableNumber = Readonly<Pick<SharedValue<number>, 'get'>>;

type DockAnchor = {
  composerHeight?: SharedValue<number>;
  dockLift?: SharedValue<number>;
  /** Clearance below the screen header for top-anchored floating controls. */
  topInset?: number;
  /** Keep mounted while hidden to preserve dragged corner and zoom scale. */
  hidden?: boolean;
};

type CloseAction = {
  closeLabel: string;
  onClose: () => void;
};

export type FloatingPreviewDockToolbarLabels = {
  back: string;
  more: string;
  hide: string;
  controlStart: string;
  controlResume: string;
  smaller: string;
  larger: string;
  reset: string;
};

type FloatingPreviewDockThumbnail = {
  screenshotBase64?: string | null;
  previewSlot?: ReactNode;
  accessibilityLabel: string;
  unavailableLabel: string;
  action?: {
    label: string;
    onPress: () => void;
    disabled?: boolean;
    testID?: string;
  };
};

type PreviewCardProps = {
  tone?: 'warning';
  frameAspect?: number | null;
  preview: FloatingPreviewDockThumbnail;
} & (
  | {
      variant: 'collapsed';
      expandLabel: string;
      onExpand: () => void;
    }
  | {
      variant: 'expanded';
      closeLabel: string;
      onCollapse: () => void;
      onHide?: () => void;
      manualControl?: boolean;
      onBack?: () => void;
      onToggleManualControl?: () => void;
      toolbarLabels: FloatingPreviewDockToolbarLabels;
      stop?: { label: string; onPress: () => void; disabled?: boolean };
      menuItems?: readonly MenuItem[];
      attention?: ReactNode;
    }
);

export type FloatingPreviewDockProps = DockAnchor & { testID?: string } & (
    | PreviewCardProps
    | (CloseAction & { variant: 'notice'; message: string })
    | {
        variant: 'pill';
        label: string;
        accessibilityLabel?: string;
        tone?: 'warning';
        onPress: () => void;
      }
  );

export function FloatingPreviewDock(props: FloatingPreviewDockProps) {
  const { composerHeight, dockLift, hidden, topInset } = props;
  const { bottom, top = 0 } = useSafeAreaInsets();
  const resolvedTop = (topInset ?? top + toolbarMetrics.rowHeight) + TOP_GAP;
  // Persist the user's chosen PiP corner and scale across expand/collapse/hide transitions.
  // 0 = left, 1 = right; 0 = top, 1 = bottom. Default top-right below chat header.
  const cornerX = useSharedValue<0 | 1>(1);
  const cornerY = useSharedValue<0 | 1>(0);
  const [expandedScale, setExpandedScale] = useState(1);
  const bottomOffset = useDerivedValue(
    () =>
      Math.max(bottom, composerHeight?.get() ?? 0) +
      (composerHeight ? (dockLift?.get() ?? 0) : 0) +
      composerContentGap,
  );

  if (hidden) return null;

  if (props.variant === 'notice') {
    return <NoticeBanner {...props} bottomOffset={bottomOffset} />;
  }

  if (props.variant === 'pill') {
    return <TopMinimizedPill {...props} topOffset={resolvedTop} />;
  }

  // Keep ONE persistent PipWindow mounted across collapsed <-> expanded transitions so native
  // PhoneControlPreviewView never unmounts, flashes blank, or drops its display binding.
  return (
    <PipWindow
      props={props}
      bottomOffset={bottomOffset}
      collapsedTop={resolvedTop}
      cornerX={cornerX}
      cornerY={cornerY}
      expandedScale={expandedScale}
      onExpandedScaleChange={setExpandedScale}
      safeBottom={bottom}
      safeTop={top}
    />
  );
}

function NoticeBanner({
  bottomOffset,
  closeLabel,
  message,
  onClose,
  testID,
}: CloseAction & {
  bottomOffset: ReadableNumber;
  message: string;
  testID?: string;
}) {
  const anchorStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -bottomOffset.get() }],
  }));
  return (
    <View className="absolute inset-0 z-20" pointerEvents="box-none">
      <Animated.View
        className="absolute inset-x-4 bottom-0 justify-end"
        pointerEvents="box-none"
        style={anchorStyle}
      >
        <BackgroundPressExclusion>
          <Surface className="flex-row items-center gap-2 border border-border p-3" testID={testID}>
            <Typography.Compact accessibilityLiveRegion="polite" fit="fill">
              {message}
            </Typography.Compact>
            <Button
              accessibilityLabel={closeLabel}
              icon={<XIcon />}
              onPress={onClose}
              size="sm"
              variant="ghost"
            />
          </Surface>
        </BackgroundPressExclusion>
      </Animated.View>
    </View>
  );
}

function TopMinimizedPill({
  accessibilityLabel,
  label,
  onPress,
  testID,
  tone,
  topOffset,
}: {
  accessibilityLabel?: string;
  label: string;
  onPress: () => void;
  testID?: string;
  tone?: 'warning';
  topOffset: number;
}) {
  const warning = tone === 'warning';
  return (
    <View className="absolute inset-0 z-20" pointerEvents="box-none">
      <View
        className="absolute inset-x-3 items-end"
        pointerEvents="box-none"
        style={{ top: topOffset }}
      >
        <BackgroundPressExclusion className="max-w-full">
          <Surface
            shape="pill"
            tone="popover"
            style={styles.border}
            className={warning ? 'border-warning shadow-md' : 'border-border-strong shadow-md'}
          >
            <TactilePressable
              accessibilityLabel={accessibilityLabel ?? label}
              accessibilityRole="button"
              contentClassName="min-h-9 flex-row items-center gap-1.5 px-3 py-1.5"
              onPress={onPress}
              testID={testID}
            >
              {warning ? (
                <View className="size-2 shrink-0 rounded-full bg-warning" />
              ) : (
                <Glyph icon={MonitorIcon} size="inline" tone="muted" />
              )}
              <Typography.Compact emphasis="medium" fit="shrink" numberOfLines={1} tone={tone}>
                {label}
              </Typography.Compact>
            </TactilePressable>
          </Surface>
        </BackgroundPressExclusion>
      </View>
    </View>
  );
}

function WarningBreathFrame({ active, className }: { active: boolean; className: string }) {
  const pulse = useBreathingOpacity({
    active,
    minOpacity: 0.45,
    maxOpacity: 1,
    restingOpacity: 1,
    durationMs: ambientMotion.pulseDuration,
  });

  const pulseStyle = useAnimatedStyle(() => ({
    opacity: pulse.get(),
  }));

  if (!active) return null;

  return (
    <Animated.View
      className={cn('pointer-events-none absolute inset-0 border-2 border-warning', className)}
      pointerEvents="none"
      style={pulseStyle}
    />
  );
}

function PipWindow({
  bottomOffset,
  collapsedTop,
  cornerX,
  cornerY,
  expandedScale,
  onExpandedScaleChange,
  props,
  safeBottom,
  safeTop,
}: {
  props: Extract<FloatingPreviewDockProps, { variant: 'collapsed' | 'expanded' }>;
  bottomOffset: ReadableNumber;
  collapsedTop: number;
  cornerX: SharedValue<0 | 1>;
  cornerY: SharedValue<0 | 1>;
  expandedScale: number;
  onExpandedScaleChange: (next: number) => void;
  safeTop: number;
  safeBottom: number;
}) {
  const expanded = props.variant === 'expanded';
  const expandedProps = expanded ? props : null;
  const collapsedProps = !expanded ? props : null;
  const warning = props.tone === 'warning';
  const manualControl = Boolean(expandedProps?.manualControl);
  const [attentionHeight, setAttentionHeight] = useState(0);
  const attention = expandedProps?.attention;
  const window = useWindowDimensions();
  const [layout, setLayout] = useState({ width: window.width, height: window.height });
  const containerWidth = useSharedValue(window.width);
  const containerHeight = useSharedValue(window.height);

  const screenAspect =
    window.width > 0 && window.height > 0 ? window.height / window.width : DEFAULT_ASPECT;
  const aspect = props.frameAspect && props.frameAspect > 0 ? props.frameAspect : screenAspect;
  const landscape = aspect < 1;

  const topBound = expanded ? safeTop + EDGE_MARGIN : collapsedTop;
  const expandedBottomBound = safeBottom + EDGE_MARGIN;
  const controlsHeight = expanded
    ? TOOLBAR_HEIGHT + TOOLBAR_GAP + (attention ? attentionHeight + TOOLBAR_GAP : 0)
    : 0;
  const availableWidth = Math.max(1, layout.width - EDGE_MARGIN * 2);
  const availableHeight = expanded
    ? Math.max(1, layout.height - topBound - expandedBottomBound - controlsHeight)
    : Math.max(1, layout.height - collapsedTop - EDGE_MARGIN * 2);

  const baseWidth = expanded
    ? (landscape ? EXPANDED_LANDSCAPE_WIDTH : EXPANDED_PORTRAIT_WIDTH) *
      clampPipScale(expandedScale)
    : landscape
      ? COLLAPSED_LANDSCAPE_WIDTH
      : COLLAPSED_PORTRAIT_WIDTH;
  const fitted = fitPipSize(baseWidth, aspect, availableWidth, availableHeight, FRAME_INSET);
  const viewportWidth = fitted.width;
  const viewportHeight = fitted.height;
  // Fit the preview independently from the controls so narrow phones never stretch.
  const toolbarWidth = manualControl && expandedProps?.onBack ? 292 : 248;
  const columnWidth = expanded
    ? Math.min(availableWidth, Math.max(viewportWidth, toolbarWidth))
    : viewportWidth;
  const totalHeight = viewportHeight + controlsHeight;

  const colWidthSv = useSharedValue(columnWidth);
  const totalHeightSv = useSharedValue(totalHeight);
  const isExpandedSv = useSharedValue(expanded);
  const topBoundSv = useSharedValue(topBound);
  const expandedBottomSv = useSharedValue(expandedBottomBound);
  const committedScaleSv = useSharedValue(expandedScale);
  const livePinchScale = useSharedValue(1);
  const snapOffsetX = useSharedValue(0);
  const snapOffsetY = useSharedValue(0);
  const dragStartX = useSharedValue(0);
  const dragStartY = useSharedValue(0);
  const isDragging = useSharedValue(false);
  const liveDragX = useSharedValue(0);
  const liveDragY = useSharedValue(0);

  useLayoutEffect(() => {
    colWidthSv.set(columnWidth);
    totalHeightSv.set(totalHeight);
    isExpandedSv.set(expanded);
    topBoundSv.set(topBound);
    expandedBottomSv.set(expandedBottomBound);
  }, [
    colWidthSv,
    columnWidth,
    expanded,
    expandedBottomBound,
    expandedBottomSv,
    isExpandedSv,
    topBound,
    topBoundSv,
    totalHeight,
    totalHeightSv,
  ]);

  // Synchronously commit the new scale AND reset livePinchScale in the exact same paint frame
  // so releasing a two-finger pinch never flashes/snaps back for 1-3 frames.
  useLayoutEffect(() => {
    committedScaleSv.set(expandedScale);
    livePinchScale.set(1);
  }, [committedScaleSv, expandedScale, livePinchScale]);

  const commitScale = useCallback(
    (next: number) => {
      onExpandedScaleChange(clampPipScale(next));
    },
    [onExpandedScaleChange],
  );

  const createPanGesture = useCallback(
    (enabled: boolean) =>
      Gesture.Pan()
        .enabled(enabled)
        .minDistance(8)
        .onStart(() => {
          'worklet';
          const minX = Math.min(0, -(containerWidth.get() - EDGE_MARGIN * 2 - colWidthSv.get()));
          const bInset = isExpandedSv.get() ? expandedBottomSv.get() : bottomOffset.get();
          const maxY = Math.max(
            0,
            containerHeight.get() - topBoundSv.get() - bInset - totalHeightSv.get(),
          );
          const currentX = (cornerX.get() === 1 ? 0 : minX) + snapOffsetX.get();
          const currentY = (cornerY.get() === 0 ? 0 : maxY) + snapOffsetY.get();
          dragStartX.set(currentX);
          dragStartY.set(currentY);
          liveDragX.set(currentX);
          liveDragY.set(currentY);
          isDragging.set(true);
        })
        .onUpdate((event) => {
          'worklet';
          const minX = Math.min(0, -(containerWidth.get() - EDGE_MARGIN * 2 - colWidthSv.get()));
          const bInset = isExpandedSv.get() ? expandedBottomSv.get() : bottomOffset.get();
          const maxY = Math.max(
            0,
            containerHeight.get() - topBoundSv.get() - bInset - totalHeightSv.get(),
          );
          const nextX = Math.min(0, Math.max(minX, dragStartX.get() + event.translationX));
          const nextY = Math.min(maxY, Math.max(0, dragStartY.get() + event.translationY));
          liveDragX.set(nextX);
          liveDragY.set(nextY);
        })
        .onEnd((event) => {
          'worklet';
          const minX = Math.min(0, -(containerWidth.get() - EDGE_MARGIN * 2 - colWidthSv.get()));
          const bInset = isExpandedSv.get() ? expandedBottomSv.get() : bottomOffset.get();
          const maxY = Math.max(
            0,
            containerHeight.get() - topBoundSv.get() - bInset - totalHeightSv.get(),
          );
          const currentX = liveDragX.get();
          const currentY = liveDragY.get();
          const next = snapPipCorner(
            currentX,
            currentY,
            event.velocityX,
            event.velocityY,
            minX,
            maxY,
          );
          const targetX = next.cornerX === 1 ? 0 : minX;
          const targetY = next.cornerY === 0 ? 0 : maxY;
          cornerX.set(next.cornerX);
          cornerY.set(next.cornerY);
          snapOffsetX.set(currentX - targetX);
          snapOffsetY.set(currentY - targetY);
          isDragging.set(false);
          snapOffsetX.set(withSpring(0, PIP_SNAP_SPRING));
          snapOffsetY.set(withSpring(0, PIP_SNAP_SPRING));
        })
        .onFinalize(() => {
          'worklet';
          if (isDragging.get()) {
            const minX = Math.min(0, -(containerWidth.get() - EDGE_MARGIN * 2 - colWidthSv.get()));
            const bInset = isExpandedSv.get() ? expandedBottomSv.get() : bottomOffset.get();
            const maxY = Math.max(
              0,
              containerHeight.get() - topBoundSv.get() - bInset - totalHeightSv.get(),
            );
            const targetX = cornerX.get() === 1 ? 0 : minX;
            const targetY = cornerY.get() === 0 ? 0 : maxY;
            snapOffsetX.set(liveDragX.get() - targetX);
            snapOffsetY.set(liveDragY.get() - targetY);
            isDragging.set(false);
            snapOffsetX.set(withSpring(0, PIP_SNAP_SPRING));
            snapOffsetY.set(withSpring(0, PIP_SNAP_SPRING));
          }
        }),
    [
      bottomOffset,
      colWidthSv,
      containerHeight,
      containerWidth,
      cornerX,
      cornerY,
      dragStartX,
      dragStartY,
      expandedBottomSv,
      isDragging,
      isExpandedSv,
      liveDragX,
      liveDragY,
      snapOffsetX,
      snapOffsetY,
      topBoundSv,
      totalHeightSv,
    ],
  );

  // Screen surface drag/pinch disables during manualControl so 100% of touches flow to native view;
  // The detached toolbar stays draggable without stealing gestures from the virtual screen.
  const screenPanGesture = useMemo(
    () => createPanGesture(!manualControl),
    [createPanGesture, manualControl],
  );
  const toolbarPanGesture = useMemo(() => createPanGesture(expanded), [createPanGesture, expanded]);

  const pinchGesture = useMemo(
    () =>
      Gesture.Pinch()
        .enabled(expanded && !manualControl)
        .onUpdate((event) => {
          'worklet';
          const base = committedScaleSv.get();
          const clampedTarget = clampPipScale(base * event.scale);
          livePinchScale.set(base > 0 ? clampedTarget / base : 1);
        })
        .onEnd(() => {
          'worklet';
          const finalScale = clampPipScale(committedScaleSv.get() * livePinchScale.get());
          if (Math.abs(finalScale - committedScaleSv.get()) < 0.001) {
            livePinchScale.set(1);
          } else {
            scheduleOnRN(commitScale, finalScale);
          }
        })
        .onFinalize((_, success) => {
          'worklet';
          if (!success) {
            livePinchScale.set(1);
          }
        }),
    [commitScale, committedScaleSv, expanded, livePinchScale, manualControl],
  );

  const screenGesture = useMemo(
    () => (expanded ? Gesture.Race(pinchGesture, screenPanGesture) : screenPanGesture),
    [expanded, pinchGesture, screenPanGesture],
  );

  const positionStyle = useAnimatedStyle(() => {
    const minX = Math.min(0, -(containerWidth.get() - EDGE_MARGIN * 2 - colWidthSv.get()));
    const bInset = isExpandedSv.get() ? expandedBottomSv.get() : bottomOffset.get();
    const maxY = Math.max(
      0,
      containerHeight.get() - topBoundSv.get() - bInset - totalHeightSv.get(),
    );
    const tx = isDragging.get()
      ? liveDragX.get()
      : (cornerX.get() === 1 ? 0 : minX) + snapOffsetX.get();
    const ty = isDragging.get()
      ? liveDragY.get()
      : (cornerY.get() === 0 ? 0 : maxY) + snapOffsetY.get();
    return {
      transform: [{ translateX: tx }, { translateY: ty }],
    };
  });

  // Apply pinch scale exclusively to the viewport frame (leaving controls at their native size).
  const pinchFrameStyle = useAnimatedStyle(() => ({
    transform: [{ scale: livePinchScale.get() }],
  }));

  const labels = expandedProps?.toolbarLabels;
  const menuItems: MenuItem[] = expandedProps
    ? [
        ...(expandedProps.menuItems ?? []),
        {
          id: 'pip-size-smaller',
          group: 'size',
          label: expandedProps.toolbarLabels.smaller,
          disabled: expandedScale <= PIP_MIN_SCALE,
          onPress: () => commitScale(expandedScale / SCALE_STEP),
        },
        {
          id: 'pip-size-larger',
          group: 'size',
          label: expandedProps.toolbarLabels.larger,
          disabled: expandedScale >= PIP_MAX_SCALE,
          onPress: () => commitScale(expandedScale * SCALE_STEP),
        },
        {
          id: 'pip-size-reset',
          group: 'size',
          label: expandedProps.toolbarLabels.reset,
          disabled: expandedScale === 1,
          onPress: () => commitScale(1),
        },
      ]
    : [];
  const screenContent = props.preview.previewSlot ? (
    <View className="size-full" pointerEvents={expanded ? 'auto' : 'none'} testID="pip-frame">
      {props.preview.previewSlot}
    </View>
  ) : expanded ? (
    <ExpandedFallbackPreview preview={props.preview} />
  ) : props.preview.screenshotBase64 ? (
    <Image
      accessible={false}
      cachePolicy="none"
      className="size-full"
      contentFit="contain"
      source={`data:image/jpeg;base64,${props.preview.screenshotBase64}`}
    />
  ) : (
    <View className="size-full items-center justify-center bg-secondary px-2">
      <Glyph icon={MonitorIcon} size="control" tone={warning ? 'warning' : 'muted'} />
    </View>
  );

  return (
    <View
      className={cn('absolute inset-0', expanded ? 'z-30' : 'z-20')}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        if (width > 0 && height > 0) {
          containerWidth.set(width);
          containerHeight.set(height);
          setLayout((prev) =>
            prev.width === width && prev.height === height ? prev : { width, height },
          );
        }
      }}
      pointerEvents="box-none"
      testID={expanded ? props.testID : undefined}
    >
      {expandedProps ? (
        <Pressable
          accessibilityLabel={expandedProps.closeLabel}
          accessibilityRole="button"
          className="absolute inset-0 bg-scrim opacity-30"
          onPress={expandedProps.onCollapse}
          testID="pip-scrim"
        />
      ) : null}
      <Animated.View
        className="absolute right-3 items-center"
        pointerEvents="box-none"
        style={[{ top: topBound, width: columnWidth }, positionStyle]}
      >
        <BackgroundPressExclusion fullWidth className="items-center gap-2">
          {expandedProps && labels ? (
            <GestureDetector gesture={toolbarPanGesture}>
              <View
                className="w-full flex-row items-center justify-between rounded-full bg-popover px-1 shadow-md"
                style={{ height: TOOLBAR_HEIGHT }}
                testID="pip-toolbar"
              >
                {expandedProps.onHide ? (
                  <PipToolbarButton
                    icon={EyeOffIcon}
                    label={labels.hide}
                    onPress={expandedProps.onHide}
                    testID="pip-close"
                  />
                ) : null}
                {manualControl && expandedProps.onBack ? (
                  <PipToolbarButton
                    icon={ArrowLeftIcon}
                    label={labels.back}
                    onPress={expandedProps.onBack}
                    testID="pip-back"
                  />
                ) : null}
                <View
                  className="h-full flex-1 items-center justify-center"
                  pointerEvents="auto"
                  testID="pip-drag-handle"
                >
                  <View className="h-1 w-5 rounded-full bg-border-strong" />
                </View>
                {expandedProps.onToggleManualControl ? (
                  <PipToolbarButton
                    active={manualControl}
                    icon={MousePointerClickIcon}
                    label={manualControl ? labels.controlResume : labels.controlStart}
                    onPress={expandedProps.onToggleManualControl}
                    testID="pip-control-toggle"
                  />
                ) : null}
                {expandedProps.stop ? (
                  <PipToolbarButton
                    icon={SquareIcon}
                    label={expandedProps.stop.label}
                    disabled={expandedProps.stop.disabled}
                    onPress={expandedProps.stop.onPress}
                    testID="pip-stop"
                  />
                ) : null}
                <ActionMenu actionTiming="onSelect" items={menuItems}>
                  <View
                    accessibilityLabel={labels.more}
                    accessibilityRole="button"
                    className="size-11 shrink items-center justify-center"
                    testID="pip-more"
                  >
                    <Glyph icon={EllipsisIcon} size="control" />
                  </View>
                </ActionMenu>
                <PipToolbarButton
                  icon={XIcon}
                  label={expandedProps.closeLabel}
                  onPress={expandedProps.onCollapse}
                  testID="pip-collapse"
                />
              </View>
            </GestureDetector>
          ) : null}
          {attention ? (
            <View
              className="w-full gap-2 rounded-2xl bg-popover p-3 shadow-sm"
              testID="pip-attention"
              onLayout={(event) => setAttentionHeight(Math.ceil(event.nativeEvent.layout.height))}
            >
              {attention}
            </View>
          ) : null}
          <GestureDetector gesture={screenGesture}>
            <Animated.View
              className={cn(
                'border-continuous p-0.5 shadow-md',
                expanded ? 'rounded-4xl' : 'rounded-2xl',
                manualControl ? 'bg-primary' : 'bg-border-strong',
              )}
              style={[{ width: viewportWidth, height: viewportHeight }, pinchFrameStyle]}
              testID="pip-window"
            >
              <View
                className={cn(
                  'size-full overflow-hidden border-continuous bg-secondary',
                  expanded ? 'rounded-3xl' : 'rounded-xl',
                )}
              >
                {screenContent}
                {props.preview.previewSlot && expanded && props.preview.action ? (
                  <TactilePressable
                    accessibilityLabel={props.preview.action.label}
                    accessibilityRole="button"
                    className="absolute inset-0"
                    disabled={props.preview.action.disabled}
                    onPress={props.preview.action.onPress}
                    testID={props.preview.action.testID}
                  />
                ) : null}
              </View>
              {collapsedProps ? (
                <TactilePressable
                  accessibilityLabel={collapsedProps.expandLabel}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: false }}
                  className="absolute inset-0"
                  contentClassName="size-full"
                  onPress={collapsedProps.onExpand}
                  testID={props.testID}
                />
              ) : null}
              <WarningBreathFrame
                active={warning && !manualControl}
                className={expanded ? 'rounded-4xl' : 'rounded-2xl'}
              />
            </Animated.View>
          </GestureDetector>
        </BackgroundPressExclusion>
      </Animated.View>
    </View>
  );
}

function PipToolbarButton({
  active = false,
  disabled,
  icon: Icon,
  label,
  onPress,
  testID,
}: {
  active?: boolean;
  disabled?: boolean;
  icon: ComponentType<{ className?: string }>;
  label: string;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <TactilePressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ selected: active, disabled }}
      className="size-11 shrink"
      contentClassName="size-full items-center justify-center"
      disabled={disabled}
      onPress={onPress}
      testID={testID}
    >
      <View
        collapsable={false}
        className={cn('size-9 items-center justify-center rounded-full', active && 'bg-primary')}
      >
        <Icon
          className={cn('size-5', active ? 'text-primary-foreground' : 'text-popover-foreground')}
        />
      </View>
    </TactilePressable>
  );
}

function ExpandedFallbackPreview({ preview }: { preview: FloatingPreviewDockThumbnail }) {
  const { accessibilityLabel, action, screenshotBase64, unavailableLabel } = preview;
  const frame = (
    <View className="size-full items-center justify-center bg-secondary">
      {screenshotBase64 ? (
        <Image
          accessible={!action}
          accessibilityLabel={accessibilityLabel}
          cachePolicy="none"
          className="size-full"
          contentFit="contain"
          source={`data:image/jpeg;base64,${screenshotBase64}`}
        />
      ) : (
        <View className="items-center justify-center gap-1.5 px-4">
          <Glyph icon={MonitorIcon} size="control" tone="muted" />
          <Typography.Caption align="center">{unavailableLabel}</Typography.Caption>
        </View>
      )}
    </View>
  );

  if (!action) return frame;

  return (
    <TactilePressable
      accessibilityLabel={action.label}
      accessibilityRole="button"
      contentClassName="size-full"
      disabled={action.disabled}
      onPress={action.onPress}
      testID={action.testID}
    >
      {frame}
    </TactilePressable>
  );
}
