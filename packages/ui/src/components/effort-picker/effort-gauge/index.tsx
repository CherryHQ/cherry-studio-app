import GaugeIcon from '@cherrystudio/app-icons/icons/gauge';
import type { Ref } from 'react';
import { View, type ViewInstance } from 'react-native';

import { Composer } from '../../composer';

type EffortGaugeProps = {
  accessibilityLabel: string;
  disabled: boolean;
  onPress: () => void;
  testID?: string;
  ref: Ref<ViewInstance>;
};

/** Compact effort control using the same gauge glyph as desktop. */
export function EffortGauge({
  accessibilityLabel,
  disabled,
  onPress,
  testID,
  ref,
}: EffortGaugeProps) {
  return (
    <View ref={ref} collapsable={false} className="h-8 w-11 shrink-0 items-center">
      <Composer.Action
        accessibilityLabel={accessibilityLabel}
        className="bg-transparent"
        disabled={disabled}
        onPress={onPress}
        testID={testID}
      >
        <GaugeIcon className="size-4.5 text-muted-foreground" />
      </Composer.Action>
    </View>
  );
}
