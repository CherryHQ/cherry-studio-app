import type { PropsWithChildren } from 'react';
import { StyleSheet, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';

import { EdgeScrim } from '../../materials/edge-scrim';
import { useThemeColor } from '../../utils/use-theme-color';

export type SelectionFooterProps = PropsWithChildren<{
  bottomInset: number;
  sideInsets?: { left: number; right: number };
  tone?: 'page' | 'transcript';
  onHeightChange: (height: number) => void;
}>;

/** Overlay the scroller and report the complete reserved height, including safe area. */
export function SelectionFooter({
  bottomInset,
  sideInsets,
  tone = 'page',
  onHeightChange,
  children,
}: SelectionFooterProps) {
  const background = useThemeColor(tone === 'page' ? 'background' : 'chat-background');
  const { backgroundColor: clearBackground } = useResolveClassNames(
    tone === 'page' ? 'bg-background/0' : 'bg-chat-background/0',
  );
  return (
    <View
      className="absolute right-0 bottom-0 left-0 px-4 pt-7"
      onLayout={({ nativeEvent }) => onHeightChange(nativeEvent.layout.height)}
      style={{
        paddingBottom: Math.max(bottomInset, 12),
        ...(sideInsets
          ? { paddingLeft: sideInsets.left + 16, paddingRight: sideInsets.right + 16 }
          : {}),
      }}
    >
      <EdgeScrim
        colors={[clearBackground ?? 'transparent', background, background]}
        locations={[0, 0.38, 1]}
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
      />
      {children}
    </View>
  );
}
