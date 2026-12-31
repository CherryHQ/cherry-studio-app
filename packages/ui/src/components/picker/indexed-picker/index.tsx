import { LegendList, type LegendListProps, type LegendListRef } from '@legendapp/list/react-native';
import { useIsInsideBottomSheet } from '@ui/components/bottom-sheet/sheet-presentation-context';
import { IndexRail, type IndexRailProps } from '@ui/components/index-rail';
import { ProgressiveBlur } from '@ui/components/progressive-blur';
import { SelectionIndicator } from '@ui/components/selection-indicator';
import { ContentStack } from '@ui/layout/content-stack';
import { layoutSpacing } from '@ui/layout/spacing';
import { cn } from '@ui/utils/cn';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { PickerInset } from '../picker-inset';

type Target = { key: string; label: string; listIndex: number };

type Rail<A extends Target> = Omit<
  IndexRailProps<A>,
  'activeIndex' | 'bottomInset' | 'onNavigate'
> & {
  anchorIndexByListIndex: readonly number[];
  itemCount: number;
};

type IndexedProps<T, A extends Target> = Pick<
  LegendListProps<T>,
  'getItemType' | 'extraData' | 'keyExtractor' | 'onEndReached' | 'ListFooterComponent' | 'testID'
> & {
  data: readonly T[];
  renderItem: NonNullable<LegendListProps<T>['renderItem']>;
  rail: Rail<A>;
  density: 'default' | 'compact';
  bottomInset: number;
  isOpen: boolean;
  selectedIndex: number;
  empty: ReactNode;
};

// A typical sheet shows about ten choices before scrolling.
const minimumRailItems = 12;

function List<T, A extends Target>({
  isOpen,
  selectedIndex,
  bottomInset,
  density,
  empty,
  rail,
  testID,
  ...props
}: IndexedProps<T, A>) {
  const { anchors, anchorIndexByListIndex, itemCount, ...railProps } = rail;
  const isInsideBottomSheet = useIsInsideBottomSheet();
  const showIndex = itemCount >= minimumRailItems && anchors.length > 1;
  const listRef = useRef<LegendListRef>(null);
  const navigationFrameRef = useRef<number | null>(null);
  const pendingNavigationIndexRef = useRef<number | null>(null);
  const hasScrolledToSelectedRef = useRef(false);
  const [activeAnchorKey, setActiveAnchorKey] = useState<string | null>(null);

  const activeIndex = Math.max(
    0,
    anchors.findIndex((anchor) => anchor.key === activeAnchorKey),
  );
  // A change of filters or manual scroll must not re-center the current selection.
  useEffect(() => {
    if (!isOpen) {
      hasScrolledToSelectedRef.current = false;
      return;
    }

    if (hasScrolledToSelectedRef.current || selectedIndex < 0) {
      return;
    }

    hasScrolledToSelectedRef.current = true;
    if (selectedIndex <= 2) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      void listRef.current?.scrollToIndex({
        animated: false,
        index: selectedIndex,
        viewPosition: 0.35,
      });
    });

    return () => cancelAnimationFrame(frame);
  }, [isOpen, selectedIndex]);
  useEffect(
    () => () => {
      if (navigationFrameRef.current !== null) {
        cancelAnimationFrame(navigationFrameRef.current);
      }
    },
    [],
  );
  const handleFirstVisibleItemChanged = useCallback(
    ({ index }: { index: number }) => {
      const anchorIndex = listRef.current?.getState().isAtEnd
        ? anchorIndexByListIndex[anchorIndexByListIndex.length - 1]
        : anchorIndexByListIndex[index];
      const anchor = anchorIndex === undefined ? undefined : anchors[anchorIndex];
      if (anchor) {
        setActiveAnchorKey((current) => (current === anchor.key ? current : anchor.key));
      }
    },
    [anchorIndexByListIndex, anchors],
  );
  const handleFastScrollNavigate = useCallback(
    (anchorIndex: number) => {
      const anchor = anchors[anchorIndex];
      if (!anchor) {
        return;
      }

      setActiveAnchorKey(anchor.key);
      pendingNavigationIndexRef.current = anchor.listIndex;
      if (navigationFrameRef.current !== null) {
        return;
      }

      navigationFrameRef.current = requestAnimationFrame(() => {
        navigationFrameRef.current = null;
        const listIndex = pendingNavigationIndexRef.current;
        pendingNavigationIndexRef.current = null;
        if (listIndex !== null) {
          void listRef.current?.scrollToIndex({
            animated: false,
            index: listIndex,
            viewPosition: 0,
          });
        }
      });
    },
    [anchors],
  );
  const listContentContainerStyle = useMemo(
    () => ({ paddingBottom: bottomInset + layoutSpacing.listBottomPadding }),
    [bottomInset],
  );

  if (!props.data.length) return empty;
  return (
    <ContentStack size="fill" testID={testID}>
      <ProgressiveBlur.Scope>
        <PickerInset value={showIndex ? IndexRail.width + layoutSpacing.compactGap : undefined}>
          <ProgressiveBlur.Target
            className={isInsideBottomSheet ? 'bg-background dark:bg-popover' : 'bg-background'}
            style={styles.list}
          >
            {isInsideBottomSheet ? (
              <View className="absolute inset-0 dark:bg-secondary" pointerEvents="none" />
            ) : null}
            <LegendList<T>
              {...props}
              ref={listRef}
              contentContainerStyle={listContentContainerStyle}
              drawDistance={320}
              estimatedItemSize={density === 'compact' ? 44 : 60}
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
              maintainVisibleContentPosition={false}
              nestedScrollEnabled
              onFirstVisibleItemChanged={showIndex ? handleFirstVisibleItemChanged : undefined}
              recycleItems
              showsVerticalScrollIndicator={false}
              style={styles.list}
            />
          </ProgressiveBlur.Target>
        </PickerInset>
        {showIndex ? (
          <IndexRail
            {...railProps}
            activeIndex={activeIndex}
            anchors={anchors}
            bottomInset={bottomInset}
            onNavigate={handleFastScrollNavigate}
          />
        ) : null}
      </ProgressiveBlur.Scope>
    </ContentStack>
  );
}

function Empty({
  children,
  contentInset,
}: {
  children: ReactNode;
  contentInset: 'default' | 'none';
}) {
  return (
    <View
      className={cn(
        'flex-1 items-center justify-center gap-2 py-8',
        contentInset === 'default' && 'px-6',
      )}
    >
      {children}
    </View>
  );
}
function Footer({ children }: { children: ReactNode }) {
  return <View className="items-center px-5 py-4">{children}</View>;
}
function Indicator({ recyclingKey, selected }: { recyclingKey: string; selected: boolean }) {
  return <SelectionIndicator className="size-5" recyclingKey={recyclingKey} selected={selected} />;
}

const styles = StyleSheet.create({ list: { flex: 1 } });
export const IndexedPicker = Object.assign(List, { Empty, Footer, Indicator });
