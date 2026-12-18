import ArrowLeftIcon from '@cherrystudio/app-icons/icons/arrow-left';
import EyeOffIcon from '@cherrystudio/app-icons/icons/eye-off';
import MinusIcon from '@cherrystudio/app-icons/icons/minus';
import MonitorIcon from '@cherrystudio/app-icons/icons/monitor';
import MousePointerClickIcon from '@cherrystudio/app-icons/icons/mouse-pointer-click';
import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import RotateCcwIcon from '@cherrystudio/app-icons/icons/rotate-ccw';
import Volume2Icon from '@cherrystudio/app-icons/icons/volume-2';
import XIcon from '@cherrystudio/app-icons/icons/x';
import {
  type ComponentType,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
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
import { Surface } from '../surface';
import { TactilePressable } from '../tactile-pressable';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';

const EDGE_MARGIN = 12;
const TOP_GAP = 8;
const COLLAPSED_PORTRAIT_WIDTH = 76;
const COLLAPSED_LANDSCAPE_WIDTH = 220;
const EXPANDED_PORTRAIT_WIDTH = 220;
const EXPANDED_LANDSCAPE_WIDTH = 320;
const COLLAPSED_INSET = 8;
const EXPANDED_INSET = 8;
const MIN_CONTROL_TOOLBAR_WIDTH = 196;
const DEFAULT_ASPECT = 2.2;
const DECELERATION = 0.998;
const DEFAULT_SLIM_FOOTER_HEIGHT = 48;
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
  back?: string;
  mute?: string;
  unmute?: string;
  hide?: string;
  controlStart?: string;
  controlResume?: string;
  collapse?: string;
  smaller?: string;
  larger?: string;
  reset?: string;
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
  title: string;
  countLabel: string;
  tone?: 'warning';
  completed?: boolean;
  frameAspect?: number | null;
  preview: FloatingPreviewDockThumbnail;
} & (
  | {
      variant: 'collapsed';
      closeLabel?: string;
      onClose?: () => void;
      expandLabel: string;
      onExpand: () => void;
    }
  | {
      variant: 'expanded';
      closeLabel: string;
      onCollapse: () => void;
      onHide?: () => void;
      manualControl?: boolean;
      canManualControl?: boolean;
      soundOn?: boolean;
      onBack?: () => void;
      onToggleSound?: () => void;
      onToggleManualControl?: () => void;
      controlHint?: string | null;
      toolbarLabels?: FloatingPreviewDockToolbarLabels;
      status?: ReactNode;
      children?: ReactNode;
      actions?: ReactNode;
    }
);

