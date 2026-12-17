import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ClockIcon from '@cherrystudio/app-icons/icons/clock';
import FileTextIcon from '@cherrystudio/app-icons/icons/file-text';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import { Text, View } from 'react-native';

import { Inline } from '../../layout/content-stack';
import { cn } from '../../utils';
import { Button } from '../button';
import { Badge } from '../chip/badge';
import { ActivityDot } from '../progress/activity-dot';
import { ProgressTrack } from '../progress/progress-track';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';
import type {
  SwarmBoardPostProps,
  SwarmMemberVisualStatus,
  SwarmOverviewPanelProps,
  SwarmRosterRowProps,
} from './swarm.types';

export function SwarmOverviewPanel({
  artifacts,
  artifactsLabel,
  decisions,
  decisionsLabel,
  goal,
  goalLabel,
  progressRatio,
  stats,
  status,
  statusLabel,
  summary,
  summaryLabel,
  testID,
}: SwarmOverviewPanelProps) {
  return (
    <View className="gap-5" testID={testID}>
      <View className="gap-3 rounded-2xl border-continuous bg-card p-4">
        <Inline gap="control" justify="between">
          <Typography.Caption emphasis="medium" tone="subtle">
            {goalLabel}
          </Typography.Caption>
          <Badge
            label={statusLabel}
            tone={
              status === 'blocked' ? 'warning' : status === 'completed' ? 'positive' : 'neutral'
            }
          />
        </Inline>
        <Typography.Body selectable>{goal}</Typography.Body>
        <ProgressTrack percent={Math.round(progressRatio * 100)} variant="usage" />
        <View className="flex-row border-t border-border-subtle pt-3">
          {stats.map((stat, index) => (
            <View
              className={cn(
                'min-w-0 flex-1 gap-0.5',
                index > 0 && 'border-l border-border-subtle pl-3',
              )}
              key={stat.key}
            >
              <Text className="text-base font-semibold tabular-nums text-foreground">
                {stat.value}
              </Text>
              <Typography.Caption numberOfLines={1} tone="subtle">
                {stat.label}
              </Typography.Caption>
            </View>
          ))}
        </View>
      </View>

      {decisions && decisions.length > 0 && decisionsLabel ? (
        <View className="gap-2">
          <Typography.Caption emphasis="medium" tone="warning">
            {decisionsLabel}
          </Typography.Caption>
          <View className="overflow-hidden rounded-2xl border-continuous border border-border-strong bg-card">
            {decisions.map((item, index) => (
              <View
                className={cn(
                  'flex-row items-center justify-between gap-3 px-3.5 py-3',
                  index > 0 && 'border-t border-border-subtle',
                )}
                key={item.id}
              >
                <View className="min-w-0 flex-1 gap-0.5">
                  <Inline gap="tight">
                    <Typography.Caption emphasis="medium" format="code" tone="warning">
                      {item.memberLabel}
                    </Typography.Caption>
                    <Badge label={item.kindLabel} tone="warning" />
                  </Inline>
                  <Typography.Compact emphasis="medium" numberOfLines={2}>
                    {item.title}
                  </Typography.Compact>
                </View>
                {item.actionLabel && item.onPress ? (
                  <Button haptic="light" onPress={item.onPress} shape="pill" size="sm">
                    <Button.Label numberOfLines={1}>{item.actionLabel}</Button.Label>
                  </Button>
                ) : null}
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {summary && summaryLabel ? (
        <View className="gap-1.5 border-t border-border-subtle pt-3">
          <Typography.Caption emphasis="medium" tone="subtle">
            {summaryLabel}
          </Typography.Caption>
          <Typography.Compact selectable>{summary}</Typography.Compact>
        </View>
      ) : null}

      {artifacts && artifacts.length > 0 && artifactsLabel ? (
        <View className="gap-1 border-t border-border-subtle pt-3">
          <Typography.Caption emphasis="medium" tone="subtle">
            {artifactsLabel}
          </Typography.Caption>
          <View>
            {artifacts.map((artifact, index) => (
              <View
                className={cn(
                  'flex-row items-start gap-2.5 py-2.5',
                  index > 0 && 'border-t border-border-subtle',
                )}
                key={artifact.id}
              >
                <Glyph fixed icon={FileTextIcon} size="control" tone="muted" />
                <View className="min-w-0 flex-1 gap-0.5">
                  <Typography.Compact emphasis="medium" numberOfLines={1}>
                    {artifact.label}
                  </Typography.Compact>
                  <Typography.Caption format="code" numberOfLines={1} tone="subtle">
                    {artifact.producerLabel}
                  </Typography.Caption>
                  {artifact.summary ? (
                    <Typography.Caption numberOfLines={2} tone="subtle">
                      {artifact.summary}
                    </Typography.Caption>
                  ) : null}
                </View>
              </View>
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

function MemberStatusChip({
  status,
  statusLabel,
}: {
  readonly status: SwarmMemberVisualStatus;
  readonly statusLabel: string;
}) {
  if (status === 'working') {
    return (
      <Inline gap="tight" size="fixed">
        <ActivityDot active tone="primary" />
        <Typography.Caption emphasis="medium" numberOfLines={1}>
          {statusLabel}
        </Typography.Caption>
      </Inline>
    );
  }
  if (status === 'blocked') {
    return <Badge icon={TriangleAlertIcon} label={statusLabel} tone="warning" />;
  }
  if (status === 'done') {
    return (
      <Inline gap="tight" size="fixed">
        <Glyph fixed icon={CheckIcon} size="caption" tone="success" />
        <Typography.Caption numberOfLines={1}>{statusLabel}</Typography.Caption>
      </Inline>
    );
  }
  if (status === 'waiting') {
    return (
      <Inline gap="tight" size="fixed">
        <Glyph fixed icon={ClockIcon} size="caption" tone="subtle" />
        <Typography.Caption numberOfLines={1} tone="subtle">
          {statusLabel}
        </Typography.Caption>
      </Inline>
    );
  }
  return <Badge label={statusLabel} tone="neutral" />;
}

export function SwarmRosterRow({
  brief,
  contextLabel,
  divided = false,
  modelLabel,
  name,
  pendingLabel,
  renderAvatar,
  roleLabel,
  status,
  statusLabel,
  statusNote,
  stopAction,
  testID,
  unreadLabel,
}: SwarmRosterRowProps) {
  return (
    <View
      className={cn('gap-1.5 py-3', divided && 'border-t border-border-subtle')}
      testID={testID}
    >
      <Inline gap="control" justify="between">
        <Inline gap="compact" size="remaining">
          <View className="shrink-0 overflow-hidden rounded-full bg-secondary">
            {renderAvatar(30)}
          </View>
          <View className="min-w-0 flex-1">
            <Inline gap="tight">
              <Typography.Compact emphasis="strong" format="code" numberOfLines={1}>
                @{name}
              </Typography.Compact>
              <Typography.Caption numberOfLines={1} tone="subtle">
                {roleLabel}
              </Typography.Caption>
            </Inline>
            <Inline gap="tight">
              <Typography.Caption numberOfLines={1} tone="subtle">
                {contextLabel}
              </Typography.Caption>
              {modelLabel ? (
                <Typography.Caption format="code" numberOfLines={1} tone="subtle">
                  {modelLabel}
                </Typography.Caption>
              ) : null}
            </Inline>
          </View>
        </Inline>
        <MemberStatusChip status={status} statusLabel={statusLabel} />
      </Inline>

      <Typography.Caption numberOfLines={2} tone="subtle">
        {brief}
      </Typography.Caption>

      {statusNote ? (
        <Typography.Caption numberOfLines={2} tone={status === 'blocked' ? 'warning' : 'subtle'}>
          {statusNote}
        </Typography.Caption>
      ) : null}

      {unreadLabel || pendingLabel || stopAction ? (
        <View className="flex-row items-center justify-between gap-2 pt-1">
          <Inline gap="tight" size="remaining">
            {pendingLabel ? <Badge label={pendingLabel} tone="warning" /> : null}
            {unreadLabel ? <Badge label={unreadLabel} tone="neutral" /> : null}
          </Inline>
          {stopAction ? (
            <Button
              disabled={stopAction.disabled}
              haptic="light"
              loading={stopAction.loading}
              onPress={stopAction.onPress}
              shape="pill"
              size="sm"
              testID={stopAction.testID}
              variant="destructive"
            >
              <Button.Label numberOfLines={1}>{stopAction.label}</Button.Label>
            </Button>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export function SwarmBoardPost({
  artifacts,
  authorLabel,
  divided = false,
  markers,
  renderAvatar,
  segments,
  seqLabel,
  testID,
  timestampLabel,
}: SwarmBoardPostProps) {
  return (
    <View
      className={cn('gap-1.5 py-3', divided && 'border-t border-border-subtle')}
      testID={testID}
    >
      <Inline gap="control" justify="between">
        <Inline gap="compact" size="remaining">
          <View className="shrink-0 overflow-hidden rounded-full bg-secondary">
            {renderAvatar(22)}
          </View>
          <Typography.Compact emphasis="strong" format="code" numberOfLines={1}>
            {authorLabel}
          </Typography.Compact>
          <Typography.Caption format="code" numberOfLines={1} tone="subtle">
            {seqLabel}
          </Typography.Caption>
        </Inline>
        <Inline gap="tight" size="fixed">
          {markers.map((marker) => (
            <Badge key={marker.key} label={marker.label} tone={marker.tone} />
          ))}
          <Typography.Caption format="code" numberOfLines={1} tone="subtle">
            {timestampLabel}
          </Typography.Caption>
        </Inline>
      </Inline>

      <Text className="text-sm leading-5 text-foreground" selectable>
        {segments.map((segment) => (
          <Text
            className={
              segment.kind === 'mention' ? 'font-medium text-link' : 'font-normal text-foreground'
            }
            key={`${segment.kind}:${segment.offset}`}
          >
            {segment.text}
          </Text>
        ))}
      </Text>

      {artifacts && artifacts.length > 0 ? (
        <View className="flex-row flex-wrap gap-1.5 pt-0.5">
          {artifacts.map((artifact) => (
            <Badge key={artifact.id} label={artifact.label} tone="neutral" truncate />
          ))}
        </View>
      ) : null}
    </View>
  );
}
