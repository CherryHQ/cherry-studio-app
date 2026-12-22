import { GlassContainer } from 'expo-glass-effect';
import { View } from 'react-native';
import { withUniwind } from 'uniwind';

import { supportsLiquidGlass } from '../../../materials/glass-capability';
import { useLiveReducedTransparency } from '../../../transparency-preferences';
import type { SurfaceGroupFrameProps } from './surface-group-frame.types';

const StyledGlassContainer =
  typeof withUniwind === 'function' && GlassContainer
    ? withUniwind(GlassContainer)
    : GlassContainer;

/**
 * Groups sibling floating surfaces inside UIKit's native `GlassContainer` on iOS 26+ so adjacent
 * glass elements blend fluidly when positioned within `spacing` points of each other.
 */
export function SurfaceGroupFrame({
  children,
  className,
  pointerEvents,
  spacing = 8,
  style,
  testID,
}: SurfaceGroupFrameProps) {
  const reducedTransparency = useLiveReducedTransparency();

  if (StyledGlassContainer && supportsLiquidGlass() && !reducedTransparency) {
    return (
      <StyledGlassContainer
        className={className}
        pointerEvents={pointerEvents}
        spacing={spacing}
        style={style}
        testID={testID}
      >
        {children}
      </StyledGlassContainer>
    );
  }

  return (
    <View className={className} pointerEvents={pointerEvents} style={style} testID={testID}>
      {children}
    </View>
  );
}
