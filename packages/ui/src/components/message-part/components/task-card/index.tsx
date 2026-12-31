import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import MonitorIcon from '@cherrystudio/app-icons/icons/monitor';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import { BackgroundPressExclusion } from '@ui/components/background-press';
import { Button } from '@ui/components/button';
import { Image } from '@ui/components/image';
import { ShimmerText } from '@ui/components/shimmer-text';
import { TactilePressable, useTactilePress } from '@ui/components/tactile-pressable';
import { Typography } from '@ui/components/typography';
import { Glyph } from '@ui/components/typography/glyph';
import { haptics } from '@ui/haptics';
import { Inline } from '@ui/layout/content-stack';
import { pressMotion } from '@ui/motion/tokens';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { TaskAvatarDock } from '../task-avatar-dock';

const CARD_BASE_CLASS =
  'gap-1 overflow-hidden rounded-2xl border-continuous border border-border px-3.5 py-3';
const CARD_AVATAR_SIZE = 20;

const CARD_CLASS =
  'gap-2.5 overflow-hidden rounded-2xl border-continuous border border-border bg-card p-3.5';
const FOOTER_CLASS =
  'flex-row items-center justify-between gap-2.5 border-t border-border-subtle pt-2';

type CardAction = { onPress: () => void; testID?: string; accessibilityLabel: string };

export type TaskCardProps = {
  title: string;
  metadata?: string;
  notice?: string;
  /** Optional leading avatar renderer such as the remote Agent avatar; falls back to a desktop glyph. */
  renderAvatar?: (size: number) => ReactNode;
  state: 'running' | 'attention' | 'completed' | 'failed' | 'neutral';
  status: string;
  /** Omit for a read-only receipt without a valid navigation target. */
  action?: CardAction;
};

function TaskStatus({
  canOpen,
  state,
  status,
}: {
  canOpen: boolean;
  state: TaskCardProps['state'];
  status: string;
}) {
  return (
    <Inline gap="tight" size="fixed">
      {state === 'running' ? (
        <ShimmerText className="font-medium text-xs" numberOfLines={1}>
          {status}
        </ShimmerText>
      ) : state === 'attention' ? (
        <>
          <View className="size-1.5 shrink-0 rounded-full bg-warning" />
          <Typography.Caption emphasis="medium" tone="warning" numberOfLines={1}>
            {status}
          </Typography.Caption>
        </>
      ) : state === 'completed' ? (
        <>
          <Glyph icon={CheckIcon} size="caption" tone="success" fixed />
          <Typography.Caption numberOfLines={1}>{status}</Typography.Caption>
        </>
      ) : state === 'failed' ? (
        <>
          <Glyph icon={TriangleAlertIcon} size="caption" tone="destructive" fixed />
          <Typography.Caption emphasis="medium" tone="destructive" numberOfLines={1}>
            {status}
          </Typography.Caption>
        </>
      ) : (
        <Typography.Caption tone="subtle" numberOfLines={1}>
          {status}
        </Typography.Caption>
      )}
      {canOpen ? <Glyph icon={ChevronRightIcon} size="caption" tone="subtle" fixed /> : null}
    </Inline>
  );
}

function TaskCardRoot({
  action,
  renderAvatar,
  title,
  state,
  status,
  metadata,
  notice,
}: TaskCardProps) {
  const canOpen = Boolean(action);
  const { animatedStyle, handlePressIn, handlePressOut } = useTactilePress({
    scaleTo: pressMotion.subtleScale,
  });
  const avatar = renderAvatar?.(CARD_AVATAR_SIZE);

  const content = (
    <>
      <Inline gap="control" justify="between">
        <Inline gap="compact" size="remaining">
          {avatar ?? <Glyph icon={MonitorIcon} tone="muted" fixed />}
          <Typography.Compact emphasis="medium" fit="remaining" numberOfLines={1}>
            {title}
          </Typography.Compact>
        </Inline>
        <TaskStatus canOpen={canOpen} state={state} status={status} />
      </Inline>
      {notice || metadata ? (
        <View className={avatar ? 'pl-7' : 'pl-6'}>
          {notice ? (
            <Typography.Caption
              emphasis="medium"
              tone={state === 'failed' ? 'destructive' : 'warning'}
              numberOfLines={1}
            >
              {notice}
            </Typography.Caption>
          ) : (
            <Typography.Caption tone="subtle" numberOfLines={1}>
              {metadata}
            </Typography.Caption>
          )}
        </View>
      ) : null}
    </>
  );

  if (!action) {
    return <View className={`${CARD_BASE_CLASS} bg-card`}>{content}</View>;
  }

  return (
    <BackgroundPressExclusion>
      <Pressable
        accessibilityLabel={action.accessibilityLabel}
        accessibilityRole="button"
        onPress={() => {
          haptics.light();
          action.onPress();
        }}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        testID={action.testID}
      >
        {({ pressed }) => (
          <Animated.View
            className={`${CARD_BASE_CLASS} ${pressed ? 'bg-secondary' : 'bg-card'}`}
            style={animatedStyle}
          >
            {content}
          </Animated.View>
        )}
      </Pressable>
    </BackgroundPressExclusion>
  );
}

