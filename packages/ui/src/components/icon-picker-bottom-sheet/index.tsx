import { LegendList } from '@legendapp/list/react-native';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type LayoutChangeEvent, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  buildIconPickerGridRows,
  DEFAULT_ICON_PICKER_COLUMNS,
  type IconGridRow,
  resolveIconPickerColumns,
} from '../../utils/icon-grid';
import { BottomSheet, type BottomSheetSize } from '../bottom-sheet';
import { ContentState } from '../content-state';
import { SearchField } from '../search-field';
import type { IconPickerBottomSheetProps, IconPickerItem } from './icon-picker-bottom-sheet.types';
import { filterIconPickerSections, normalizeIconPickerSections } from './icon-picker-filter';
import { IconPickerGridRow } from './icon-picker-grid-row';

type IconPickerGridRowItem<TValue extends string> = IconGridRow<IconPickerItem<TValue>>;

const DEFAULT_ICON_SIZE = 44;
const ROW_ESTIMATED_HEIGHT = 82;
const HORIZONTAL_GUTTER = 32;

type IconPickerListExtraData<TValue extends string> = {
  columns: number;
  iconSize: number;
  selectedValue: TValue | null;
  testID?: string;
};

const keyExtractor = <TValue extends string>(item: IconPickerGridRowItem<TValue>) => item.id;
const getItemType = <TValue extends string>(item: IconPickerGridRowItem<TValue>) => item.kind;

/**
 * Controlled single-choice icon grid sheet. Callers supply icon items/sections
 * and renderers; this component owns responsive columns, search, and dismissal.
 */
export function IconPickerBottomSheet<TValue extends string = string>({
  headerAction,
  iconSize = DEFAULT_ICON_SIZE,
  items,
  onClose,
  onClosed,
  onSelect,
  open,
  search,
  sections,
  selectedValue,
  size = 'medium',
  testID,
  title,
}: IconPickerBottomSheetProps<TValue>) {
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const [sheetSize, setSheetSize] = useState<BottomSheetSize>(size);
  const [columns, setColumns] = useState(DEFAULT_ICON_PICKER_COLUMNS);

  const normalizedSections = useMemo(
    () => normalizeIconPickerSections(items, sections),
    [items, sections],
  );
  const filteredSections = useMemo(
    () => (search ? filterIconPickerSections(normalizedSections, query) : normalizedSections),
    [normalizedSections, query, search],
  );
  const rows = useMemo(
    () => buildIconPickerGridRows(filteredSections, columns),
    [columns, filteredSections],
  );

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const innerWidth = event.nativeEvent.layout.width - HORIZONTAL_GUTTER;
    const nextColumns = resolveIconPickerColumns(innerWidth);
    setColumns((current) => (current === nextColumns ? current : nextColumns));
  }, []);

  const handleClosed = useCallback(() => {
    setQuery('');
    setSheetSize(size);
    onClosed?.();
  }, [onClosed, size]);

  const handlersRef = useRef({ onClose, onSelect });
  useLayoutEffect(() => {
    handlersRef.current = { onClose, onSelect };
  }, [onClose, onSelect]);

  const handlePressItem = useCallback((value: TValue, selected: boolean) => {
    if (!selected) {
      handlersRef.current.onSelect(value);
    }
    handlersRef.current.onClose();
  }, []);

  const extraData = useMemo<IconPickerListExtraData<TValue>>(
    () => ({ columns, iconSize, selectedValue, testID }),
    [columns, iconSize, selectedValue, testID],
  );

  const renderRow = useCallback(
    ({ item }: { item: IconPickerGridRowItem<TValue> }) => {
      if (item.kind === 'header') {
        return (
          <View className="pt-3 pb-2">
            <Text className="font-medium text-muted-foreground text-sm">{item.title}</Text>
          </View>
        );
      }
      return (
        <IconPickerGridRow
          columns={columns}
          iconSize={iconSize}
          items={item.items}
          onPressItem={handlePressItem}
          selectedValue={selectedValue}
          testID={testID}
        />
      );
    },
    [columns, handlePressItem, iconSize, selectedValue, testID],
  );

  const content = (
    <View className="min-h-0 flex-1" onLayout={handleLayout}>
      {search ? (
        <View className="px-5 pt-0.5 pb-3">
          <SearchField
            accessibilityLabel={search.accessibilityLabel ?? search.placeholder}
            clearAccessibilityLabel={search.clearAccessibilityLabel}
            onChangeText={setQuery}
            onClear={() => setQuery('')}
            onFocus={() => setSheetSize('full')}
            placeholder={search.placeholder}
            testID={testID ? `${testID}-search` : undefined}
            value={query}
            variant="subtle"
          />
        </View>
      ) : null}
      {rows.length > 0 ? (
        <LegendList
          contentContainerStyle={{
            paddingBottom: search ? Math.max(insets.bottom, 16) : 16,
            paddingHorizontal: 16,
            paddingTop: search ? 4 : 8,
          }}
          data={rows}
          estimatedItemSize={ROW_ESTIMATED_HEIGHT}
          extraData={extraData}
          getItemType={getItemType}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          keyExtractor={keyExtractor}
          recycleItems
          renderItem={renderRow}
          showsVerticalScrollIndicator={false}
          style={styles.list}
          testID={testID ? `${testID}-list` : undefined}
        />
      ) : search ? (
        <View className="flex-1 justify-center px-6 pb-8">
          <ContentState.Empty
            description={search.emptyDescription}
            testID={testID ? `${testID}-empty` : undefined}
            title={search.emptyTitle}
          />
        </View>
      ) : null}
    </View>
  );

  if (search) {
    return (
      <BottomSheet
        avoidKeyboard
        bodyInset="none"
        headerAction={headerAction}
        onClose={onClose}
        onClosed={handleClosed}
        onSizeChange={setSheetSize}
        open={open}
        size={sheetSize}
        sizes={[size === 'full' ? 'large' : size, 'full']}
        testID={testID}
        title={title}
      >
        {content}
      </BottomSheet>
    );
  }

  return (
    <BottomSheet
      headerAction={headerAction}
      onClose={onClose}
      onClosed={handleClosed}
      open={open}
      size={size}
      testID={testID}
      title={title}
    >
      {content}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  list: {
    flex: 1,
  },
});

export type {
  IconPickerBottomSheetProps,
  IconPickerItem,
  IconPickerSearchConfig,
  IconPickerSection,
} from './icon-picker-bottom-sheet.types';
