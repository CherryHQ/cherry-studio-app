import { Pressable, type GestureResponderEvent } from 'react-native';

import { haptics } from '../../haptics';
import { useLocked } from '../locked/locked-context';
import { LockedTrigger } from '../locked/locked-trigger';
import { SwitchIndicator } from './switch-indicator';
import type { SwitchProps } from './switch.types';

export function Switch({
  accessibilityLabel,
  disabled = false,
  locked,
  onValueChange,
  recyclingKey,
  size = 'default',
  style,
  testID,
  value,
}: SwitchProps) {
  const isLocked = useLocked(locked);
  if (isLocked) {
    return (
      <LockedTrigger accessibilityLabel={accessibilityLabel} testID={testID}>
        <SwitchIndicator locked testID={testID ? `${testID}-indicator` : undefined} value={value} />
      </LockedTrigger>
    );
  }

  const handlePress = (event: GestureResponderEvent) => {
    event.stopPropagation();
    haptics.selection();
    onValueChange(!value);
  };

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      hitSlop={14}
      onPress={handlePress}
      testID={testID}
    >
      <SwitchIndicator
        disabled={disabled}
        recyclingKey={recyclingKey}
        size={size}
        style={style}
        testID={testID ? `${testID}-indicator` : undefined}
        value={value}
      />
    </Pressable>
  );
}

export type { SwitchProps, SwitchSize } from './switch.types';