type ResultProps = {
  title: string;
  status: string;
  summary?: string;
  metadata: string;
  renderAvatar: (size: number) => ReactNode;
  testID?: string;
  edit: { label: string; onPress: () => void; testID?: string };
  primary?: CardAction & { label: string };
};

function Result({
  title,
  status,
  summary,
  metadata,
  testID,
  edit,
  primary,
  renderAvatar,
}: ResultProps) {
  return (
    <BackgroundPressExclusion>
      <View className={CARD_CLASS} testID={testID}>
        <Inline gap="control">
          {renderAvatar(36)}
          <Typography.Body emphasis="strong" fit="remaining" numberOfLines={1} selectable>
            {title}
          </Typography.Body>
          <Inline gap="tight" size="fixed">
            <Glyph icon={CheckIcon} size="caption" tone="success" fixed />
            <Typography.Caption numberOfLines={1}>{status}</Typography.Caption>
          </Inline>
        </Inline>
        {summary ? (
          <Typography.Caption numberOfLines={2} selectable>
            {summary}
          </Typography.Caption>
        ) : null}
        <View className={FOOTER_CLASS}>
          <Typography.Caption fit="remaining" tone="subtle" numberOfLines={1}>
            {metadata}
          </Typography.Caption>
          <Inline gap="snug" size="fixed">
            <Button
              haptic="light"
              onPress={edit.onPress}
              shape="pill"
              size="sm"
              testID={edit.testID}
              variant={primary ? 'ghost' : 'secondary'}
            >
              <Button.Label numberOfLines={1}>{edit.label}</Button.Label>
              {primary ? null : <Glyph icon={ChevronRightIcon} size="caption" fixed />}
            </Button>
            {primary ? (
              <Button
                accessibilityLabel={primary.accessibilityLabel}
                haptic="light"
                onPress={primary.onPress}
                shape="pill"
                size="sm"
                testID={primary.testID}
                variant="default"
              >
                <Button.Label numberOfLines={1}>{primary.label}</Button.Label>
              </Button>
            ) : null}
          </Inline>
        </View>
      </View>
    </BackgroundPressExclusion>
  );
}

function Progress({ title, failed, status }: { title: string; failed: boolean; status: string }) {
  return (
    <View className="flex-row flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <Typography.Compact emphasis="medium" fit="compress">
        {title}
      </Typography.Compact>
      <Typography.Caption tone={failed ? 'error' : 'muted'}>{status}</Typography.Caption>
    </View>
  );
}

function Preview({
  accessibilityLabel,
  onPress,
  source,
}: {
  accessibilityLabel: string;
  onPress: (source: string) => void;
  source: string;
}) {
  return (
    <TactilePressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="imagebutton"
      className="w-full"
      onPress={() => onPress(source)}
    >
      <Image className="h-44 w-full rounded-md" contentFit="contain" source={source} />
    </TactilePressable>
  );
}

function Operation({ children, testID }: { children: string; testID?: string }) {
  return (
    <View className="flex-row items-center gap-2 py-0.5" testID={testID}>
      <View className="size-1.5 shrink-0 rounded-full bg-muted-foreground" />
      <Typography.Compact fit="remaining" format="code" selectable>
        {children}
      </Typography.Compact>
    </View>
  );
}

export const TaskCard = Object.assign(TaskCardRoot, {
  Result,
  Progress,
  Preview,
  Operation,
  AvatarDock: TaskAvatarDock,
});
