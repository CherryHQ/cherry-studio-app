import { useCallback, useMemo, useState } from 'react';
import { type LayoutChangeEvent, useWindowDimensions } from 'react-native';

import { useProductColorScheme } from '../utils/use-theme-color';

type Size = { width: number; height: number };

/** Launch in the current window and switch to the measured container when attached. */
export function useEmbeddedViewport(initial?: Size) {
  const theme = useProductColorScheme();
  const { width, height } = useWindowDimensions();
  const window = useMemo(() => ({ width, height }), [width, height]);
  const [measured, setMeasured] = useState(initial);
  const onLayout = useCallback(({ nativeEvent }: LayoutChangeEvent) => {
    const next = nativeEvent.layout;
    setMeasured((current) =>
      current?.width === next.width && current.height === next.height
        ? current
        : { width: next.width, height: next.height },
    );
  }, []);
  return { theme, containerDimensions: measured ?? window, onLayout };
}
