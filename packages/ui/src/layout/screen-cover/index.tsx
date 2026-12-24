import type { ReactNode } from 'react';
import { View } from 'react-native';

import { ContentStack } from '../content-stack';

/** Hide visual, touch and assistive access together, preserving the obscured screen's state. */
export function ScreenCover({
  children,
  covered,
  fallback,
}: {
  children: ReactNode;
  covered: boolean;
  fallback: ReactNode;
}) {
  return (
    <ContentStack size="fill">
      <View
        accessibilityElementsHidden={covered}
        className="flex-1"
        importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}
        pointerEvents={covered ? 'none' : 'auto'}
        style={{ opacity: covered ? 0 : 1 }}
      >
        {children}
      </View>
      {covered ? (
        <View className="absolute inset-0 justify-center bg-background">{fallback}</View>
      ) : null}
    </ContentStack>
  );
}
