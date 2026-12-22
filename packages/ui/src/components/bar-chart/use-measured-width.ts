import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { type LayoutChangeEvent, type ViewInstance } from 'react-native';

export function useMeasuredWidth() {
  const ref = useRef<ViewInstance>(null);
  const [width, setWidth] = useState(0);

  const updateWidth = useCallback((nextWidth: number) => {
    const roundedWidth = Math.round(nextWidth);
    setWidth((currentWidth) => (currentWidth === roundedWidth ? currentWidth : roundedWidth));
  }, []);

  useLayoutEffect(() => {
    const element = ref.current;
    if (typeof element?.getBoundingClientRect === 'function') {
      updateWidth(element.getBoundingClientRect().width);
    }
  }, [updateWidth]);

  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      updateWidth(event.nativeEvent.layout.width);
    },
    [updateWidth],
  );

  return { onLayout, ref, width };
}
