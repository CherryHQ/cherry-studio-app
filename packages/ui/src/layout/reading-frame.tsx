import type { PropsWithChildren } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { layoutWidths } from './content-width';

/** Match the column's breakpoint after accounting for both landscape safe areas. */
export function useReadingWidthConstrained() {
  const { width } = useWindowDimensions();
  const { left, right } = useSafeAreaInsets();
  return width - left - right > layoutWidths.reading;
}

/** A navigator calls screenLayout once per route. Hooks must run in a mounted child. */
export function ReadingFrame({ children }: PropsWithChildren) {
  return <ReadingColumn>{children}</ReadingColumn>;
}

function ReadingColumn({ children }: PropsWithChildren) {
  const { left, right } = useSafeAreaInsets();
  return (
    <View className="flex-1" style={{ paddingLeft: left, paddingRight: right }}>
      <View
        className="w-full flex-1 self-center"
        collapsable={false}
        style={{ maxWidth: layoutWidths.reading }}
      >
        {children}
      </View>
    </View>
  );
}
