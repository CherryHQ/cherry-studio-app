import ClockIcon from '@cherrystudio/app-icons/icons/clock';
import FaceSlightlySmilingIcon from '@cherrystudio/app-icons/icons/face-slightly-smiling';
import FlagIcon from '@cherrystudio/app-icons/icons/flag';
import HashIcon from '@cherrystudio/app-icons/icons/hash';
import LightbulbIcon from '@cherrystudio/app-icons/icons/lightbulb';
import PawPrintIcon from '@cherrystudio/app-icons/icons/paw-print';
import PlaneIcon from '@cherrystudio/app-icons/icons/plane';
import TrophyIcon from '@cherrystudio/app-icons/icons/trophy';
import UtensilsIcon from '@cherrystudio/app-icons/icons/utensils';
import { LegendList, type LegendListRef } from '@legendapp/list/react-native';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, type ScrollViewInstance, StyleSheet, Text, View } from 'react-native';

import { haptics } from '../../haptics';
import { useLayoutWidth } from '../../layout/use-layout-width';
import { useLiveReducedMotion } from '../../motion-preferences';
import { cn } from '../../utils/cn';
import {
  buildIconPickerGridRows,
  type IconGridRow,
  resolveIconPickerColumns,
} from '../../utils/icon-grid';
import { useCommittedCallback } from '../../utils/use-committed-callback';
import { useResetScrollOnChange } from '../../utils/use-reset-scroll-on-change';
import { ContentState } from '../content-state';
import { IconGridTile } from '../icon-grid-tile';
import { SearchField } from '../search-field';
import { TactilePressable } from '../tactile-pressable';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';

const CATEGORY_ICONS = {
  recent: ClockIcon,
  smileys: FaceSlightlySmilingIcon,
  animals: PawPrintIcon,
  food: UtensilsIcon,
  travel: PlaneIcon,
  activities: TrophyIcon,
  objects: LightbulbIcon,
  symbols: HashIcon,
  flags: FlagIcon,
};

const CELL_SIZE = 48;
const TAB_SIZE = 44;

export type EmojiCategory = keyof typeof CATEGORY_ICONS;
export type EmojiGridItem = { value: string; label: string };
type EmojiSection = { id: EmojiCategory; title: string; items: readonly EmojiGridItem[] };
type EmojiRow = IconGridRow<EmojiGridItem, EmojiCategory | 'results'>;

export type EmojiGridProps = {
  sections: readonly EmojiSection[];
  selectedValue?: string | null;
  query: string;
  onChangeQuery: (query: string) => void;
  onSelect: (emoji: string) => void;
  searchLabel: string;
  clearLabel: string;
  emptyTitle: string;
  testID?: string;
};

const keyExtractor = (row: EmojiRow) => row.id;
const getItemType = (row: EmojiRow) => row.kind;
const getFixedItemSize = (row: EmojiRow) => (row.kind === 'row' ? CELL_SIZE : undefined);

const EmojiGridRow = memo(function EmojiGridRow({
  columns,
  items,
  onSelect,
  selectedValue,
  testID,
}: Pick<EmojiGridProps, 'onSelect' | 'selectedValue' | 'testID'> & {
  columns: number;
  items: readonly EmojiGridItem[];
}) {
  return (
    <View className="flex-row" style={styles.row}>
      {Array.from({ length: columns }, (_, column) => {
        const item = items[column];
        if (!item) return <View className="flex-1" key={`slot-${column}`} />;
        const selected = item.value === selectedValue;
        return (
          <IconGridTile
            accessibilityLabel={item.label}
            className="min-w-0 flex-1 items-center justify-center"
            key={`slot-${column}`}
            onPressItem={onSelect}
            selected={selected}
            testID={testID}
            value={item.value}
          >
            <View className="size-11 items-center justify-center">
              {selected ? (
                <View className="absolute inset-0 rounded-xl border-2 border-border-selected bg-secondary" />
              ) : null}
              <Text allowFontScaling={false} numberOfLines={1} style={styles.glyph}>
                {item.value}
              </Text>
            </View>
          </IconGridTile>
        );
      })}
    </View>
  );
});

function CategoryBar({
  active,
  onNavigate,
  sections,
  testID,
  width,
}: {
  active: EmojiCategory;
  onNavigate: (id: EmojiCategory) => void;
  sections: readonly EmojiSection[];
  testID?: string;
  width: number;
}) {
  const scrollRef = useRef<ScrollViewInstance>(null);
  const reducedMotion = useLiveReducedMotion();
  const activeIndex = sections.findIndex(({ id }) => id === active);
  useEffect(() => {
    if (width > 0 && width < TAB_SIZE * sections.length) {
      scrollRef.current?.scrollTo({
        animated: !reducedMotion,
        x: Math.min(
          TAB_SIZE * sections.length - width,
          Math.max(0, (activeIndex + 0.5) * TAB_SIZE - width / 2),
        ),
      });
    }
  }, [activeIndex, reducedMotion, sections.length, width]);

  return (
    <ScrollView
      ref={scrollRef}
      horizontal
      className="h-11 grow-0 shrink-0"
      contentContainerClassName="grow"
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
    >
      {sections.map(({ id, title }) => (
        <TactilePressable
          key={id}
          accessibilityLabel={title}
          accessibilityRole="tab"
          accessibilityState={{ selected: active === id }}
          className="flex-1 items-center justify-center"
          contentClassName={cn(
            'size-9 items-center justify-center',
            active === id && 'rounded-full bg-primary/10',
          )}
          onPress={() => onNavigate(id)}
          style={styles.tab}
          testID={testID ? `${testID}-category-${id}` : undefined}
        >
          <Glyph
            icon={CATEGORY_ICONS[id]}
            size="control"
            tone={active === id ? 'primary' : 'muted'}
          />
        </TactilePressable>
      ))}
    </ScrollView>
  );
}

