import MaskedView from '@react-native-masked-view/masked-view';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { EdgeScrim } from '../../../materials/edge-scrim';
import { useThemeColor } from '../../../utils/use-theme-color';

const PRIMARY_LABEL_CLASS = 'font-semibold text-foreground text-sm';
const DETAIL_LABEL_CLASS = 'font-medium text-foreground text-xs';

export type LabelMeasurement = { label: string; width: number };

function ToolbarLabelMeasure({
  label,
  onMeasure,
  role,
}: {
  label: string;
  onMeasure: (measurement: LabelMeasurement) => void;
  role: 'primary' | 'detail';
}) {
  return (
    <View
      accessibilityElementsHidden
      className="absolute start-0 top-0 w-250 flex-row opacity-0"
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
    >
      <Text
        className={role === 'primary' ? PRIMARY_LABEL_CLASS : DETAIL_LABEL_CLASS}
        numberOfLines={1}
        onLayout={(event) => onMeasure({ label, width: event.nativeEvent.layout.width })}
      >
        {label}
      </Text>
    </View>
  );
}

function ToolbarTitle({ label, naturalWidth }: { label: string; naturalWidth: number }) {
  const foreground = useThemeColor('foreground');
  const [{ width, height }, setTextBox] = useState({ width: 0, height: 0 });
  const shouldFade = width > 0 && height > 0 && naturalWidth > width + 1;

  return (
    <View
      className="min-w-0 shrink overflow-hidden"
      onLayout={({ nativeEvent: { layout } }) => {
        setTextBox((current) =>
          current.width === layout.width && current.height === layout.height
            ? current
            : { width: layout.width, height: layout.height },
        );
      }}
      style={naturalWidth > 0 ? { width: naturalWidth } : undefined}
    >
      {shouldFade ? (
        <MaskedView
          maskElement={
            <EdgeScrim
              colors={[foreground, foreground, 'transparent']}
              end={{ x: 1, y: 0.5 }}
              locations={[0, Math.max(0, 1 - 16 / width), 1]}
              start={{ x: 0, y: 0.5 }}
              pointerEvents="auto"
              style={StyleSheet.absoluteFill}
            />
          }
          style={{ height, width }}
        >
          <Text
            className={PRIMARY_LABEL_CLASS}
            ellipsizeMode="clip"
            numberOfLines={1}
            style={{ width: naturalWidth }}
          >
            {label}
          </Text>
        </MaskedView>
      ) : (
        <Text className={PRIMARY_LABEL_CLASS} ellipsizeMode="clip" numberOfLines={1}>
          {label}
        </Text>
      )}
    </View>
  );
}

function ToolbarDetail({ label }: { label: string }) {
  return <Text className={DETAIL_LABEL_CLASS}>{label}</Text>;
}

export const ToolbarLabel = {
  Title: ToolbarTitle,
  Detail: ToolbarDetail,
  Measure: ToolbarLabelMeasure,
};
