import { View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

import { useThemeColor } from '../../utils/use-theme-color';
import { Image } from '../image';

const PREVIEW_WIDTH = 288;
const PREVIEW_HEIGHT = 208;

type GestureTargetPoint = {
  x: number;
  y: number;
  displayWidth: number;
  displayHeight: number;
};

export type GestureTargetPreviewProps = {
  accessibilityLabel: string;
  screenshotBase64: string;
  start?: GestureTargetPoint;
  end?: GestureTargetPoint;
};

export function GestureTargetPreview({
  accessibilityLabel,
  screenshotBase64,
  start,
  end,
}: GestureTargetPreviewProps) {
  const ratio = start && start.displayWidth / start.displayHeight;
  return (
    <View className="items-center rounded-lg border border-border bg-secondary p-3">
      <View
        className={ratio ? 'max-w-full' : 'h-52 w-full'}
        style={
          ratio
            ? { aspectRatio: ratio, width: Math.min(PREVIEW_WIDTH, PREVIEW_HEIGHT * ratio) }
            : undefined
        }
      >
        <Image
          accessible
          accessibilityLabel={accessibilityLabel}
          cachePolicy="none"
          className="size-full"
          contentFit="contain"
          source={`data:image/jpeg;base64,${screenshotBase64}`}
        />
        {start ? <GestureTarget start={start} end={end} /> : null}
      </View>
    </View>
  );
}

function GestureTarget({ start, end }: { start: GestureTargetPoint; end?: GestureTargetPoint }) {
  const [ink, outline] = useThemeColor(['primary', 'primary-foreground']);
  const { displayWidth: width, displayHeight: height, x, y } = start;
  // Work in display pixels like the dispatched gesture. Keep markers legible on a scaled preview.
  const unit = Math.max(width / PREVIEW_WIDTH, height / PREVIEW_HEIGHT);
  const direction = end && Math.atan2(end.y - y, end.x - x);
  const arrow = end && direction !== undefined && (
    <Path
      d="M -7 -5 L 3 0 L -7 5"
      fill="none"
      stroke={ink}
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={3}
      transform={`translate(${(x + end.x) / 2} ${(y + end.y) / 2}) rotate(${(direction * 180) / Math.PI}) scale(${unit})`}
    />
  );
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="absolute inset-0"
      pointerEvents="none"
    >
      <Svg width="100%" height="100%" viewBox={`0 0 ${width} ${height}`}>
        {end ? (
          <>
            <Path d={`M ${x} ${y} L ${end.x} ${end.y}`} stroke={outline} strokeWidth={5 * unit} />
            <Path d={`M ${x} ${y} L ${end.x} ${end.y}`} stroke={ink} strokeWidth={2 * unit} />
            {arrow}
            <Circle
              cx={end.x}
              cy={end.y}
              r={5 * unit}
              fill={ink}
              stroke={outline}
              strokeWidth={2 * unit}
            />
          </>
        ) : null}
        <Circle cx={x} cy={y} r={9 * unit} fill="none" stroke={outline} strokeWidth={2 * unit} />
        <Circle
          cx={x}
          cy={y}
          r={7 * unit}
          fill={ink}
          fillOpacity={0.2}
          stroke={ink}
          strokeWidth={2 * unit}
        />
      </Svg>
    </View>
  );
}
