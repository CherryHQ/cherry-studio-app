import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import MonitorIcon from '@cherrystudio/app-icons/icons/monitor';
import PaperclipIcon from '@cherrystudio/app-icons/icons/paperclip';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { haptics } from '../../../haptics';
import { Inline } from '../../../layout/content-stack';
import { pressMotion } from '../../../motion/tokens';
import { cn } from '../../../utils';
import { BackgroundPressExclusion } from '../../background-press';
import { Button } from '../../button';
import { Image } from '../../image';
import { ActivityDot } from '../../progress/activity-dot';
import { ShimmerText } from '../../shimmer-text';
import { useTactilePress } from '../../tactile-pressable';
import { Typography } from '../../typography';
import { Glyph } from '../../typography/glyph';
import { TaskPill, TaskStrip } from './task-strip';

const CARD_BASE_CLASS = 'gap-2 overflow-hidden rounded-2xl border-continuous border px-3.5 py-3';

const CARD_CLASS =
  'gap-2.5 overflow-hidden rounded-2xl border-continuous border border-border bg-card p-3.5';
const FOOTER_CLASS =
  'flex-row items-center justify-between gap-2.5 border-t border-border-subtle pt-2';

type CardAction = { onPress: () => void; testID?: string; accessibilityLabel: string };

export type TaskCardProps = {
  title: string;
  metadata?: string;
  summary?: string;
  attachments?: string;
  notice?: string;
  actionLabel?: string;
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
        <>
          <ActivityDot active tone="primary" />
          <ShimmerText className="font-medium text-xs" numberOfLines={1}>
            {status}
          </ShimmerText>
        </>
      ) : state === 'attention' ? (
        <View className="flex-row items-center gap-1.5 rounded-full border border-warning-border bg-warning-subtle px-2 py-0.5">
          <ActivityDot active tone="warning" />
          <Typography.Caption emphasis="medium" tone="warningContrast" numberOfLines={1}>
            {status}
          </Typography.Caption>
        </View>
      ) : state === 'completed' ? (
        <>
          <Glyph icon={CheckIcon} size="caption" tone="success" fixed />
          <Typography.Caption numberOfLines={1}>{status}</Typography.Caption>
        </>
      ) : state === 'failed' ? (
        <>
          <Glyph icon={TriangleAlertIcon} size="caption" tone="error" fixed />
          <Typography.Caption emphasis="medium" tone="error" numberOfLines={1}>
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
  actionLabel,
  attachments,
  metadata,
  notice,
  state,
  status,
  summary,
  title,
}: TaskCardProps) {
  const canOpen = Boolean(action);
  const { animatedStyle, handlePressIn, handlePressOut } = useTactilePress({
    scaleTo: pressMotion.subtleScale,
  });
  const isAttention = state === 'attention';
  const isFailed = state === 'failed';
  const hasAttentionBanner = isAttention && Boolean(notice || (canOpen && actionLabel));
  const hasFailedBanner = isFailed && Boolean(notice);
  const hasMiddle = Boolean(summary || hasAttentionBanner || hasFailedBanner || notice);
  const hasFooter = Boolean(metadata || attachments);
  const borderClass = isAttention
    ? 'border-warning-border'
    : isFailed
      ? 'border-error-border'
      : 'border-border';

  const content = (
    <>
      <Inline align="start" gap="control" justify="between">
        <Inline align="start" gap="compact" size="remaining">
          <View className="pt-0.5">
            <Glyph icon={MonitorIcon} tone={isAttention ? 'warning' : 'muted'} fixed />
          </View>
          <Typography.Compact emphasis="strong" fit="remaining" numberOfLines={2}>
            {title}
          </Typography.Compact>
        </Inline>
        <TaskStatus canOpen={canOpen && !hasAttentionBanner} state={state} status={status} />
      </Inline>
      {summary ? (
        <Typography.Caption tone="muted" numberOfLines={2}>
          {summary}
        </Typography.Caption>
      ) : null}
      {hasAttentionBanner ? (
        <View className="flex-row items-center justify-between gap-2 rounded-xl border-continuous bg-warning-subtle px-2.5 py-2">
          <Inline gap="compact" size="remaining">
            <Glyph icon={TriangleAlertIcon} size="caption" tone="warningContrast" fixed />
            <Typography.Caption
              emphasis="medium"
              fit="remaining"
              numberOfLines={2}
              tone="warningContrast"
            >
              {notice ?? actionLabel}
            </Typography.Caption>
          </Inline>
          {canOpen ? (
            <Inline gap="tight" size="fixed">
              {notice && actionLabel ? (
                <Typography.Caption emphasis="medium" numberOfLines={1} tone="warningContrast">
                  {actionLabel}
                </Typography.Caption>
              ) : null}
              <Glyph icon={ChevronRightIcon} size="caption" tone="warningContrast" fixed />
            </Inline>
          ) : null}
        </View>
      ) : hasFailedBanner ? (
        <View className="rounded-xl border-continuous bg-error-subtle px-2.5 py-2">
          <Typography.Caption numberOfLines={2} tone="error">
            {notice}
          </Typography.Caption>
        </View>
      ) : notice ? (
        <Typography.Caption tone="muted" numberOfLines={2}>
          {notice}
        </Typography.Caption>
      ) : null}
      {hasFooter ? (
        <View
          className={hasMiddle ? FOOTER_CLASS : 'flex-row items-center justify-between gap-2.5'}
        >
          {metadata ? (
            <Typography.Caption fit="remaining" tone="subtle" numberOfLines={1}>
              {metadata}
            </Typography.Caption>
          ) : (
            <View className="flex-1" />
          )}
          {attachments ? (
            <Inline gap="tight" size="fixed">
              <Glyph icon={PaperclipIcon} size="indicator" tone="subtle" fixed />
              <Typography.Caption tone="subtle" numberOfLines={1}>
                {attachments}
              </Typography.Caption>
            </Inline>
          ) : null}
        </View>
      ) : null}
    </>
  );

  if (!action) {
    return <View className={cn(CARD_BASE_CLASS, borderClass, 'bg-card')}>{content}</View>;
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
            className={cn(CARD_BASE_CLASS, borderClass, pressed ? 'bg-secondary' : 'bg-card')}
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

function Preview({ accessibilityLabel, source }: { accessibilityLabel: string; source: string }) {
  return (
    <Image
      accessibilityLabel={accessibilityLabel}
      className="h-44 w-full rounded-md"
      contentFit="contain"
      source={source}
    />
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
  Strip: TaskStrip,
  Pill: TaskPill,
});
