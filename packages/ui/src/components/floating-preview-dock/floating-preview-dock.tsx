import MonitorIcon from '@cherrystudio/app-icons/icons/monitor';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { type ReactNode, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, {
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { BackgroundPressExclusion } from '../background-press';
import { Button } from '../button';
import { composerContentGap } from '../composer/utils/composer-dock-layout';
import { Image } from '../image';
import { ScrollInteractionBoundary } from '../scroll-interaction';
import { useScrollInteraction } from '../scroll-interaction/scroll-interaction-context';
import { Surface } from '../surface';
import { TactilePressable } from '../tactile-pressable';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';

const styles = StyleSheet.create({
  border: { borderWidth: StyleSheet.hairlineWidth },
  divider: { borderTopWidth: StyleSheet.hairlineWidth },
});

type DockAnchor = {
  composerHeight?: SharedValue<number>;
  dockLift?: SharedValue<number>;
  editorMorphing?: SharedValue<boolean>;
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

type PreviewCardProps = CloseAction & {
  title: string;
  countLabel: string;
  preview: FloatingPreviewDockThumbnail;
} & (
    | { variant: 'collapsed'; expandLabel: string; onExpand: () => void }
    | {
        variant: 'expanded';
        onCollapse: () => void;
        status: ReactNode;
        children?: ReactNode;
        actions: ReactNode;
      }
  );

export type FloatingPreviewDockProps = DockAnchor & { testID?: string } & (
    | PreviewCardProps
    | (CloseAction & { variant: 'notice'; message: string })
    | { variant: 'pill'; label: string; tone?: 'warning'; onPress: () => void }
  );

export function FloatingPreviewDock(props: FloatingPreviewDockProps) {
  const { composerHeight, dockLift, editorMorphing, variant } = props;
  const { bottom } = useSafeAreaInsets();
  const { progress } = useReanimatedKeyboardAnimation();
  const [clearance, setClearance] = useState(0);
  const offset = useDerivedValue(
    () =>
      Math.max(bottom, composerHeight?.get() ?? 0) +
      (composerHeight ? (dockLift?.get() ?? 0) : 0) +
      composerContentGap,
  );
  const anchorStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -offset.get() }],
  }));

  // Only translation tracks intermediate editor and keyboard frames. Resize the
  // scroll viewport once both settle, keeping the header and actions reachable.
  useAnimatedReaction(
    () => {
      if (variant !== 'expanded' || editorMorphing?.get()) return null;
      const keyboardProgress = progress.get();
      return keyboardProgress > 0 && keyboardProgress < 1 ? null : offset.get();
    },
    (next, previous) => {
      if (next !== null && next !== previous) scheduleOnRN(setClearance, next);
    },
  );

  return (
    <View
      accessibilityViewIsModal={variant === 'expanded'}
      className="absolute inset-0 z-20"
      pointerEvents="box-none"
    >
      {props.variant === 'expanded' ? (
        <Pressable
          accessible={false}
          className="absolute inset-0 bg-scrim/40"
          onPress={props.onCollapse}
        />
      ) : null}
      <Animated.View
        className="absolute inset-x-4 top-3 bottom-0 justify-end"
        pointerEvents="box-none"
        style={variant === 'expanded' ? [anchorStyle, { paddingTop: clearance }] : anchorStyle}
      >
        <DockContent {...props} />
      </Animated.View>
    </View>
  );
}

