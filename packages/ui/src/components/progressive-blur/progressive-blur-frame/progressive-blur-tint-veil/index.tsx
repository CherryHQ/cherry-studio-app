import type { ProgressiveBlurEdge } from '@ui/components/progressive-blur/progressive-blur.types';
import { LinearGradient } from 'expo-linear-gradient';
import { type StyleProp, StyleSheet, type ViewStyle } from 'react-native';
import { useResolveClassNames } from 'uniwind';

import type { ProgressiveBlurGradientStops } from '../progressive-blur-frame.types';

const GRADIENT_START = { x: 0.5, y: 0 } as const;
const GRADIENT_END = { x: 0.5, y: 1 } as const;

/**
 * Six-stop eased surface veil that dissolves content into the surrounding surface without
 * creating Mach-band kinks or hard outer blur steps.
 */
export function ProgressiveBlurTintVeil({
  edge,
  solidFraction,
  stops,
  style,
  testID,
}: {
  edge: ProgressiveBlurEdge;
  solidFraction: number;
  stops: ProgressiveBlurGradientStops;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const { backgroundColor: c0 } = useResolveClassNames(stops[0]);
  const { backgroundColor: c1 } = useResolveClassNames(stops[1]);
  const { backgroundColor: c2 } = useResolveClassNames(stops[2]);
  const { backgroundColor: c3 } = useResolveClassNames(stops[3]);
  const { backgroundColor: c4 } = useResolveClassNames(stops[4]);
  const { backgroundColor: c5 } = useResolveClassNames(stops[5]);

  if (
    typeof c0 !== 'string' ||
    typeof c1 !== 'string' ||
    typeof c2 !== 'string' ||
    typeof c3 !== 'string' ||
    typeof c4 !== 'string' ||
    typeof c5 !== 'string'
  ) {
    return null;
  }

  const hold = Math.min(0.84, Math.max(0, solidFraction));
  const tail = 1 - hold;
  const topLocations = [
    0,
    hold,
    hold + tail * 0.25,
    hold + tail * 0.5,
    hold + tail * 0.75,
    1,
  ] as const;
  const bottomLocations = [0, tail * 0.25, tail * 0.5, tail * 0.75, 1 - hold, 1] as const;

  return (
    <LinearGradient
      colors={edge === 'top' ? [c0, c1, c2, c3, c4, c5] : [c5, c4, c3, c2, c1, c0]}
      end={GRADIENT_END}
      locations={edge === 'top' ? topLocations : bottomLocations}
      pointerEvents="none"
      start={GRADIENT_START}
      style={[StyleSheet.absoluteFill, style]}
      testID={testID}
    />
  );
}
