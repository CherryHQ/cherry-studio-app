import { View } from 'react-native';
import Svg, { Circle, Line, Polyline, Rect, Text as SvgText } from 'react-native-svg';

import { useThemeColor } from '../../utils/use-theme-color';

type Ink = 'primary' | 'secondary' | 'accent';
type DrawingShape =
  | readonly ['line' | 'rect', number, number, number, number, Ink?]
  | readonly ['circle', number, number, number, Ink?]
  | readonly ['text', number, number, string, Ink?]
  | readonly ['path', readonly (readonly [number, number])[], Ink?];

export type DrawingProps = { description: string; shapes: readonly DrawingShape[] };

export function Drawing({ description, shapes }: DrawingProps) {
  const [foreground, primary, secondary, accent] = useThemeColor([
    'foreground',
    'chart-4',
    'tag-amber-foreground',
    'chart-3',
  ]);
  const colors = { primary, secondary, accent };
  const color = (ink?: Ink) => (ink ? colors[ink] : foreground);
  const counts = new Map<string, number>();
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={description}
      className="aspect-video w-full max-w-xl self-center overflow-hidden"
    >
      <Svg width="100%" height="100%" viewBox="0 0 320 180" pointerEvents="none">
        {shapes.map((shape) => {
          const count = counts.get(shape[0]) ?? 0;
          const key = shape[0] + count;
          counts.set(shape[0], count + 1);
          switch (shape[0]) {
            case 'line':
              return (
                <Line
                  key={key}
                  x1={shape[1]}
                  y1={shape[2]}
                  x2={shape[3]}
                  y2={shape[4]}
                  stroke={color(shape[5])}
                  strokeWidth={2}
                  strokeLinecap="round"
                />
              );
            case 'rect':
              return (
                <Rect
                  key={key}
                  x={shape[1]}
                  y={shape[2]}
                  width={shape[3]}
                  height={shape[4]}
                  fill={color(shape[5])}
                  fillOpacity={0.2}
                  stroke={color(shape[5])}
                  strokeWidth={1.5}
                />
              );
            case 'circle':
              return (
                <Circle
                  key={key}
                  cx={shape[1]}
                  cy={shape[2]}
                  r={shape[3]}
                  fill={color(shape[4])}
                  fillOpacity={0.2}
                  stroke={color(shape[4])}
                  strokeWidth={1.5}
                />
              );
            case 'path':
              return (
                <Polyline
                  key={key}
                  points={shape[1].map((p) => p.join(',')).join(' ')}
                  fill="none"
                  stroke={color(shape[2])}
                  strokeWidth={2}
                  strokeLinejoin="round"
                />
              );
            case 'text':
              return (
                <SvgText
                  key={key}
                  x={shape[1]}
                  y={shape[2]}
                  fontSize={13}
                  textAnchor="middle"
                  fill={color(shape[4])}
                >
                  {shape[3]}
                </SvgText>
              );
          }
        })}
      </Svg>
    </View>
  );
}
