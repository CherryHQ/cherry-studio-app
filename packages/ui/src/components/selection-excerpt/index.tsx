import { type PropsWithChildren, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';

import { EdgeScrim } from '../../materials/edge-scrim';
import { useThemeColor } from '../../utils/use-theme-color';
export function SelectionExcerpt({ children, selected }: PropsWithChildren<{ selected: boolean }>) {
  const [isClipped, setIsClipped] = useState(false);
  const limit = 234;
  return (
    <View style={{ maxHeight: limit, overflow: 'hidden' }}>
      <View onLayout={({ nativeEvent }) => setIsClipped(nativeEvent.layout.height > limit)}>
        {children}
      </View>
      {isClipped ? <SelectionExcerptFade selected={selected} /> : null}
    </View>
  );
}

function SelectionExcerptFade({ selected }: { selected: boolean }) {
  const [background, selection] = useThemeColor(['chat-background', 'secondary']);
  const { backgroundColor: clearBackground } = useResolveClassNames('bg-chat-background/0');
  const { backgroundColor: clearSelection } = useResolveClassNames('bg-secondary/0');
  return (
    <View pointerEvents="none" className="absolute right-0 bottom-0 left-0 h-14">
      <EdgeScrim
        colors={[clearBackground ?? 'transparent', background]}
        pointerEvents="auto"
        style={StyleSheet.absoluteFill}
      />
      {selected ? (
        <EdgeScrim
          colors={[clearSelection ?? 'transparent', selection]}
          pointerEvents="auto"
          style={StyleSheet.absoluteFill}
        />
      ) : null}
    </View>
  );
}
