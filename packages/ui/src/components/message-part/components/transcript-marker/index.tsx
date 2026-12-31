import { Spinner } from '@ui/components/loading/spinner';
import { Typography } from '@ui/components/typography';
import { Inline } from '@ui/layout/content-stack';
import { useAmbientMotion } from '@ui/motion-preferences';
import { useThemeColor } from '@ui/utils/use-theme-color';
import { View } from 'react-native';
import Svg, { Line } from 'react-native-svg';

export type TranscriptMarkerProps = {
  busy: boolean;
  inline: boolean;
  label: string;
  /** Keep the live announcement when a completed divider collapses to a dot. */
  showLabel: boolean;
};

export function TranscriptMarker({ busy, inline, label, showLabel }: TranscriptMarkerProps) {
  const color = useThemeColor('muted-foreground');
  const showSpinner = useAmbientMotion(busy);
  return (
    <Inline
      accessible
      accessibilityLabel={label}
      accessibilityLiveRegion={busy ? 'polite' : 'none'}
      accessibilityState={{ busy }}
      gap="compact"
      size="fullWidth"
    >
      {!inline ? <MarkerRule /> : null}
      {showSpinner ? (
        <Spinner className="size-3" color={color} size="sm" />
      ) : inline || !showLabel || busy ? (
        <View className="size-1.5 rounded-full bg-border" />
      ) : null}
      {showLabel ? <Typography.Caption fit="shrink">{label}</Typography.Caption> : null}
      {!inline ? <MarkerRule /> : null}
    </Inline>
  );
}

function MarkerRule() {
  const color = useThemeColor('border-subtle');
  return (
    <View className="min-w-6 flex-1">
      <Svg height={1} width="100%">
        <Line stroke={color} strokeDasharray="4 4" x1={0} x2="100%" y1={0.5} y2={0.5} />
      </Svg>
    </View>
  );
}
