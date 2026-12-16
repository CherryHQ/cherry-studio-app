import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import PauseIcon from '@cherrystudio/app-icons/icons/pause';
import PlayIcon from '@cherrystudio/app-icons/icons/play';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { Pressable, View } from 'react-native';

import { Inline } from '../../layout/content-stack';
import { useThemeColor } from '../../utils/use-theme-color';
import { Button } from '../button';
import { Spinner } from '../loading/spinner';
import { ActionMenu, type MenuItem } from '../menu';
import { PlaybackWaveform } from '../progress/playback-waveform';
import { ProgressTrack } from '../progress/progress-track';
import { Surface } from '../surface';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';
import { PlaybackOverlay } from './overlay';

type PlaybackBarProps = {
  title: string;
  statusLine: string;
  phase: 'preparing' | 'playing' | 'paused';
  progressPercent?: number;
  returnToSource?: { label: string; onPress?: () => void };
  rate: { label: string; value: string; items: readonly MenuItem[] };
  toggle: { label: string; onPress: () => void };
  stop: { label: string; onPress: () => void };
  testIDs?: {
    bar?: string;
    progress?: string;
    spinner?: string;
    waveform?: string;
    return?: string;
    toggle?: string;
    rate?: string;
    stop?: string;
  };
};

/** The title can shrink. The playback controls keep their hit targets and source order. */
function Bar({
  title,
  statusLine,
  phase,
  progressPercent,
  returnToSource,
  rate,
  toggle,
  stop,
  testIDs,
}: PlaybackBarProps) {
  const primaryColor = useThemeColor('primary');
  const isPreparing = phase === 'preparing';
  const isPaused = phase === 'paused';
  const infoContent = (
    <>
      <Inline gap="tight">
        <Typography.Compact emphasis="medium" fit="compress" numberOfLines={1}>
          {title}
        </Typography.Compact>
        {returnToSource ? (
          <Glyph icon={ChevronRightIcon} size="caption" tone="muted" fixed />
        ) : null}
      </Inline>
      <Typography.Caption numberOfLines={1}>{statusLine}</Typography.Caption>
      {progressPercent !== undefined ? (
        <ProgressTrack percent={progressPercent} trackTestID={testIDs?.progress} />
      ) : null}
    </>
  );

  return (
    <View className="w-full max-w-120 self-center rounded-full shadow-sm" testID={testIDs?.bar}>
      <Surface interactive shape="pill">
        <View className="flex-row items-center gap-2.5 rounded-full border border-border pr-2 pl-2.5">
          <View
            className={`size-8 shrink-0 items-center justify-center rounded-full ${
              isPaused ? 'bg-secondary' : 'bg-primary/10'
            }`}
          >
            {isPreparing ? (
              <Spinner color={primaryColor} size="sm" testID={testIDs?.spinner} />
            ) : (
              <PlaybackWaveform playing={phase === 'playing'} testID={testIDs?.waveform} />
            )}
          </View>

          {returnToSource?.onPress ? (
            <Pressable
              accessibilityHint={title}
              accessibilityLabel={returnToSource.label}
              accessibilityRole="button"
              className="min-w-0 flex-1 py-2 active:opacity-75"
              onPress={returnToSource.onPress}
              testID={testIDs?.return}
            >
              {infoContent}
            </Pressable>
          ) : (
            <View className="min-w-0 flex-1 py-2">{infoContent}</View>
          )}

          <Inline gap="snug" size="fixed">
            <Button
              accessibilityLabel={toggle.label}
              disabled={isPreparing}
              haptic="light"
              icon={
                isPaused ? (
                  <PlayIcon className="text-foreground" size={14} />
                ) : (
                  <PauseIcon className="text-foreground" size={14} />
                )
              }
              onPress={toggle.onPress}
              shape="pill"
              size="xs"
              testID={testIDs?.toggle}
              variant="secondary"
            />
            <ActionMenu actionTiming="onSelect" items={rate.items}>
              <View
                accessibilityLabel={rate.label}
                className="min-h-12 min-w-12 items-center justify-center"
              >
                <Button
                  accessibilityLabel={rate.label}
                  hitSlop={8}
                  shape="pill"
                  size="xs"
                  testID={testIDs?.rate}
                  variant="ghost"
                >
                  <Typography.Compact emphasis="medium" format="numeric">
                    {rate.value}
                  </Typography.Compact>
                </Button>
              </View>
            </ActionMenu>
            <Button
              accessibilityLabel={stop.label}
              haptic="light"
              icon={<Glyph icon={XIcon} size="message" tone="muted" />}
              onPress={stop.onPress}
              shape="pill"
              size="xs"
              testID={testIDs?.stop}
              variant="ghost"
            />
          </Inline>
        </View>
      </Surface>
    </View>
  );
}

export const PlaybackBar = Object.assign(Bar, { Overlay: PlaybackOverlay });
