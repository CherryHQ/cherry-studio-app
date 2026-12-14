import { Button, SelectionIndicator, TactilePressable } from '@cherrystudio/ui/components';
import { layoutSpacing, Inline, ContentStack } from '@cherrystudio/ui/layout';
import { EdgeScrim } from '@cherrystudio/ui/materials';
import { FlashList } from '@shopify/flash-list';
import { usePreventRemove } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { memo, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResolveClassNames } from 'uniwind';

import { mainHeaderRowHeight, RouteHeader } from '@/frontend/appShell/header';
import { resolveHeaderContentInset, useFocusedBackPress } from '@/frontend/appShell/navigation';
import { FileEntryPreview } from '@/frontend/components/FileEntryPreview';
import { orderedSelection, toggleSelection } from '@/frontend/components/Selection';
import { useLayoutWidth } from '@/frontend/hooks/useLayoutWidth';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';

export function PaintingImageSelection({
  fileIds,
  initialId,
  onClose,
  onShare,
}: {
  fileIds: readonly string[];
  initialId?: string;
  onClose(): void;
  onShare(ids: readonly string[]): void;
}) {
  const { t } = useTranslation();
  const { bottom, left, right, top } = useSafeAreaInsets();
  const background = useThemeColor('background');
  const { backgroundColor: clearBackground } = useResolveClassNames('bg-background/0');
  const [ids] = useState(() => [...new Set(fileIds)]);
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(initialId && ids.includes(initialId) ? [initialId] : []),
  );
  const [footerHeight, setFooterHeight] = useState(0);
  const { width, onLayout } = useLayoutWidth();
  const fallbackHeaderHeight = top + mainHeaderRowHeight;
  const topInset = Math.max(
    resolveHeaderContentInset(useHeaderHeight(), fallbackHeaderHeight),
    fallbackHeaderHeight,
  );
  const size = Math.max(1, (width - 2 * layoutSpacing.pageGutter - layoutSpacing.itemGap) / 2);
  const toggle = useCallback(
    (id: string) => setSelected((current) => toggleSelection(current, id)),
    [],
  );
  useFocusedBackPress(onClose);
  usePreventRemove(true, onClose);
  return (
    <View className="absolute inset-0 z-50 bg-background">
      <RouteHeader
        title={t('sharing.selectImages')}
        selection={{ onExit: onClose, selectedCount: selected.size }}
      />
      <View className="flex-1" style={{ marginLeft: left, marginRight: right }} onLayout={onLayout}>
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
                onToggle={toggle}
                label={t('sharing.selectImage', { index: index + 1 })}
              />
            </View>
          )}
        />
      </View>
      <View
        className="absolute right-0 bottom-0 left-0 pt-7"
        onLayout={({ nativeEvent }) => setFooterHeight(nativeEvent.layout.height)}
        style={{
          paddingLeft: left + 16,
          paddingRight: right + 16,
          paddingBottom: Math.max(bottom, 12),
        }}
      >
        <EdgeScrim
          colors={[clearBackground ?? 'transparent', background, background]}
          locations={[0, 0.38, 1]}
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
        />
        <Inline gap="item">
          <Button
            onPress={() => setSelected(selected.size === ids.length ? new Set() : new Set(ids))}
            shape="pill"
            size="footer"
            variant="tonal"
          >
            {t(
              selected.size === ids.length
                ? 'common.selection.deselectAll'
                : 'common.selection.selectAll',
            )}
          </Button>
          <ContentStack size="fill">
            <Button
              disabled={!selected.size}
              onPress={() => onShare(orderedSelection(selected, ids))}
              shape="pill"
              size="footer"
            >
              {t('common.share')}
            </Button>
          </ContentStack>
        </Inline>
      </View>
    </View>
  );
}

const SelectableImage = memo(function SelectableImage({
  id,
  selected,
  size,
  onToggle,
  label,
}: {
  id: string;
  selected: boolean;
  size: number;
  onToggle(id: string): void;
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
      <View pointerEvents="none">
        <FileEntryPreview entryId={id} size={size} />
      </View>
      <View className="absolute top-3 right-3">
        <SelectionIndicator selected={selected} variant="overlay" />
      </View>
    </TactilePressable>
  );
});