export type FloatingPreviewDockProps = DockAnchor & { testID?: string } & (
    | PreviewCardProps
    | (CloseAction & { variant: 'notice'; message: string })
    | {
        variant: 'pill';
        label: string;
        accessibilityLabel?: string;
        countLabel?: string;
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
  countLabel,
  label,
  onPress,
  testID,
  tone,
  topOffset,
}: {
  accessibilityLabel?: string;
  countLabel?: string;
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
              {countLabel ? (
                <Typography.Caption emphasis="medium" format="numeric" tone="muted">
                  {countLabel}
                </Typography.Caption>
              ) : null}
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
  const completed = Boolean(props.completed);
  const manualControl = Boolean(expandedProps?.manualControl);
  const canManualControl = Boolean(expandedProps?.canManualControl);
  const hasFooterCard = Boolean(
    expandedProps && (expandedProps.status || expandedProps.children || expandedProps.actions),
  );

  const window = useWindowDimensions();
  const [layout, setLayout] = useState({ width: window.width, height: window.height });
  const [footerHeight, setFooterHeight] = useState(DEFAULT_SLIM_FOOTER_HEIGHT);
  const containerWidth = useSharedValue(window.width);
  const containerHeight = useSharedValue(window.height);

  const screenAspect =
    window.width > 0 && window.height > 0 ? window.height / window.width : DEFAULT_ASPECT;
  const aspect = props.frameAspect && props.frameAspect > 0 ? props.frameAspect : screenAspect;
  const landscape = aspect < 1;

  const topBound = expanded ? safeTop + EDGE_MARGIN : collapsedTop;
  const expandedBottomBound = safeBottom + EDGE_MARGIN;
  const footerReserve = hasFooterCard ? Math.min(footerHeight, 108) + 8 : 0;
  const availableWidth = Math.max(1, layout.width - EDGE_MARGIN * 2);
  const availableHeight = expanded
    ? Math.max(1, layout.height - topBound - expandedBottomBound - footerReserve)
    : Math.max(1, layout.height - collapsedTop - EDGE_MARGIN * 2);

  const baseWidth = expanded
    ? (landscape ? EXPANDED_LANDSCAPE_WIDTH : EXPANDED_PORTRAIT_WIDTH) *
      clampPipScale(expandedScale)
    : landscape
      ? COLLAPSED_LANDSCAPE_WIDTH
      : COLLAPSED_PORTRAIT_WIDTH;
  const fitted = fitPipSize(
    baseWidth,
    aspect,
    availableWidth,
    availableHeight,
    expanded ? EXPANDED_INSET : COLLAPSED_INSET,
  );
  const minWidth =
    expanded && canManualControl ? Math.min(MIN_CONTROL_TOOLBAR_WIDTH, availableWidth) : 0;
  const viewportWidth = Math.max(fitted.width, minWidth);
  const viewportHeight = fitted.height;
  const columnWidth = hasFooterCard
    ? Math.min(availableWidth, Math.max(viewportWidth, 232))
    : viewportWidth;
  const totalHeight = viewportHeight + (hasFooterCard ? footerHeight + 8 : 0);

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

  // Lift out of bottom corners on completion so the lingering PiP never obscures reply cards.
  useEffect(() => {
    if (!completed) return;
    if (cornerY.get() !== 1) return;
    const bottomInset = isExpandedSv.get() ? expandedBottomSv.get() : bottomOffset.get();
    const maxY = Math.max(
      0,
      containerHeight.get() - topBoundSv.get() - bottomInset - totalHeightSv.get(),
    );
    cornerY.set(0);
    snapOffsetY.set(maxY);
    snapOffsetY.set(withSpring(0, PIP_SNAP_SPRING));
  }, [
    bottomOffset,
    completed,
    containerHeight,
    cornerY,
    expandedBottomSv,
    isExpandedSv,
    snapOffsetY,
    topBoundSv,
    totalHeightSv,
  ]);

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
  // top toolbar pan activates exclusively during manualControl to avoid competing with screenPanGesture.
  const screenPanGesture = useMemo(
    () => createPanGesture(!manualControl),
    [createPanGesture, manualControl],
  );
  const toolbarPanGesture = useMemo(
    () => createPanGesture(expanded && manualControl),
    [createPanGesture, expanded, manualControl],
  );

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

  // Apply pinch scale exclusively to the viewport frame (never distorting the footer card).
  const pinchFrameStyle = useAnimatedStyle(() => ({
    transform: [{ scale: livePinchScale.get() }],
  }));

  const borderClass = manualControl
    ? 'border-2 border-primary'
    : completed
      ? 'border border-border-strong'
      : warning
        ? 'border-2 border-warning'
        : 'border-2 border-success';

  const labels = expandedProps?.toolbarLabels ?? {};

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
          accessibilityLabel={labels.collapse ?? expandedProps.closeLabel}
          accessibilityRole="button"
          className="absolute inset-0 bg-scrim opacity-30"
          onPress={expandedProps.onCollapse}
          testID="pip-scrim"
        />
      ) : null}
      <Animated.View
        className="absolute right-3 items-center gap-1.5"
        pointerEvents="box-none"
        style={[{ top: topBound, width: columnWidth }, positionStyle]}
      >
        <BackgroundPressExclusion className="items-center gap-1.5">
          <GestureDetector gesture={screenGesture}>
            <Animated.View
              className={cn(
                'overflow-hidden border-continuous bg-popover p-1 shadow-lg',
                expanded ? 'rounded-3xl' : 'rounded-2xl',
                borderClass,
                completed ? 'opacity-85' : undefined,
              )}
              style={[{ width: viewportWidth, height: viewportHeight }, pinchFrameStyle]}
              testID="pip-window"
            >
              <View
                className={cn(
                  'size-full overflow-hidden border-continuous bg-secondary',
                  expanded ? 'rounded-2xl' : 'rounded-xl',
                )}
              >
                {screenContent}
                {props.preview.previewSlot && expanded && props.preview.action ? (
                  <TactilePressable
                    accessibilityLabel={props.preview.action.label}
                    accessibilityRole="button"
                    className="absolute inset-0"
                    contentClassName="size-full items-center justify-end pb-10"
                    disabled={props.preview.action.disabled}
                    onPress={props.preview.action.onPress}
                    testID={props.preview.action.testID}
                  >
                    <View
                      className="rounded-full bg-constant-black/65 px-3 py-1"
                      pointerEvents="none"
                    >
                      <Text className="text-xs font-medium text-constant-white">
                        {props.preview.action.label}
                      </Text>
                    </View>
                  </TactilePressable>
                ) : null}
              </View>

              {/* Collapsed tap target overlay: preserves the exact same mounted previewSlot underneath. */}
              {collapsedProps ? (
                <>
                  <TactilePressable
                    accessibilityLabel={collapsedProps.expandLabel}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: false }}
                    accessibilityValue={{ text: props.countLabel }}
                    className="absolute inset-0"
                    contentClassName="size-full"
                    onPress={collapsedProps.onExpand}
                    testID={props.testID}
                  />
                  <View
                    className="absolute inset-x-1.5 bottom-1.5 flex-row items-center justify-center gap-1 rounded-full bg-constant-black/65 px-1.5 py-0.5"
                    pointerEvents="none"
                  >
                    <View
                      className={cn(
                        'size-1.5 shrink-0 rounded-full',
                        completed ? 'bg-muted-foreground' : warning ? 'bg-warning' : 'bg-success',
                      )}
                    />
                    <Text
                      className="shrink text-xs font-medium text-constant-white tabular-nums"
                      numberOfLines={1}
                    >
                      {props.countLabel || props.title}
                    </Text>
                  </View>
                </>
              ) : null}

              {/* Expanded top floating glass toolbar (draggable even while manualControl is active). */}
              {expandedProps ? (
                <>
                  <GestureDetector gesture={toolbarPanGesture}>
                    <View
                      className="absolute inset-x-2 top-2 flex-row items-center gap-1"
                      pointerEvents="box-none"
                    >
                      {manualControl && expandedProps.onBack ? (
                        <PipToolbarButton
                          icon={ArrowLeftIcon}
                          label={labels.back ?? 'Back'}
                          onPress={expandedProps.onBack}
                          testID="pip-back"
                        />
                      ) : null}
                      {expandedProps.onToggleSound ? (
                        <PipToolbarButton
                          dimmed={!expandedProps.soundOn}
                          icon={Volume2Icon}
                          label={
                            expandedProps.soundOn
                              ? (labels.mute ?? 'Mute')
                              : (labels.unmute ?? 'Unmute')
                          }
                          onPress={expandedProps.onToggleSound}
                          testID={expandedProps.soundOn ? 'pip-mute' : 'pip-unmute'}
                        />
                      ) : null}
                      {expandedProps.onHide ? (
                        <PipToolbarButton
                          icon={EyeOffIcon}
                          label={labels.hide ?? 'Hide'}
                          onPress={expandedProps.onHide}
                          testID="pip-close"
                        />
                      ) : null}
                      {manualControl ? (
                        <View
                          className="h-6 min-w-8 flex-1 items-center justify-center"
                          pointerEvents="auto"
                          testID="pip-drag-handle"
                        >
                          <View className="h-1 w-7 rounded-full bg-popover-foreground/45" />
                        </View>
                      ) : (
                        <View className="flex-1" pointerEvents="none" />
                      )}
                      {canManualControl && expandedProps.onToggleManualControl ? (
                        <PipToolbarButton
                          active={manualControl}
                          icon={MousePointerClickIcon}
                          label={
                            manualControl
                              ? (labels.controlResume ?? 'Hand back')
                              : (labels.controlStart ?? 'Direct control')
                          }
                          onPress={expandedProps.onToggleManualControl}
                          testID="pip-control-toggle"
                        />
                      ) : null}
                      <PipToolbarButton
                        icon={XIcon}
                        label={labels.collapse ?? expandedProps.closeLabel}
                        onPress={expandedProps.onCollapse}
                        testID="pip-collapse"
                      />
                    </View>
                  </GestureDetector>

                  {expandedProps.controlHint ? (
                    <View
                      accessibilityLiveRegion="polite"
                      className="absolute top-10 right-2 max-w-44 rounded-xl border border-border-strong bg-popover/95 px-2.5 py-1 shadow-sm"
                      pointerEvents="none"
                      testID="pip-control-hint"
                    >
                      <Typography.Caption numberOfLines={2}>
                        {expandedProps.controlHint}
                      </Typography.Caption>
                    </View>
                  ) : null}

                  {/* Single non-overlapping bottom overlay row: flex-1 truncating label + shrink-0 resize cluster. */}
                  <View
                    className="absolute inset-x-2 bottom-2 flex-row items-center justify-between gap-1.5"
                    pointerEvents="box-none"
                  >
                    <View
                      className="min-w-0 flex-1 flex-row items-center gap-1 rounded-full bg-popover/90 px-2 py-0.5 shadow-sm"
                      pointerEvents="none"
                      testID="pip-label"
                    >
                      <View
                        className={cn(
                          'size-1.5 shrink-0 rounded-full',
                          manualControl
                            ? 'bg-primary'
                            : completed
                              ? 'bg-muted-foreground'
                              : warning
                                ? 'bg-warning'
                                : 'bg-success',
                        )}
                      />
                      <Typography.Caption emphasis="medium" fit="shrink" numberOfLines={1}>
                        {props.title}
                      </Typography.Caption>
                      {props.countLabel ? (
                        <Typography.Caption format="numeric" tone="muted">
                          {props.countLabel}
                        </Typography.Caption>
                      ) : null}
                    </View>

                    <View className="shrink-0 flex-row items-center gap-1">
                      <PipToolbarButton
                        icon={MinusIcon}
                        label={labels.smaller ?? 'Smaller'}
                        onPress={() =>
                          onExpandedScaleChange(clampPipScale(expandedScale / SCALE_STEP))
                        }
                        testID="pip-size-smaller"
                      />
                      <PipToolbarButton
                        icon={PlusIcon}
                        label={labels.larger ?? 'Larger'}
                        onPress={() =>
                          onExpandedScaleChange(clampPipScale(expandedScale * SCALE_STEP))
                        }
                        testID="pip-size-larger"
                      />
                      <PipToolbarButton
                        icon={RotateCcwIcon}
                        label={labels.reset ?? 'Reset size'}
                        onPress={() => onExpandedScaleChange(1)}
                        testID="pip-size-reset"
                      />
                    </View>
                  </View>
                </>
              ) : null}

              <WarningBreathFrame
                active={warning && !manualControl && !completed}
                className={expanded ? 'rounded-3xl' : 'rounded-2xl'}
              />
            </Animated.View>
          </GestureDetector>

          {expandedProps && hasFooterCard ? (
            <View
              onLayout={(event) => {
                const nextH = Math.round(event.nativeEvent.layout.height);
                if (nextH > 0) setFooterHeight((prev) => (prev === nextH ? prev : nextH));
              }}
            >
              <Surface
                className="w-full gap-1.5 border border-border-strong px-2.5 py-2 shadow-md"
                shape="card"
                tone="popover"
              >
                {expandedProps.status ? (
                  <View className="flex-row items-center justify-between gap-2">
                    {expandedProps.status}
                  </View>
                ) : null}
                {expandedProps.children}
                {expandedProps.actions}
              </Surface>
            </View>
          ) : null}
        </BackgroundPressExclusion>
      </Animated.View>
    </View>
  );
}

function PipToolbarButton({
  active = false,
  dimmed = false,
  icon: Icon,
  label,
  onPress,
  testID,
}: {
  active?: boolean;
  dimmed?: boolean;
  icon: ComponentType<{ className?: string }>;
  label: string;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={active ? { selected: true } : undefined}
      className={cn(
        'size-6 items-center justify-center rounded-full shadow-sm active:opacity-75',
        active ? 'bg-primary' : 'border border-border-strong bg-popover/90',
        dimmed ? 'opacity-65' : undefined,
      )}
      hitSlop={6}
      onPress={onPress}
      testID={testID}
    >
      <Icon
        className={cn(
          'size-3',
          active
            ? 'text-primary-foreground'
            : dimmed
              ? 'text-muted-foreground'
              : 'text-popover-foreground',
        )}
      />
    </Pressable>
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
      {action ? (
        <View
          className="absolute bottom-10 self-center rounded-full bg-constant-black/65 px-3 py-1"
          pointerEvents="none"
        >
          <Text className="text-xs font-medium text-constant-white">{action.label}</Text>
        </View>
      ) : null}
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
