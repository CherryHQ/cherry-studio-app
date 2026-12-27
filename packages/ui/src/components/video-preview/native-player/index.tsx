import { useEvent, useEventListener } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useImperativeHandle, useRef } from 'react';
import { StyleSheet } from 'react-native';

import type { VideoPreviewProps } from '../types';

export function NativePlayer({
  accessibilityLabel,
  ref,
  suspended,
  layout,
  fallback,
  onPosition,
  segment,
  uri,
}: VideoPreviewProps & { uri: string }) {
  const player = useVideoPlayer(uri, (instance) => {
    instance.muted = segment?.muted ?? false;
    instance.timeUpdateEventInterval = segment ? 0.05 : onPosition ? 0.25 : 0;
  });
  const { status } = useEvent(player, 'statusChange', { status: player.status });
  const started = useRef(false);
  const ended = useRef(false);
  useImperativeHandle(
    ref,
    () => ({
      freeze() {
        if (player.status !== 'readyToPlay' || !player.duration) return;
        player.pause();
        const position = Math.round(player.currentTime * 1000);
        return Math.max(0, Math.min(position, Math.floor(player.duration * 1000) - 1));
      },
    }),
    [player],
  );
  const inMs = segment?.inMs;
  const paused = suspended || segment?.paused;
  useEffect(() => {
    if (status !== 'readyToPlay' || ended.current) return;
    if (paused) {
      player.pause();
      return;
    }
    if (inMs === undefined) return;
    if (!started.current) {
      started.current = true;
      player.currentTime = inMs / 1000;
    }
    player.play();
  }, [inMs, paused, player, status]);

  function finish() {
    if (!segment || ended.current) return;
    ended.current = true;
    player.pause();
    segment.onEnd();
  }
  useEventListener(player, 'playToEnd', finish);
  useEventListener(player, 'timeUpdate', ({ currentTime }) => {
    const position = Math.round(currentTime * 1000);
    if (segment && (!started.current || ended.current || position < segment.inMs)) return;
    if (segment && position >= segment.outMs) finish();
    else onPosition?.(position);
  });

  if (status === 'error') return fallback;
  return (
    <VideoView
      accessibilityLabel={accessibilityLabel}
      contentFit={layout?.fit ?? 'contain'}
      nativeControls={!segment}
      player={player}
      style={StyleSheet.absoluteFill}
      surfaceType="textureView"
    />
  );
}
