import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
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
import { SwarmHoneycombCanvas } from './swarm-honeycomb-canvas';
import { SwarmMemberStatusCue } from './swarm-member-status-cue';
import { SwarmSegmentedBar } from './swarm-segmented-bar';
import type {
  SwarmStagePlaybackProps,
  SwarmStageViewLabels,
  SwarmStageViewProps,
} from './swarm.types';

function ReplayScrubberBar({
  active,
  labels,
  playback,
}: {
  readonly active: boolean;
  readonly labels: SwarmStageViewLabels;
  readonly playback: SwarmStagePlaybackProps;
}) {
  const [trackWidth, setTrackWidth] = useState(0);
  const minSeq = playback.minSeq ?? 0;
  const span = playback.maxSeq - minSeq;
  const ratio = span > 0 ? Math.max(0, Math.min(1, (playback.atSeq - minSeq) / span)) : 1;
  const barCount = Math.max(1, playback.densityBuckets.length);
  const activeBarIndex =
    playback.maxSeq === 0
      ? -1
      : Math.min(barCount - 1, Math.floor(ratio * (barCount - 1) + 0.0001));

  const bars = playback.densityBuckets.map((weight, position) => {
    const hasActivity = weight > 0;
    return {
      key: `slot-${position}`,
      hasActivity,
      height: hasActivity ? Math.max(6, Math.round(6 + weight * 18)) : 3,
      filled: position <= activeBarIndex,
      isHead: position === activeBarIndex,
    };
  });

  const handleScrub = (event: GestureResponderEvent) => {
    if (trackWidth <= 0 || playback.maxSeq <= 0) return;
    const nextRatio = Math.max(0, Math.min(1, event.nativeEvent.locationX / trackWidth));
    playback.onSeekRatio(nextRatio);
  };

  return (
    <View
      className="gap-2 rounded-2xl border-continuous bg-card p-3.5"
      testID="swarm-replay-timeline"
    >
      <Inline gap="control" justify="between">
        <Inline gap="tight" size="remaining">
          <ActivityDot active={active} tone="primary" />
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
              bar.isHead
                ? 'bg-foreground'
                : bar.hasActivity
                  ? bar.filled
                    ? 'bg-muted-foreground'
                    : 'bg-border-strong'
                  : bar.filled
                    ? 'bg-border'
                    : 'bg-secondary',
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
 * Swappable presentational Honeycomb Stage & Replay view.
 * Owns zero store logic; receives deterministic snapshot, timeline, and hybrid avatar renderer.
 */
export function SwarmStageView({
  animate = true,
  blockedWorkers = 0,
  clusterLabel,
  delivery,
  doneWorkers,
  labels,
  members,
  onSelectMember,
  pendingDecisions,
  playback,
  recentHandoffs,
  renderAvatar,
  selectedMemberName,
  testID,
  totalWorkers,
}: SwarmStageViewProps) {
  const [pulseNonce, setPulseNonce] = useState(0);
  const isLive = playback.mode === 'live';
  const hasActiveMember = members.some(
    (member) => member.status === 'working' || member.status === 'blocked',
  );
  const active = animate && (playback.isPlaying || (isLive && hasActiveMember));
  const memberItems = members.map((member, pos) => ({ member, divided: pos > 0 }));
  const decisionItems = pendingDecisions.map((item, pos) => ({ item, divided: pos > 0 }));
  const handoffItems = recentHandoffs.map((handoff, pos) => ({ handoff, divided: pos > 0 }));

  return (
    <View className="gap-4" testID={testID}>
      <SwarmHoneycombCanvas
        animate={animate}
        clusterLabel={clusterLabel}
        delivery={delivery}
        deliveryEmptyLabel={labels.deliveryEmpty}
        isLive={isLive}
        isPlaying={playback.isPlaying}
        members={members}
        onSelectMember={onSelectMember}
        playbackRate={playback.playbackRate}
        pulseNonce={pulseNonce}
        renderAvatar={renderAvatar}
        selectedMemberName={selectedMemberName}
      />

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

      <ReplayScrubberBar active={active} labels={labels} playback={playback} />

      <View
        className="gap-3 rounded-2xl border-continuous bg-card p-3.5"
        testID="swarm-stage-progress"
      >
        <Inline gap="control" justify="between">
          <Typography.Caption emphasis="medium" tone="subtle">
            {labels.progress}
          </Typography.Caption>
          {totalWorkers > 0 ? (
            <Text
              className="font-mono text-xs tabular-nums text-muted-foreground"
              numberOfLines={1}
            >
              {doneWorkers}/{totalWorkers}
            </Text>
          ) : null}
        </Inline>

        <SwarmSegmentedBar blocked={blockedWorkers} done={doneWorkers} total={totalWorkers} />

        <View testID="swarm-stage-members">
          {memberItems.map(({ divided, member }) => {
            const isSelected = selectedMemberName === member.name;
            return (
              <Pressable
                accessibilityRole="button"
                className={cn(
                  'min-h-10 flex-row items-center justify-between gap-3 py-2',
                  divided && 'border-t border-border-subtle',
                  isSelected && '-mx-2 rounded-xl bg-secondary px-2',
                )}
                key={member.name}
                onPress={() => {
                  haptics.selection();
                  onSelectMember(member.name);
                }}
                testID={`swarm-stage-row-${member.name}`}
              >
                <Inline gap="compact" size="remaining">
                  <View className="shrink-0 overflow-hidden rounded-full bg-secondary">
                    {renderAvatar(member.name, { isSpotlight: false, size: 20 })}
                  </View>
                  <Typography.Compact emphasis="medium" format="code" numberOfLines={1}>
                    @{member.name}
                  </Typography.Compact>
                  <Typography.Caption fit="remaining" numberOfLines={1} tone="subtle">
                    {member.roleLabel}
                  </Typography.Caption>
                </Inline>
                <SwarmMemberStatusCue status={member.status} statusLabel={member.statusLabel} />
              </Pressable>
            );
          })}
        </View>
      </View>

      {handoffItems.length > 0 ? (
        <View className="gap-2" testID="swarm-stage-handoffs">
          <Typography.Caption emphasis="medium" tone="subtle">
            {labels.handoffs}
          </Typography.Caption>
          <View className="overflow-hidden rounded-2xl border-continuous bg-card px-3.5">
            {handoffItems.map(({ divided, handoff }) => {
              const isCurrentHead = playback.mode === 'replay' && playback.atSeq === handoff.seq;
              return (
                <Pressable
                  accessibilityRole="button"
                  className={cn(
                    'min-h-11 flex-row items-center gap-2.5 py-2.5',
                    divided && 'border-t border-border-subtle',
                    isCurrentHead && '-mx-3.5 bg-secondary px-3.5',
                  )}
                  key={handoff.key}
                  onPress={() => {
                    haptics.selection();
                    setPulseNonce((count) => count + 1);
                    playback.onSeekSeq(handoff.seq);
                  }}
                  testID={`swarm-stage-handoff-${handoff.seq}`}
                >
                  <Inline gap="tight" size="fixed">
                    <View className="shrink-0 overflow-hidden rounded-full bg-secondary">
                      {renderAvatar(handoff.fromMember, { isSpotlight: false, size: 18 })}
                    </View>
                    {handoff.toMember ? (
                      <>
                        <Glyph fixed icon={ChevronRightIcon} size="indicator" tone="subtle" />
                        <View className="shrink-0 overflow-hidden rounded-full bg-secondary">
                          {renderAvatar(handoff.toMember, { isSpotlight: false, size: 18 })}
                        </View>
                      </>
                    ) : null}
                  </Inline>
                  <Typography.Compact fit="remaining" numberOfLines={1}>
                    {handoff.summary}
                  </Typography.Compact>
                  <Text
                    className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground"
                    numberOfLines={1}
                  >
                    {handoff.seqLabel} · {handoff.timestampLabel}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}
    </View>
  );
}
