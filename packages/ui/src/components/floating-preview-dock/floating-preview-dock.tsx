import MonitorIcon from '@cherrystudio/app-icons/icons/monitor';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { type ReactNode, useMemo } from 'react';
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

import { toolbarMetrics } from '../../layout/toolbar-metrics';
import { spring } from '../../motion/tokens';
import { cn } from '../../utils';
import { BackgroundPressExclusion } from '../background-press';
import { BottomSheet } from '../bottom-sheet';
import { Button } from '../button';
import { Badge } from '../chip/badge';
import { composerContentGap } from '../composer/utils/composer-dock-layout';
import { Image } from '../image';
import { Surface } from '../surface';
import { TactilePressable } from '../tactile-pressable';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';

const EDGE_MARGIN = 16;
const TOP_GAP = 8;
const PIP_WIDTH = 96;
const PIP_HEIGHT = 192;
const VELOCITY_PROJECTION = 0.14;
const PIP_SNAP_SPRING = { ...spring.settle, reduceMotion: ReduceMotion.System };

const styles = StyleSheet.create({
  border: { borderWidth: StyleSheet.hairlineWidth },
});

type ReadableNumber = Readonly<Pick<SharedValue<number>, 'get'>>;

type DockAnchor = {
  composerHeight?: SharedValue<number>;
  dockLift?: SharedValue<number>;
  /** Clearance below the screen header for top-anchored floating controls. */
  topInset?: number;
};

type CloseAction = {
  closeLabel: string;
  onClose: () => void;
};

