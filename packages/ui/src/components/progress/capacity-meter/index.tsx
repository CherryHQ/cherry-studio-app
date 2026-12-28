import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import { Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { Inline } from '../../../layout/content-stack';
import { useThemeColor } from '../../../utils/use-theme-color';
import { Typography } from '../../typography';

export type CapacityArcProps = { ratio?: number; severity?: 'primary' | 'warning' | 'error' };
export type CapacityMeterProps = CapacityArcProps & {
  caption: string;
  label: string;
  unavailableLabel: string;
  trackTestID?: string;
};

/** Clamp the drawing, retaining the caller's localized value even above 100%. */
function normalizedRatio(ratio?: number) {
  return ratio === undefined || !Number.isFinite(ratio)
    ? undefined
    : Math.max(0, Math.min(1, ratio));
}

const arcSize = 18;
function Failure() {
  return <CircleAlertIcon accessible={false} size={arcSize} className="text-error" />;
}

function Arc({ ratio, severity }: CapacityArcProps) {
  const arcRatio = normalizedRatio(ratio);
  const [track, normal, warning, error] = useThemeColor([
    'muted-foreground',
    'foreground',
    'warning',
    'error',
  ]);
  const circumference = 2 * Math.PI * 7.5;
  const color = severity === 'warning' ? warning : severity === 'error' ? error : normal;
  return (
    <Svg width={arcSize} height={arcSize} viewBox="0 0 20 20">
      <Circle cx={10} cy={10} r={7.5} stroke={track} strokeWidth={2} fill="none" opacity={0.28} />
      {arcRatio !== undefined ? (
        <Circle
          cx={10}
          cy={10}
          r={7.5}
          stroke={color}
          strokeWidth={2}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={circumference * (1 - arcRatio)}
          rotation={-90}
          origin="10, 10"
        />
      ) : null}
    </Svg>
  );
}

function Meter({
  ratio,
  severity,
  caption,
  label,
  unavailableLabel,
  trackTestID,
}: CapacityMeterProps) {
  const arcRatio = normalizedRatio(ratio);
  return (
    <Inline gap="control">
      <View
        accessibilityRole="progressbar"
        accessibilityValue={
          arcRatio === undefined
            ? { text: unavailableLabel }
            : { min: 0, max: 100, now: arcRatio * 100, text: label }
        }
        className="h-1.5 min-w-9 flex-1 overflow-hidden rounded-full bg-secondary-active"
        testID={trackTestID}
      >
        <View
          className={
            severity === 'error'
              ? 'h-full rounded-full bg-error'
              : severity === 'warning'
                ? 'h-full rounded-full bg-warning'
                : 'h-full rounded-full bg-primary'
          }
          style={{ width: `${(arcRatio ?? 0) * 100}%` }}
        />
      </View>
      <Text className="font-medium text-popover-foreground text-xs tabular-nums">{label}</Text>
      <Typography.Caption fit="shrink" format="numeric">
        {caption}
      </Typography.Caption>
    </Inline>
  );
}
export const CapacityMeter = Object.assign(Meter, { Arc, Failure });
