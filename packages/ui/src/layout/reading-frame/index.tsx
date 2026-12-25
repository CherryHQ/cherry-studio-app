import type { PropsWithChildren } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { layoutWidths } from '../content-width';

/** Match the column's breakpoint after accounting for both landscape safe areas. */
export function useReadingWidthConstrained() {
  const { width } = useWindowDimensions();
  const { left, right } = useSafeAreaInsets();
  return width - left - right > layoutWidths.reading;
}

/** A navigator calls screenLayout once per route. Hooks must run in a mounted child. */
export function ReadingFrame({ children, overlay }: PropsWithChildren<{ overlay?: boolean }>) {
  return <ReadingColumn overlay={overlay}>{children}</ReadingColumn>;
}

function ReadingColumn({ children, overlay }: PropsWithChildren<{ overlay?: boolean }>) {
  const { left, right } = useSafeAreaInsets();
  return (
    <View
      className={overlay ? 'absolute inset-0' : 'flex-1'}
      pointerEvents={overlay ? 'box-none' : undefined}
      style={{ paddingLeft: left, paddingRight: right }}
    >
      <View
        className="w-full flex-1 self-center"
        collapsable={false}
        pointerEvents={overlay ? 'box-none' : undefined}
        style={{ maxWidth: layoutWidths.reading }}
      >
        {children}
      </View>
    </View>
  );
}