type FloatingPreviewDockThumbnail = {
  screenshotBase64?: string | null;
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
  preview: FloatingPreviewDockThumbnail;
} & (
  | (CloseAction & { variant: 'collapsed'; expandLabel: string; onExpand: () => void })
  | {
      variant: 'expanded';
      closeLabel: string;
      onCollapse: () => void;
      status: ReactNode;
      children?: ReactNode;
      actions: ReactNode;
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
  const { composerHeight, dockLift, topInset } = props;
  const { bottom, top = 0 } = useSafeAreaInsets();
  const resolvedTop = (topInset ?? top + toolbarMetrics.rowHeight) + TOP_GAP;
  // Persist the user's chosen PiP corner across expand/collapse and minimize/restore transitions.
  // 0 = left, 1 = right; 0 = top, 1 = bottom. Default top-right below chat header.
  const cornerX = useSharedValue(1);
  const cornerY = useSharedValue(0);
  const bottomOffset = useDerivedValue(
    () =>
      Math.max(bottom, composerHeight?.get() ?? 0) +
      (composerHeight ? (dockLift?.get() ?? 0) : 0) +
      composerContentGap,
  );

  if (props.variant === 'expanded') {
    return <ExpandedSheet {...props} />;
  }

  if (props.variant === 'notice') {
    return <NoticeBanner {...props} bottomOffset={bottomOffset} />;
  }

  if (props.variant === 'pill') {
    return <TopMinimizedPill {...props} topOffset={resolvedTop} />;
  }

  return (
    <DraggablePip
      {...props}
      bottomOffset={bottomOffset}
      cornerX={cornerX}
      cornerY={cornerY}
      topOffset={resolvedTop}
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
        className="absolute inset-x-4 items-end"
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
              contentClassName="min-h-10 flex-row items-center gap-2 px-3 py-1.5"
              onPress={onPress}
              testID={testID}
            >
              <View
                className={cn(
                  'size-1.5 shrink-0 rounded-full',
                  warning ? 'bg-warning' : 'bg-success',
                )}
              />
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

function DraggablePip({
  bottomOffset,
  closeLabel,
  cornerX,
  cornerY,
  countLabel,
  expandLabel,
  onClose,
  onExpand,
  preview,
  testID,
  tone,
  topOffset,
}: Extract<FloatingPreviewDockProps, { variant: 'collapsed' }> & {
  bottomOffset: ReadableNumber;
  cornerX: SharedValue<number>;
  cornerY: SharedValue<number>;
  topOffset: number;
}) {
  const warning = tone === 'warning';
  const window = useWindowDimensions();
  const containerWidth = useSharedValue(window.width);
  const containerHeight = useSharedValue(window.height);
  const snapOffsetX = useSharedValue(0);
  const snapOffsetY = useSharedValue(0);
  const dragStartX = useSharedValue(0);
  const dragStartY = useSharedValue(0);
  const isDragging = useSharedValue(false);
  const liveDragX = useSharedValue(0);
  const liveDragY = useSharedValue(0);

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(8)
        .onStart(() => {
          'worklet';
          const minX = Math.min(0, -(containerWidth.get() - EDGE_MARGIN * 2 - PIP_WIDTH));
          const maxY = Math.max(
            0,
            containerHeight.get() - topOffset - bottomOffset.get() - PIP_HEIGHT,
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
          const minX = Math.min(0, -(containerWidth.get() - EDGE_MARGIN * 2 - PIP_WIDTH));
          const maxY = Math.max(
            0,
            containerHeight.get() - topOffset - bottomOffset.get() - PIP_HEIGHT,
          );
          const nextX = Math.min(0, Math.max(minX, dragStartX.get() + event.translationX));
          const nextY = Math.min(maxY, Math.max(0, dragStartY.get() + event.translationY));
          liveDragX.set(nextX);
          liveDragY.set(nextY);
        })
        .onEnd((event) => {
          'worklet';
          const minX = Math.min(0, -(containerWidth.get() - EDGE_MARGIN * 2 - PIP_WIDTH));
          const maxY = Math.max(
            0,
            containerHeight.get() - topOffset - bottomOffset.get() - PIP_HEIGHT,
          );
          const currentX = liveDragX.get();
          const currentY = liveDragY.get();
          const projectedX = currentX + event.velocityX * VELOCITY_PROJECTION;
          const projectedY = currentY + event.velocityY * VELOCITY_PROJECTION;
          const nextCornerX = projectedX < minX / 2 ? 0 : 1;
          const nextCornerY = projectedY > maxY / 2 ? 1 : 0;
          const targetX = nextCornerX === 1 ? 0 : minX;
          const targetY = nextCornerY === 0 ? 0 : maxY;
          cornerX.set(nextCornerX);
          cornerY.set(nextCornerY);
          snapOffsetX.set(currentX - targetX);
          snapOffsetY.set(currentY - targetY);
          isDragging.set(false);
          snapOffsetX.set(withSpring(0, PIP_SNAP_SPRING));
          snapOffsetY.set(withSpring(0, PIP_SNAP_SPRING));
        })
        .onFinalize(() => {
          'worklet';
          if (isDragging.get()) {
            const minX = Math.min(0, -(containerWidth.get() - EDGE_MARGIN * 2 - PIP_WIDTH));
            const maxY = Math.max(
              0,
              containerHeight.get() - topOffset - bottomOffset.get() - PIP_HEIGHT,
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
      containerHeight,
      containerWidth,
      cornerX,
      cornerY,
      dragStartX,
      dragStartY,
      isDragging,
      liveDragX,
      liveDragY,
      snapOffsetX,
      snapOffsetY,
      topOffset,
    ],
  );

  const animatedStyle = useAnimatedStyle(() => {
    const minX = Math.min(0, -(containerWidth.get() - EDGE_MARGIN * 2 - PIP_WIDTH));
    const maxY = Math.max(0, containerHeight.get() - topOffset - bottomOffset.get() - PIP_HEIGHT);
    if (isDragging.get()) {
      return {
        transform: [{ translateX: liveDragX.get() }, { translateY: liveDragY.get() }],
      };
    }
    const baseX = cornerX.get() === 1 ? 0 : minX;
    const baseY = cornerY.get() === 0 ? 0 : maxY;
    return {
      transform: [
        { translateX: baseX + snapOffsetX.get() },
        { translateY: baseY + snapOffsetY.get() },
      ],
    };
  });

  return (
    <View
      className="absolute inset-0 z-20"
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        if (width > 0 && height > 0) {
          containerWidth.set(width);
          containerHeight.set(height);
        }
      }}
      pointerEvents="box-none"
    >
      <GestureDetector gesture={panGesture}>
        <Animated.View
          className="absolute right-4"
          pointerEvents="box-none"
          style={[{ top: topOffset }, animatedStyle]}
        >
          <BackgroundPressExclusion>
            <View className="rounded-2xl border-continuous bg-popover shadow-md">
              <View
                className={cn(
                  'h-48 w-24 overflow-hidden rounded-2xl border-continuous bg-popover',
                  warning ? 'border border-warning' : 'border border-border-strong',
                )}
              >
                <TactilePressable
                  accessibilityLabel={expandLabel}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: false }}
                  accessibilityValue={{ text: countLabel }}
                  contentClassName="h-48 w-24"
                  onPress={onExpand}
                  testID={testID}
                >
                  {preview.screenshotBase64 ? (
                    <Image
                      accessible={false}
                      cachePolicy="none"
                      className="size-full"
                      contentFit="cover"
                      source={`data:image/jpeg;base64,${preview.screenshotBase64}`}
                    />
                  ) : (
                    <View className="size-full items-center justify-center bg-secondary px-2">
                      <Glyph
                        icon={MonitorIcon}
                        size="control"
                        tone={warning ? 'warning' : 'muted'}
                      />
                    </View>
                  )}
                  <View
                    className="absolute inset-x-1.5 bottom-1.5 flex-row items-center justify-center gap-1.5 rounded-full bg-constant-black/65 px-2 py-1"
                    pointerEvents="none"
                  >
                    <View
                      className={cn(
                        'size-1.5 shrink-0 rounded-full',
                        warning ? 'bg-warning' : 'bg-success',
                      )}
                    />
                    <Text
                      className="shrink text-xs font-medium text-constant-white tabular-nums"
                      numberOfLines={1}
                    >
                      {countLabel}
                    </Text>
                  </View>
                </TactilePressable>
                <Pressable
                  accessibilityLabel={closeLabel}
                  accessibilityRole="button"
                  className="absolute top-1.5 right-1.5 size-6 items-center justify-center rounded-full bg-constant-black/60 active:opacity-80"
                  hitSlop={10}
                  onPress={onClose}
                >
                  <XIcon className="size-3.5 text-constant-white" />
                </Pressable>
              </View>
            </View>
          </BackgroundPressExclusion>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

function ExpandedSheet({
  actions,
  children,
  closeLabel,
  countLabel,
  onCollapse,
  preview,
  status,
  testID,
  title,
  tone,
}: Extract<FloatingPreviewDockProps, { variant: 'expanded' }>) {
  return (
    <BottomSheet
      closeAction={{ accessibilityLabel: closeLabel }}
      footer={actions}
      headerAction={<Badge label={countLabel} tone={tone === 'warning' ? 'warning' : 'neutral'} />}
      onClose={onCollapse}
      open
      size="content"
      testID={testID}
      title={title}
    >
      <View className="gap-3 px-4 pb-4">
        <ExpandedPreview preview={preview} />
        <View className="flex-row items-center justify-between gap-2">{status}</View>
        {children}
      </View>
    </BottomSheet>
  );
}

function ExpandedPreview({ preview }: { preview: FloatingPreviewDockThumbnail }) {
  const { accessibilityLabel, action, screenshotBase64, unavailableLabel } = preview;
  const frame = (
    <View
      className={cn(
        'overflow-hidden rounded-2xl border-continuous border border-border bg-secondary',
        screenshotBase64
          ? 'h-56 items-center justify-center'
          : 'h-28 items-center justify-center gap-1.5 px-4',
      )}
    >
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
        <>
          <Glyph icon={MonitorIcon} size="control" tone="muted" />
          <Typography.Caption align="center">{unavailableLabel}</Typography.Caption>
        </>
      )}
      {action ? (
        <View
          className="absolute bottom-2.5 self-center rounded-full bg-constant-black/65 px-3 py-1"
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
      disabled={action.disabled}
      onPress={action.onPress}
      testID={action.testID}
    >
      {frame}
    </TactilePressable>
  );
}
