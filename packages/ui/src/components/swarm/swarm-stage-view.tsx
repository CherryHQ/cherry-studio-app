import PauseIcon from '@cherrystudio/app-icons/icons/pause';
import PlayIcon from '@cherrystudio/app-icons/icons/play';
import { useState } from 'react';
import { type GestureResponderEvent, Pressable, Text, View } from 'react-native';

import { haptics } from '../../haptics';
import { Inline } from '../../layout/content-stack';
import { cn } from '../../utils';
import { Button } from '../button';
import { Badge } from '../chip/badge';
import { ActivityDot } from '../progress/activity-dot';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';
import { SwarmMemberStatusCue } from './swarm-member-status-cue';
import type {
  SwarmStagePlaybackProps,
  SwarmStageViewLabels,
  SwarmStageViewProps,
} from './swarm.types';

function ReplayScrubberBar({
  labels,
  playback,
}: {
  readonly labels: SwarmStageViewLabels;
  readonly playback: SwarmStagePlaybackProps;
}) {
  const [trackWidth, setTrackWidth] = useState(0);
  const ratio =
    playback.maxSeq > 0 ? Math.max(0, Math.min(1, playback.atSeq / playback.maxSeq)) : 1;
  const barCount = Math.max(1, playback.densityBuckets.length);
  const activeBarIndex =
    playback.maxSeq === 0
      ? -1
      : Math.min(barCount - 1, Math.floor(ratio * (barCount - 1) + 0.0001));

  const bars = playback.densityBuckets.map((weight, position) => ({
    key: `slot-${position}`,
    height: Math.max(4, Math.round(4 + weight * 18)),
    filled: position <= activeBarIndex,
    isHead: position === activeBarIndex,
  }));

  const handleScrub = (event: GestureResponderEvent) => {
    if (trackWidth <= 0 || playback.maxSeq <= 0) return;
    const nextRatio = Math.max(0, Math.min(1, event.nativeEvent.locationX / trackWidth));
    playback.onSeekRatio(nextRatio);
  };

  return (
    <View
      className="gap-2.5 rounded-2xl border-continuous bg-card p-3.5"
      testID="swarm-replay-timeline"
    >
      <Inline gap="control" justify="between">
        <Inline gap="tight" size="remaining">
          <ActivityDot active={playback.mode === 'live'} tone="primary" />
          <Typography.Caption emphasis="medium" numberOfLines={1}>
            {playback.mode === 'live' ? labels.live : labels.replay}
          </Typography.Caption>
          {playback.milestoneLabel ? (
            <Typography.Caption fit="remaining" numberOfLines={1} tone="subtle">
              {playback.milestoneLabel}
            </Typography.Caption>
          ) : null}
        </Inline>
        <Text className="font-mono text-xs tabular-nums text-muted-foreground" numberOfLines={1}>
          #{playback.atSeq}/{playback.maxSeq}
        </Text>
      </Inline>

      <View
        accessible
        accessibilityLabel={labels.scrubberLabel}
        accessibilityRole="adjustable"
        className="min-h-11 flex-row items-end gap-0.5 py-2"
        onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
        onMoveShouldSetResponder={() => playback.maxSeq > 0}
        onResponderGrant={handleScrub}
        onResponderMove={handleScrub}
        onStartShouldSetResponder={() => playback.maxSeq > 0}
        pointerEvents="box-only"
        testID="swarm-replay-scrubber"
      >
        {bars.map((bar) => (
          <View
            className={cn(
              'flex-1 rounded-full',
              bar.isHead ? 'bg-foreground' : bar.filled ? 'bg-muted-foreground' : 'bg-secondary',
            )}
            key={bar.key}
            pointerEvents="none"
            style={{ height: bar.height }}
          />
        ))}
      </View>

      <Inline gap="compact" justify="between">
        <Inline gap="compact">
          <Button
            accessibilityLabel={playback.isPlaying ? labels.pause : labels.play}
            disabled={playback.maxSeq === 0}
            haptic="selection"
            icon={<Glyph icon={playback.isPlaying ? PauseIcon : PlayIcon} size="inherit" />}
            onPress={playback.onTogglePlay}
            shape="pill"
            size="sm"
            testID="swarm-replay-toggle-play"
            variant="secondary"
          />
          <Button
            disabled={playback.maxSeq === 0}
            haptic="selection"
            onPress={playback.onCycleRate}
            shape="pill"
            size="sm"
            testID="swarm-replay-rate"
            variant="secondary"
          >
            <Button.Label>{`${playback.playbackRate}x`}</Button.Label>
          </Button>
        </Inline>

        <Button
          disabled={playback.mode === 'live'}
          haptic="selection"
          onPress={playback.onJumpToLive}
          shape="pill"
          size="sm"
          testID="swarm-replay-live"
          variant={playback.mode === 'replay' ? 'default' : 'ghost'}
        >
          <Button.Label>{labels.jumpToLive}</Button.Label>
        </Button>
      </Inline>
    </View>
  );
}

/**
 * Swappable presentational Stage & Replay surface.
 * Owns zero store logic; receives deterministic snapshot, timeline, and hybrid avatar renderer.
 */