/** A bounded, searchable native emoji grid. The host supplies localized results and selection. */
export function EmojiGrid({
  sections,
  selectedValue,
  query,
  onChangeQuery,
  onSelect,
  searchLabel,
  clearLabel,
  emptyTitle,
  testID,
}: EmojiGridProps) {
  const { onLayout, width } = useLayoutWidth();
  const columns = resolveIconPickerColumns(width, CELL_SIZE, 0);
  const isSearching = query.trim().length > 0;
  const [active, setActive] = useState<EmojiCategory>();
  const listRef = useResetScrollOnChange<LegendListRef>(query.trim());
  const rows = useMemo<EmojiRow[]>(
    () =>
      isSearching
        ? buildIconPickerGridRows(
            [{ id: 'results' as const, items: sections.flatMap((section) => section.items) }],
            columns,
          )
        : buildIconPickerGridRows(sections, columns),
    [columns, isSearching, sections],
  );
  const select = useCommittedCallback((emoji: string) => onSelect(emoji));
  const handleFirstVisible = useCallback(({ item }: { item: EmojiRow }) => {
    if (item.sectionId !== 'results') setActive(item.sectionId);
  }, []);
  const navigate = useCallback(
    (id: EmojiCategory) => {
      const index = rows.findIndex((row) => row.sectionId === id);
      if (index < 0) return;
      haptics.selection();
      setActive(id);
      // LegendList rounds scroll offsets to whole points. Land just inside the header's
      // top padding so a fractional edge of the previous row cannot reclaim the category.
      void listRef.current?.scrollToIndex({
        index,
        animated: false,
        viewOffset: -1,
        viewPosition: 0,
      });
    },
    [listRef, rows],
  );
  const extraData = useMemo(
    () => ({ columns, selectedValue, testID }),
    [columns, selectedValue, testID],
  );
  const renderRow = useCallback(
    ({ item }: { item: EmojiRow }) =>
      item.kind === 'header' ? (
        <View className="px-2 pt-3 pb-1">
          <Typography.Compact accessibilityRole="header" emphasis="medium" tone="muted">
            {item.title}
          </Typography.Compact>
        </View>
      ) : (
        <EmojiGridRow
          columns={extraData.columns}
          selectedValue={extraData.selectedValue}
          items={item.items}
          onSelect={select}
          testID={testID && item.sectionId === 'recent' ? `${testID}-recent` : testID}
        />
      ),
    [extraData, select, testID],
  );

  return (
    <View className="min-h-0 flex-1 gap-2 px-3" testID={testID}>
      <View className="px-1">
        <SearchField
          accessibilityLabel={searchLabel}
          clearAccessibilityLabel={clearLabel}
          onChangeText={(next) => {
            if (next.trim()) setActive(undefined);
            onChangeQuery(next);
          }}
          placeholder={searchLabel}
          testID={testID ? `${testID}-search` : undefined}
          value={query}
          variant="subtle"
        />
      </View>
      <View className="min-h-0 flex-1" onLayout={onLayout}>
        {!isSearching && sections[0] ? (
          <CategoryBar
            active={active ?? sections[0].id}
            onNavigate={navigate}
            sections={sections}
            testID={testID}
            width={width}
          />
        ) : null}
        {rows.length ? (
          <LegendList
            ref={listRef}
            contentContainerStyle={styles.content}
            data={rows}
            estimatedItemSize={CELL_SIZE}
            extraData={extraData}
            getFixedItemSize={getFixedItemSize}
            getItemType={getItemType}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            keyExtractor={keyExtractor}
            maintainVisibleContentPosition={false}
            nestedScrollEnabled
            onFirstVisibleItemChanged={isSearching ? undefined : handleFirstVisible}
            recycleItems
            renderItem={renderRow}
            showsVerticalScrollIndicator={false}
            style={styles.list}
            testID={testID ? `${testID}-list` : undefined}
          />
        ) : (
          <View className="flex-1 justify-center px-4">
            <ContentState.Empty
              accessibilityLiveRegion="polite"
              title={emptyTitle}
              testID={testID ? `${testID}-empty` : undefined}
            />
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1 },
  content: { paddingBottom: 16 },
  row: { height: CELL_SIZE },
  glyph: { fontSize: 30, includeFontPadding: false, lineHeight: 38 },
  tab: { height: TAB_SIZE, minWidth: TAB_SIZE },
});