function DockContent(props: FloatingPreviewDockProps) {
  if (props.variant === 'notice') {
    return (
      <BackgroundPressExclusion>
        <Surface
          className="flex-row items-center gap-2 border border-border p-3"
          testID={props.testID}
        >
          <Typography.Compact accessibilityLiveRegion="polite" fit="fill">
            {props.message}
          </Typography.Compact>
          <Button
            accessibilityLabel={props.closeLabel}
            icon={<XIcon />}
            onPress={props.onClose}
            size="sm"
            variant="ghost"
          />
        </Surface>
      </BackgroundPressExclusion>
    );
  }

  if (props.variant === 'pill') {
    const warning = props.tone === 'warning';
    return (
      <BackgroundPressExclusion className="max-w-full self-end">
        <Surface
          shape="pill"
          style={styles.border}
          className={warning ? 'border-warning shadow-sm' : 'border-border shadow-sm'}
        >
          <TactilePressable
            accessibilityLabel={props.label}
            accessibilityRole="button"
            contentClassName="min-h-12 flex-row items-center gap-2 px-3 py-2"
            onPress={props.onPress}
            testID={props.testID}
          >
            {warning ? (
              <View className="size-1.5 rounded-full bg-warning" />
            ) : (
              <Glyph icon={MonitorIcon} tone="muted" />
            )}
            <Typography.Compact emphasis="medium" fit="shrink" tone={props.tone}>
              {props.label}
            </Typography.Compact>
          </TactilePressable>
        </Surface>
      </BackgroundPressExclusion>
    );
  }

  const expanded = props.variant === 'expanded';
  const preview = <Preview expanded={expanded} preview={props.preview} />;
  const count = (
    <View className="rounded-full bg-secondary px-2 py-0.5">
      <Typography.Caption format="code">{props.countLabel}</Typography.Caption>
    </View>
  );
  return (
    <BackgroundPressExclusion
      className={
        expanded ? 'max-h-full w-56 max-w-full shrink self-center' : 'w-24 max-w-full self-end'
      }
      onAccessibilityEscape={expanded ? props.onCollapse : undefined}
      testID={expanded ? props.testID : undefined}
    >
      <Surface className="shrink border-border shadow-sm" style={styles.border}>
        <View
          className={
            expanded ? 'flex-row items-center gap-1 px-3' : 'flex-row items-center gap-0.5 pl-2'
          }
        >
          {expanded ? (
            <Typography.Compact emphasis="strong" fit="remaining" numberOfLines={2}>
              {props.title}
            </Typography.Compact>
          ) : (
            <Typography.Caption emphasis="medium" fit="remaining" tone="default" numberOfLines={1}>
              {props.title}
            </Typography.Caption>
          )}
          <Button
            accessibilityLabel={props.closeLabel}
            hitSlop={expanded ? 6 : 4}
            icon={<XIcon />}
            onPress={props.onClose}
            size={expanded ? 'sm' : 'xs'}
            variant="ghost"
          />
        </View>
        {expanded ? (
          <>
            <ScrollInteractionBoundary>
              {(handlers) => (
                <ScrollView
                  {...handlers}
                  className="min-h-0 grow-0 shrink"
                  contentContainerClassName="gap-2 pb-2"
                >
                  {preview}
                  <View className="gap-2 px-3">
                    <View className="flex-row flex-wrap items-center justify-between gap-1">
                      {props.status}
                      {count}
                    </View>
                    {props.children}
                  </View>
                </ScrollView>
              )}
            </ScrollInteractionBoundary>
            <View
              className="flex-row flex-wrap justify-center gap-1.5 border-border p-2"
              style={styles.divider}
            >
              {props.actions}
            </View>
          </>
        ) : (
          <>
            {props.preview.action ? preview : null}
            <TactilePressable
              accessibilityLabel={props.expandLabel}
              accessibilityRole="button"
              accessibilityState={{ expanded: false }}
              accessibilityValue={{ text: props.countLabel }}
              onPress={props.onExpand}
              testID={props.testID}
            >
              {props.preview.action ? null : preview}
              <View className="min-h-12 flex-row items-center justify-center gap-1 p-1">
                <Glyph icon={MonitorIcon} tone="muted" />
                {count}
              </View>
            </TactilePressable>
          </>
        )}
      </Surface>
    </BackgroundPressExclusion>
  );
}

function Preview({
  expanded,
  preview,
}: {
  expanded: boolean;
  preview: FloatingPreviewDockThumbnail;
}) {
  const interaction = useScrollInteraction();
  const { accessibilityLabel, action, screenshotBase64, unavailableLabel } = preview;
  const content = (
    <View
      className={`${expanded ? 'h-52' : 'h-32'} items-center justify-center gap-1 bg-secondary`}
    >
      {screenshotBase64 ? (
        <Image
          accessible={expanded && !action}
          accessibilityLabel={accessibilityLabel}
          cachePolicy="none"
          className="size-full"
          contentFit="contain"
          source={`data:image/jpeg;base64,${screenshotBase64}`}
        />
      ) : (
        <>
          <Glyph icon={MonitorIcon} size={expanded ? 'preview' : 'control'} tone="muted" />
          {expanded ? (
            <Typography.Caption align="center" className="px-2">
              {unavailableLabel}
            </Typography.Caption>
          ) : null}
        </>
      )}
    </View>
  );
  if (!action) return content;
  return (
    <TactilePressable
      accessibilityLabel={action.label}
      accessibilityRole="button"
      disabled={action.disabled}
      onPress={() => {
        if (!interaction?.isRecognitionBlocked()) action.onPress();
      }}
      testID={action.testID}
    >
      {content}
      <Typography.Caption align="center" className="px-1 pt-1" emphasis="medium" tone="primary">
        {action.label}
      </Typography.Caption>
    </TactilePressable>
  );
}
