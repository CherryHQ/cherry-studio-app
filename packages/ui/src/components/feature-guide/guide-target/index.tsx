import { useCallback, useEffect, useRef } from 'react';
import { View, type ViewInstance } from 'react-native';

import type { GuideAnchorRect, GuideTargetProps } from '../feature-guide.types';

/**
 * Wraps a target control without changing visual appearance or flex geometry.
 * `collapsable={false}` guarantees accurate window coordinates on Android Fabric.
 */
export function GuideTarget({ children, fill = false, onRegister }: GuideTargetProps) {
  const viewRef = useRef<ViewInstance>(null);

  const measure = useCallback(
    () =>
      new Promise<GuideAnchorRect | null>((resolve) => {
        const node = viewRef.current;
        if (!node || typeof node.measureInWindow !== 'function') {
          resolve(null);
          return;
        }
        try {
          node.measureInWindow((x, y, width, height) => {
            if (width <= 0 || height <= 0 || !Number.isFinite(x) || !Number.isFinite(y)) {
              resolve(null);
              return;
            }
            resolve({ x, y, width, height });
          });
        } catch {
          resolve(null);
        }
      }),
    [],
  );

  useEffect(() => onRegister(measure), [measure, onRegister]);

  return (
    <View className={fill ? 'h-full w-full' : undefined} collapsable={false} ref={viewRef}>
      {children}
    </View>
  );
}
