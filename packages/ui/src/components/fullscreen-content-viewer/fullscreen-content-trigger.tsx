import Maximize2Icon from '@cherrystudio/app-icons/icons/maximize-2';

import { BackgroundPressExclusion } from '../background-press';
import { TactilePressable } from '../tactile-pressable';

export type FullscreenContentTriggerProps = {
  accessibilityLabel: string;
  onPress: () => void;
  testID?: string;
};

/**
 * Compact monochrome expand trigger placed beside Markdown tables, GenerativeUI charts, and HTML
 * previews. Built on TactilePressable + BackgroundPressExclusion so it stays isolated from
 * composer dismissal and card submit buttons.
 */
export function FullscreenContentTrigger({
  accessibilityLabel,
  onPress,
  testID,
}: FullscreenContentTriggerProps) {
  return (
    <BackgroundPressExclusion>
      <TactilePressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        className="size-7 items-center justify-center rounded-md active:bg-secondary"
        hitSlop={8}
        onPress={onPress}
        testID={testID}
      >
        <Maximize2Icon className="size-3.5 text-muted-foreground" />
      </TactilePressable>
    </BackgroundPressExclusion>
  );
}
