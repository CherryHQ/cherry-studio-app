import { type PropsWithChildren, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { fadeExit } from '../../motion/presets';
import { useThemeColor } from '../../utils/use-theme-color';
import { Spinner } from '../loading/spinner';
import { SourceDivider, SourceTitle } from './source-divider';

type TranscriptProps = PropsWithChildren<{
  surface?: 'default' | 'sheet';
  contentTopInset: number;
  isLoadingMore?: boolean;
  isCoverVisible?: boolean;
  loadingLabel: string;
  error?: ReactNode;
}>;

function TranscriptView({
  children,
  surface,
  contentTopInset,
  isLoadingMore,
  isCoverVisible,
  loadingLabel,
  error,
}: TranscriptProps) {
  return (
    <View
      className={
        surface === 'sheet' ? 'min-h-0 flex-1 bg-transparent' : 'min-h-0 flex-1 bg-chat-background'
      }
    >
      {isLoadingMore ? (
        <View
          className="absolute right-0 left-0 z-10"
          pointerEvents="none"
          style={{ top: contentTopInset }}
        >
          <View className="flex-row items-center justify-center gap-2 border-b border-border bg-secondary px-3 py-1.5">
            <Spinner accessibilityLabel={loadingLabel} accessibilityRole="progressbar" size="sm" />
          </View>
        </View>
      ) : null}
      {error && !isLoadingMore ? (
        <View
          className="absolute right-0 left-0 z-10 px-4 py-1.5"
          pointerEvents="box-none"
          style={{ top: contentTopInset }}
        >
          {error}
        </View>
      ) : null}

      {children}
      {isCoverVisible ? <InitialCover label={loadingLabel} /> : null}
    </View>
  );
}

function InitialCover({ label }: { label: string }) {
  const indicatorColor = useThemeColor('muted-foreground');
  // Hide list layout shifts without covering the floating input or blocking gestures.
  return (
    <Animated.View
      className="absolute inset-0 z-5 items-center justify-center bg-chat-background"
      exiting={fadeExit}
      pointerEvents="none"
    >
      <Spinner
        accessibilityLabel={label}
        accessibilityRole="progressbar"
        color={indicatorColor}
        size="sm"
      />
    </Animated.View>
  );
}

export const Transcript = Object.assign(TranscriptView, { SourceDivider, SourceTitle });
