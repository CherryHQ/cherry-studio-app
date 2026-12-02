import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { View } from 'react-native';
import { useUniwind } from 'uniwind';

import type { SurfaceFrameProps } from './surface-frame.types';

const supportsGlass = isLiquidGlassAvailable() && isGlassEffectAPIAvailable();

function GlassSurfaceFrame({
  children,
  cornerRadius,
  interactive,
  style,
  testID,
  tintColor,
}: SurfaceFrameProps) {
  const { theme } = useUniwind();

  return (
    <GlassView
      colorScheme={theme === 'dark' ? 'dark' : theme === 'light' ? 'light' : 'auto'}
      glassEffectStyle="regular"
      isInteractive={interactive}
      style={[{ borderRadius: cornerRadius, overflow: 'hidden' }, style]}
      testID={testID}
      tintColor={tintColor}
    >
      {children}
    </GlassView>
  );
}

export function SurfaceFrame(props: SurfaceFrameProps) {
  if (supportsGlass) {
    return <GlassSurfaceFrame {...props} />;
  }

  const { children, className, cornerRadius, style, testID } = props;

  return (
    <View
      className={className}
      style={[{ borderRadius: cornerRadius, overflow: 'hidden' }, style]}
      testID={testID}
    >
      {children}
    </View>
  );
}
