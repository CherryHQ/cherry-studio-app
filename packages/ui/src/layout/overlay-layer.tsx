import type { PropsWithChildren } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/** Keep absolutely positioned descendants inside the horizontal safe area too. */
export function SideSafeFrame({
  children,
  onLayout,
}: PropsWithChildren<{ onLayout?: (event: LayoutChangeEvent) => void }>) {
  const { left, right } = useSafeAreaInsets();
  return (
    <View className="flex-1" style={{ marginLeft: left, marginRight: right }} onLayout={onLayout}>
      {children}
    </View>
  );
}

const VISIBLE_STYLE = { opacity: 1 } as const;
const HIDDEN_STYLE = { opacity: 0 } as const;

/** Preserve the draft and dock measurement while selection owns the bottom controls. */
export function OverlayLayer({ children, hidden }: PropsWithChildren<{ hidden: boolean }>) {
  return (
    <View
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      pointerEvents={hidden ? 'none' : 'box-none'}
      className="absolute inset-0"
      style={hidden ? HIDDEN_STYLE : VISIBLE_STYLE}
    >
      {children}
    </View>
  );
}

/** Keep a hosted sheet above its route without stealing touches outside the sheet. */
export function SheetLayer({ children }: PropsWithChildren) {
  return (
    <View className="absolute inset-0 z-60" pointerEvents="box-none">
      {children}
    </View>
  );
}
