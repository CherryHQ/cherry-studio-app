import { useEvent, useEventListener } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useRef } from 'react';
import { StyleSheet } from 'react-native';

import type { VideoPreviewProps } from '../types';

export function NativePlayer({
  accessibilityLabel,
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
  const inMs = segment?.inMs;
  useEffect(() => {
    if (status !== 'readyToPlay' || inMs === undefined || started.current) return;
    started.current = true;
    player.currentTime = inMs / 1000;
    player.play();
  }, [inMs, player, status]);

  function finish() {
    if (!segment || ended.current) return;
    ended.current = true;
    player.pause();
    segment.onEnd();
  }
  useEventListener(player, 'playToEnd', finish);
  useEventListener(player, 'timeUpdate', ({ currentTime }) => {
    const position = Math.round(currentTime * 1000);
    if (segment && position >= segment.outMs) finish();
    else onPosition?.(position);
  });

  if (status === 'error') return fallback;
  return (
    <VideoView
      accessibilityLabel={accessibilityLabel}
      contentFit="contain"
      nativeControls={!segment}
      player={player}
      style={StyleSheet.absoluteFill}
      surfaceType="textureView"
    />
  );
}
