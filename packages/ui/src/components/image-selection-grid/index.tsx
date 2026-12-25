import { FlashList } from '@shopify/flash-list';
import { memo, type ReactNode, useState } from 'react';
import { View } from 'react-native';

import { SideSafeFrame } from '../../layout/overlay-layer';
import { layoutSpacing } from '../../layout/spacing';
import { useLayoutWidth } from '../../layout/use-layout-width';
import { SelectionActions, type SelectionActionsProps } from '../selection-actions';
import { SelectionIndicator } from '../selection-indicator';
import { TactilePressable } from '../tactile-pressable';

type ImageRenderer = (id: string, size: number) => ReactNode;

export function ImageSelectionGrid({
  ids,
  selected,
  onToggle,
  topInset,
  header,
  actions,
  getLabel,
  renderImage,
}: {
  ids: readonly string[];
  selected: ReadonlySet<string>;
  onToggle: (id: string) => void;
  topInset: number;
  header: ReactNode;
  actions: SelectionActionsProps;
  getLabel(index: number): string;
  renderImage: ImageRenderer;
}) {
  const [footerHeight, setFooterHeight] = useState(0);
  const { width, onLayout } = useLayoutWidth();
  const size = Math.max(1, (width - 2 * layoutSpacing.pageGutter - layoutSpacing.itemGap) / 2);
  return (
    <View className="absolute inset-0 z-50 bg-background">
      {header}
      <SideSafeFrame onLayout={onLayout}>
        <FlashList
          data={width > 0 ? ids : []}
          extraData={selected}
          keyExtractor={(id) => id}
          numColumns={2}
          contentInsetAdjustmentBehavior="never"
          contentContainerStyle={{
            paddingTop: topInset + 12,
            paddingHorizontal: layoutSpacing.pageGutter,
            paddingBottom: Math.max(footerHeight + 16, 112),
          }}
          renderItem={({ item, index }) => (
            <View className={index % 2 ? 'items-end' : 'items-start'}>
              <SelectableImage
                id={item}
                selected={selected.has(item)}
                size={size}
                onToggle={onToggle}
                label={getLabel(index)}
                renderImage={renderImage}
              />
            </View>
          )}
        />
      </SideSafeFrame>
      <SelectionActions surface="screen" onHeightChange={setFooterHeight} {...actions} />
    </View>
  );
}

const SelectableImage = memo(function SelectableImage({
  id,
  selected,
  size,
  onToggle,
  renderImage,
  label,
}: {
  id: string;
  selected: boolean;
  size: number;
  onToggle(id: string): void;
  renderImage: ImageRenderer;
  label: string;
}) {
  return (
    <TactilePressable
      accessibilityLabel={label}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      className="relative mb-3 overflow-hidden rounded-2xl"
      onPress={() => onToggle(id)}
      style={{ width: size, height: size }}
    >
      <View pointerEvents="none">{renderImage(id, size)}</View>
      <View className="absolute top-3 right-3">
        <SelectionIndicator selected={selected} variant="overlay" />
      </View>
    </TactilePressable>
  );
});
