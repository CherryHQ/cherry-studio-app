import MaximizeIcon from '@cherrystudio/app-icons/icons/maximize';
import type { ReactNode } from 'react';
import { Keyboard, View } from 'react-native';

import { BackgroundPressExclusion } from '../background-press';
import { TactilePressable } from '../tactile-pressable';

export type FullscreenContentTriggerProps = {
  accessibilityLabel: string;
  onPress: () => void;
  /**
   * `floating` (default) adds subtle translucent monochrome chrome for corner overlays over tables
   * and HTML surfaces. `inline` stays borderless when aligned beside an existing title row.
   */
  surface?: 'floating' | 'inline';
  testID?: string;
};

export type FullscreenContentFrameProps = {
  children: ReactNode;
  /** Stretch to fill a flex parent (used by full-height HTML file previews). */
  fill?: boolean;
  /** Corner inset distance from the top-right edge. */
  inset?: 'default' | 'tight';
  trigger: ReactNode;
};

/**
 * The four-corner trigger owns keyboard dismissal so background taps and card submission
 * stay independent of opening a viewer.
 */
export function FullscreenContentTrigger({
  accessibilityLabel,
  onPress,
  surface = 'floating',
  testID,
}: FullscreenContentTriggerProps) {
  return (
    <BackgroundPressExclusion>
      <TactilePressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        className={
          surface === 'inline'
            ? 'size-7 items-center justify-center rounded-lg active:bg-secondary'
            : 'size-7 items-center justify-center rounded-lg border border-border-subtle bg-background/85 active:bg-secondary'
        }
        hitSlop={8}
        onPress={() => {
          Keyboard.dismiss();
          onPress();
        }}
        testID={testID}
      >
        <MaximizeIcon className="size-3.5 text-muted-foreground" />
      </TactilePressable>
    </BackgroundPressExclusion>
  );
}

/**
 * Corner-overlay frame that floats a single four-corner fullscreen trigger in the top-right corner
 * of a table or HTML file preview without adding an extra header bar above it.
 */
export function FullscreenContentFrame({
  children,
  fill = false,
  inset = 'default',
  trigger,
}: FullscreenContentFrameProps) {
  return (
    <View className={fill ? 'relative flex-1' : 'relative'}>
      {children}
      <View
        className={
          inset === 'tight' ? 'absolute top-1.5 right-1.5 z-10' : 'absolute top-2 right-2 z-10'
        }
        pointerEvents="box-none"
      >
        {trigger}
      </View>
    </View>
  );
}
