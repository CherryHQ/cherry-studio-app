import GaugeIcon from '@cherrystudio/app-icons/icons/gauge';
import { Composer } from '@cherrystudio/ui/components';
import type { Ref } from 'react';
import { View, type ViewInstance } from 'react-native';

type ChatInputEffortGaugeProps = {
  accessibilityLabel: string;
  disabled: boolean;
  onPress: () => void;
  ref: Ref<ViewInstance>;
};

/** Compact effort control using the same gauge glyph as desktop. */
export function ChatInputEffortGauge({
  accessibilityLabel,
  disabled,
  onPress,
  ref,
}: ChatInputEffortGaugeProps) {
  return (
    <View ref={ref} collapsable={false} style={gaugeFootprintStyle}>
      <Composer.Action
        accessibilityLabel={accessibilityLabel}
        className="bg-transparent"
        disabled={disabled}
        onPress={onPress}
        testID="chat-input-effort-gauge"
      >
        <GaugeIcon className="size-4.5 text-muted-foreground" />
      </Composer.Action>
    </View>
  );
}

const gaugeFootprintStyle = { height: 32, width: 32 } as const;
