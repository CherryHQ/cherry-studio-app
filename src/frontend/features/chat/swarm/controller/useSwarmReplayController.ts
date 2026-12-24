import { useCallback, useMemo, useState } from 'react';

import { useSwarmPlaybackTimer } from '@/frontend/hooks/swarm';
import {
  buildSwarmReplayTimeline,
  reconstructSwarmSnapshotAt,
  type SwarmReplaySnapshot,
  type SwarmReplayTimeline,
  type SwarmRun,
} from '@/shared/swarm';

export type SwarmPlaybackRate = 1 | 2;

const BASE_PLAYBACK_INTERVAL_MS = 900;

export type SwarmReplayControllerOptions = {
  /** Pauses replay playback and stops the background interval when the Stage surface is hidden. */
  readonly active?: boolean;
};

export type SwarmReplayController = {
  readonly timeline: SwarmReplayTimeline;
  readonly snapshot: SwarmReplaySnapshot;
  readonly isPlaying: boolean;
  readonly playbackRate: SwarmPlaybackRate;
  readonly selectedMemberName?: string;
  readonly seek: (seq: number) => void;
  readonly seekRatio: (ratio: number) => void;
  readonly play: () => void;
  readonly pause: () => void;
  readonly togglePlay: () => void;
  readonly cyclePlaybackRate: () => void;
  readonly jumpToLive: () => void;
  readonly selectMember: (name?: string) => void;
};

/**
 * Pure headless React controller for Swarm Stage replay scrubbing and playback.
 * Zero JSX, zero layout styling, zero direct `useEffect` / raw timer usage.
 */
export function useSwarmReplayController(
  run: SwarmRun,
  options?: SwarmReplayControllerOptions,
): SwarmReplayController {
  const active = options?.active ?? true;
  const [trackedSwarmId, setTrackedSwarmId] = useState(run.id);
  const [playheadSeq, setPlayheadSeq] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<SwarmPlaybackRate>(1);
  const [selectedMemberName, setSelectedMemberName] = useState<string>();

  if (run.id !== trackedSwarmId) {
    setTrackedSwarmId(run.id);
    setPlayheadSeq(null);
    setIsPlaying(false);
    setSelectedMemberName(undefined);
  }

  const timeline = useMemo(() => buildSwarmReplayTimeline(run), [run]);
  const snapshot = useMemo(
    () => reconstructSwarmSnapshotAt(run, playheadSeq, timeline),
    [playheadSeq, run, timeline],
  );

  // Auto-pause if the Stage is hidden or the timeline becomes empty while playing.
  if (isPlaying && (!active || timeline.totalSeq === 0)) {
    setIsPlaying(false);
  }

  const advanceTick = () => {
    if (!active) {
      setIsPlaying(false);
      return;
    }
    if (timeline.totalSeq === 0) {
      setIsPlaying(false);
      setPlayheadSeq(null);
      return;
    }
    const next = snapshot.atSeq + 1;
    if (next >= timeline.totalSeq) {
      setIsPlaying(false);
      setPlayheadSeq(null);
      return;
    }
    setPlayheadSeq(next);
  };

  useSwarmPlaybackTimer(
    isPlaying && active,
    playbackRate === 2 ? Math.round(BASE_PLAYBACK_INTERVAL_MS / 2) : BASE_PLAYBACK_INTERVAL_MS,
    advanceTick,
  );

  const seek = useCallback(
    (seq: number) => {
      setIsPlaying(false);
      if (timeline.totalSeq === 0) {
        setPlayheadSeq(null);
        return;
      }
      const clamped = Math.max(timeline.minSeq, Math.min(timeline.totalSeq, Math.round(seq)));
      setPlayheadSeq(clamped >= timeline.totalSeq ? null : clamped);
    },
    [timeline.minSeq, timeline.totalSeq],
  );

  const seekRatio = useCallback(
    (ratio: number) => {
      const clampedRatio = Math.max(0, Math.min(1, ratio));
      seek(timeline.minSeq + clampedRatio * (timeline.totalSeq - timeline.minSeq));
    },
    [seek, timeline.minSeq, timeline.totalSeq],
  );

  const play = useCallback(() => {
    if (!active || timeline.totalSeq === 0) return;
    const startSeq = timeline.minSeq;
    setPlayheadSeq((current) =>
      current === null || current >= timeline.totalSeq ? startSeq : current,
    );
    setIsPlaying(true);
  }, [active, timeline.minSeq, timeline.totalSeq]);

  const pause = useCallback(() => {
    setIsPlaying(false);
  }, []);

  const togglePlay = useCallback(() => {
    if (isPlaying) pause();
    else play();
  }, [isPlaying, pause, play]);

  const cyclePlaybackRate = useCallback(() => {
    setPlaybackRate((current) => (current === 1 ? 2 : 1));
  }, []);

  const jumpToLive = useCallback(() => {
    setIsPlaying(false);
    setPlayheadSeq(null);
  }, []);

  const selectMember = useCallback((name?: string) => {
    setSelectedMemberName((current) => (name && current === name ? undefined : name));
  }, []);

  return {
    timeline,
    snapshot,
    isPlaying,
    playbackRate,
    selectedMemberName,
    seek,
    seekRatio,
    play,
    pause,
    togglePlay,
    cyclePlaybackRate,
    jumpToLive,
    selectMember,
  };
}
