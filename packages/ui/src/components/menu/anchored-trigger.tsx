import type { ReactNode, RefObject } from 'react';
import {
  type AccessibilityState,
  type AccessibilityValue,
  Pressable,
  View,
  type ViewProps,
  type ViewInstance,
} from 'react-native';

import type { MenuAnchor } from './menu.types';

/** One accessible press target that measures presentation-only artwork before opening a panel. */
export function AnchoredTrigger({
  accessibilityLabel,
  accessibilityState,
  accessibilityValue,
  children,
  disabled = false,
  isOpen,
  onOpen,
  onStartShouldSetResponderCapture,
  testID,
  triggerRef,
}: {
  accessibilityLabel?: string;
  accessibilityState?: AccessibilityState;
  accessibilityValue?: AccessibilityValue;
  children: ReactNode;
  disabled?: boolean;
  isOpen: boolean;
  onOpen: (anchor: MenuAnchor) => void;
  onStartShouldSetResponderCapture?: ViewProps['onStartShouldSetResponderCapture'];
  testID?: string;
  triggerRef: RefObject<ViewInstance | null>;
}) {
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ ...accessibilityState, disabled, expanded: isOpen }}
      accessibilityValue={accessibilityValue}
      className="active:opacity-60"
      collapsable={false}
      disabled={disabled}
      onPress={() => {
        if (disabled) {
          return;
        }
        triggerRef.current?.measureInWindow((pageX, pageY, width, height) => {
          onOpen({ height, pageX, pageY, width });
        });
      }}
      onStartShouldSetResponderCapture={disabled ? undefined : onStartShouldSetResponderCapture}
      ref={triggerRef}
      testID={testID}
    >
      <View
        accessibilityElementsHidden
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
      >
        {children}
      </View>
    </Pressable>
  );
}
