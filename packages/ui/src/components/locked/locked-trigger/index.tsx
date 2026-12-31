import { InfoPopover } from '@ui/components/info-popover';
import type { ReactNode } from 'react';
import { type AccessibilityValue, View } from 'react-native';

import { useLockedAppearance } from '../locked-context';

/**
 * The press target of a locked component: pressing it explains who owns the value. Without a
 * reason there is nothing to explain, so the content renders inert.
 */
export function LockedTrigger({
  accessibilityLabel,
  accessibilityValue,
  children,
  testID,
}: {
  accessibilityLabel?: string;
  accessibilityValue?: AccessibilityValue;
  children: ReactNode;
  testID?: string;
}) {
  const { reason } = useLockedAppearance();
  if (!reason) {
    return (
      <View
        accessibilityLabel={accessibilityLabel}
        accessibilityValue={accessibilityValue}
        accessible
        testID={testID}
      >
        {children}
      </View>
    );
  }
  return (
    <InfoPopover
      accessibilityLabel={[accessibilityLabel, reason].filter(Boolean).join(', ')}
      accessibilityValue={accessibilityValue}
      testID={testID}
      text={reason}
    >
      {children}
    </InfoPopover>
  );
}
