import { ActivityIndicator, Platform, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { useCSSVariable } from 'uniwind';

import { useAmbientMotion } from '../../../../motion-preferences';
import type { SpinnerControlProps } from './spinner-control.types';

const dimensions = { default: 24, lg: 32, sm: 16 } as const;

export function SpinnerControl({
  color = 'default',
  size = 'default',
  style,
  ...props
}: SpinnerControlProps) {
  const isAnimating = useAmbientMotion(true);
  const [primary, success, warning, error] = useCSSVariable([
    '--color-primary',
    '--color-success',
    '--color-warning',
    '--color-error',
  ]);
  const colors: Record<string, unknown> = {
    default: primary,
    success,
    warning,
    danger: error,
  };
  const resolved = colors[color] ?? color;
  const resolvedColor = typeof resolved === 'string' ? resolved : undefined;
  const dimension = dimensions[size];

  if (!isAnimating) {
    const strokeWidth = size === 'sm' ? 2 : size === 'lg' ? 3 : 2.5;
    const radius = (dimension - strokeWidth) / 2;
    const circumference = 2 * Math.PI * radius;

    return (
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityState={{ busy: true }}
        {...props}
        style={[
          { width: dimension, height: dimension, alignItems: 'center', justifyContent: 'center' },
          style,
        ]}
      >
        <Svg height={dimension} width={dimension} viewBox={`0 0 ${dimension} ${dimension}`}>
          <Circle
            cx={dimension / 2}
            cy={dimension / 2}
            fill="none"
            opacity={0.2}
            r={radius}
            stroke={resolvedColor ?? 'currentColor'}
            strokeWidth={strokeWidth}
          />
          <Circle
            cx={dimension / 2}
            cy={dimension / 2}
            fill="none"
            r={radius}
            stroke={resolvedColor ?? 'currentColor'}
            strokeDasharray={`${circumference * 0.7} ${circumference * 0.3}`}
            strokeLinecap="round"
            strokeWidth={strokeWidth}
            transform={`rotate(-90 ${dimension / 2} ${dimension / 2})`}
          />
        </Svg>
      </View>
    );
  }

  // Native indeterminate progress does not submit a Fabric ShadowTree every frame.
  // Reanimated rotation can starve concurrent native state commits while history mounts.
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityState={{ busy: true }}
      {...props}
      style={[
        { width: dimension, height: dimension, alignItems: 'center', justifyContent: 'center' },
        style,
      ]}
    >
      <ActivityIndicator
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        color={resolvedColor}
        size={Platform.OS === 'android' ? dimension : size === 'lg' ? 'large' : 'small'}
      />
    </View>
  );
}