export function SwarmStageView({
  delivery,
  labels,
  members,
  onSelectMember,
  pendingDecisions,
  playback,
  renderAvatar,
  selectedMemberName,
  testID,
}: SwarmStageViewProps) {
  const memberItems = members.map((member, pos) => ({ member, divided: pos > 0 }));
  const decisionItems = pendingDecisions.map((item, pos) => ({ item, divided: pos > 0 }));

  return (
    <View className="gap-4" testID={testID}>
      <View
        className="gap-1 rounded-2xl border-continuous bg-card px-3.5 py-3"
        testID="swarm-stage-delivery"
      >
        {delivery ? (
          <>
            <Inline gap="control" justify="between">
              <Inline gap="tight" size="remaining">
                <Typography.Caption emphasis="strong" format="code" numberOfLines={1}>
                  {delivery.fromLabel}
                </Typography.Caption>
                <Typography.Caption tone="subtle">→</Typography.Caption>
                <Typography.Caption
                  emphasis="medium"
                  fit="remaining"
                  format="code"
                  numberOfLines={1}
                  tone="subtle"
                >
                  {delivery.toLabel}
                </Typography.Caption>
              </Inline>
              <Typography.Caption format="code" tone="subtle">
                {delivery.seqLabel}
              </Typography.Caption>
            </Inline>
            <Typography.Compact numberOfLines={2}>{delivery.summary}</Typography.Compact>
          </>
        ) : (
          <Typography.Caption tone="subtle">{labels.deliveryEmpty}</Typography.Caption>
        )}
      </View>

      {decisionItems.length > 0 ? (
        <View className="gap-2">
          <Typography.Caption emphasis="medium" tone="warning">
            {labels.waitingForYou}
          </Typography.Caption>
          <View className="overflow-hidden rounded-2xl border-continuous border border-border-strong bg-card">
            {decisionItems.map(({ divided, item }) => (
              <View
                className={cn(
                  'flex-row items-center justify-between gap-3 px-3.5 py-3',
                  divided && 'border-t border-border-subtle',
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

      <View testID="swarm-stage-members">
        {memberItems.map(({ divided, member }) => {
          const isSelected = selectedMemberName === member.name;
          const isDeliveryPeer = member.isSender || member.isRecipient;
          const isElevated = member.isSpotlight || isSelected || isDeliveryPeer;
          const percent = Math.max(0, Math.min(100, Math.round(member.progressRatio * 100)));
          const showHairline =
            (member.status === 'working' || member.status === 'blocked') && percent > 0;
          return (
            <Pressable
              accessibilityRole="button"
              className={cn(
                'relative overflow-hidden py-3',
                divided && !isElevated && 'border-t border-border-subtle',
                isElevated && 'my-0.5 rounded-2xl bg-card px-3',
                isDeliveryPeer && !member.isSpotlight && 'border border-border-subtle',
                member.isSpotlight && 'border border-border-strong',
              )}
              key={member.name}
              onPress={() => {
                haptics.selection();
                onSelectMember(member.name);
              }}
              testID={`swarm-stage-member-${member.name}`}
            >
              <View className="gap-1.5">
                <Inline gap="control" justify="between">
                  <Inline gap="compact" size="remaining">
                    <View className="shrink-0 overflow-hidden rounded-full bg-secondary">
                      {renderAvatar(member.name, { isSpotlight: member.isSpotlight, size: 32 })}
                    </View>
                    <View className="min-w-0 flex-1">
                      <Inline gap="tight">
                        <Typography.Compact emphasis="strong" format="code" numberOfLines={1}>
                          @{member.name}
                        </Typography.Compact>
                        <Typography.Caption numberOfLines={1} tone="subtle">
                          {member.roleLabel}
                        </Typography.Caption>
                      </Inline>
                      <Inline gap="tight">
                        <Typography.Caption numberOfLines={1} tone="subtle">
                          {member.contextLabel}
                        </Typography.Caption>
                        {member.modelLabel ? (
                          <Typography.Caption format="code" numberOfLines={1} tone="subtle">
                            {member.modelLabel}
                          </Typography.Caption>
                        ) : null}
                      </Inline>
                    </View>
                  </Inline>
                  <SwarmMemberStatusCue status={member.status} statusLabel={member.statusLabel} />
                </Inline>

                {member.latestText ? (
                  <Typography.Caption numberOfLines={isSelected ? 4 : 2} tone="subtle">
                    {member.latestText}
                  </Typography.Caption>
                ) : null}

                {member.pendingLabel || member.stopAction ? (
                  <View className="flex-row items-center justify-between gap-2 pt-0.5">
                    <Inline gap="tight" size="remaining">
                      {member.pendingLabel ? (
                        <Badge label={member.pendingLabel} tone="warning" />
                      ) : null}
                    </Inline>
                    {member.stopAction ? (
                      <Button
                        disabled={member.stopAction.disabled}
                        haptic="light"
                        loading={member.stopAction.loading}
                        onPress={member.stopAction.onPress}
                        shape="pill"
                        size="sm"
                        testID={member.stopAction.testID}
                        variant="destructive"
                      >
                        <Button.Label numberOfLines={1}>{member.stopAction.label}</Button.Label>
                      </Button>
                    ) : null}
                  </View>
                ) : null}
              </View>

              {showHairline ? (
                <View
                  className="absolute right-0 bottom-0 left-0 h-0.5 bg-secondary"
                  pointerEvents="none"
                >
                  <View
                    className={
                      member.status === 'blocked' ? 'h-full bg-warning' : 'h-full bg-foreground'
                    }
                    style={{ width: `${percent}%` }}
                  />
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>

      <ReplayScrubberBar labels={labels} playback={playback} />
    </View>
  );
}
