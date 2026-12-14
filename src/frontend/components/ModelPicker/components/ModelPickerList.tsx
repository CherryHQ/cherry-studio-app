import {
  Button,
  ContentState,
  SelectionIndicator,
  Typography,
  Picker,
  IndexRail,
} from '@cherrystudio/ui/components';
import { layoutSpacing, ContentStack } from '@cherrystudio/ui/layout';
import { BlurTargetView } from '@cherrystudio/ui/materials';
import { cn } from '@cherrystudio/ui/utils';
import {
  LegendList,
  type LegendListRef,
  type LegendListRenderItemProps,
} from '@legendapp/list/react-native';
import {
  memo,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View, type ViewInstance } from 'react-native';

import { ModelAvatar, ProviderAvatar } from '@/frontend/components/Avatar';

import { modelPickerBadgeLabelKeys } from '../utils/modelPickerBadges';
import {
  buildModelPickerFastScrollNavigation,
  MIN_MODEL_PICKER_FAST_SCROLL_MODEL_COUNT,
} from '../utils/modelPickerFastScroll';
import type { ModelPickerListItem, ModelPickerOption } from '../utils/modelPickerListItems';
import { ModelPickerBadge } from './ModelPickerBadge';

const modelPickerEstimatedItemSize = 60;
type ModelPickerDensity = 'default' | 'compact';

type ModelPickerListProps = {
  bottomInset?: number;
  disabled?: boolean;
  /** The containing surface can own the gutter when embedding the list. */
  contentInset?: 'default' | 'none';
  density?: ModelPickerDensity;
  emptyAction?: { label: string; onPress: () => void; variant?: 'default' | 'secondary' | 'text' };
  emptyIcon?: ReactNode;
  emptyText?: string;
  isLoading?: boolean;
  /** Whether the picker is on screen; it scrolls to the selection once per showing. */
  isOpen?: boolean;
  loadingText?: string;
  onPressRow(key: string): void;
  selectedModelId: string | null;
  /** Present in multi-select mode: every chosen model shows a selection mark. */
  selectedModelIds?: readonly string[];
  /** Unchosen rows are disabled once this many models are chosen. */
  maxSelectedCount?: number;
  footer?: ReactElement;
  onEndReached?: () => void;
  listItems: readonly ModelPickerListItem[];
};

type ModelPickerListExtraData = {
  disabled: boolean;
  contentInset: 'default' | 'none';
  density: ModelPickerDensity;
  selectedModelId: string | null;
  selectedModelIds?: readonly string[];
  isFull: boolean;
  trailingInset: number | undefined;
};

/** Provider-grouped model rows shared by the picker sheet and inline setup. */
export function ModelPickerList({
  bottomInset = 0,
  disabled = false,
  contentInset = 'default',
  density = 'default',
  emptyAction,
  emptyIcon,
  emptyText,
  isLoading = false,
  isOpen = false,
  listItems,
  loadingText,
  footer,
  onEndReached,
  onPressRow,
  selectedModelId,
  selectedModelIds,
  maxSelectedCount = Infinity,
}: ModelPickerListProps) {
  const { t } = useTranslation();
  const listRef = useRef<LegendListRef>(null);
  const blurTarget = useRef<ViewInstance>(null);
  const navigationFrameRef = useRef<number | null>(null);
  const pendingNavigationIndexRef = useRef<number | null>(null);
  const hasScrolledToSelectedRef = useRef(false);
  const [activeAnchorKey, setActiveAnchorKey] = useState<string | null>(null);
  const fastScrollNavigation = useMemo(
    () => buildModelPickerFastScrollNavigation(listItems),
    [listItems],
  );
  const { anchorIndexByListIndex, anchors: fastScrollAnchors, modelCount } = fastScrollNavigation;
  const isFastScrollerVisible =
    modelCount >= MIN_MODEL_PICKER_FAST_SCROLL_MODEL_COUNT && fastScrollAnchors.length > 1;
  const storedActiveAnchorIndex = fastScrollAnchors.findIndex(
    (anchor) => anchor.key === activeAnchorKey,
  );
  const activeAnchorIndex = storedActiveAnchorIndex >= 0 ? storedActiveAnchorIndex : 0;
  const selectedRowIndex = useMemo(() => {
    if (!selectedModelId) {
      return -1;
    }

    return listItems.findIndex(
      (item) => item.type === 'model' && item.selectionId === selectedModelId,
    );
  }, [listItems, selectedModelId]);
  // Scroll to the selected model once per open. Guarding on a ref (rather than
  // re-running whenever the list changes) keeps filtering or manual scrolling
  // from yanking the user back to the selected row.
  useEffect(() => {
    if (!isOpen) {
      hasScrolledToSelectedRef.current = false;
      return;
    }

    if (hasScrolledToSelectedRef.current || selectedRowIndex < 0) {
      return;
    }

    hasScrolledToSelectedRef.current = true;
    const frame = requestAnimationFrame(() => {
      listRef.current?.scrollToIndex({
        animated: false,
        index: selectedRowIndex,
        viewPosition: 0.35,
      });
    });

    return () => cancelAnimationFrame(frame);
  }, [isOpen, selectedRowIndex]);
  useEffect(
    () => () => {
      if (navigationFrameRef.current !== null) {
        cancelAnimationFrame(navigationFrameRef.current);
      }
    },
    [],
  );
  const listExtraData = useMemo<ModelPickerListExtraData>(
    () => ({
      disabled,
      contentInset,
      density,
      selectedModelId,
      selectedModelIds,
      isFull: (selectedModelIds?.length ?? 0) >= maxSelectedCount,
      trailingInset: isFastScrollerVisible ? IndexRail.width + layoutSpacing.compactGap : undefined,
    }),
    [
      contentInset,
      density,
      disabled,
      isFastScrollerVisible,
      maxSelectedCount,
      selectedModelId,
      selectedModelIds,
    ],
  );
  const renderItem = useCallback(
    ({ extraData, item }: LegendListRenderItemProps<ModelPickerListItem>) => {
      if (item.type === 'groupHeader') {
        return (
          <Picker.Group
            contentInset={extraData.contentInset}
            isFirstGroup={item.isFirstGroup}
            title={item.title}
            trailingInset={extraData.trailingInset}
          >
            {item.content}
          </Picker.Group>
        );
      }

      const selectionId = item.selectionId;
      const multiple = selectionId !== undefined && extraData.selectedModelIds !== undefined;
      const isSelected =
        selectionId !== undefined &&
        (extraData.selectedModelIds
          ? extraData.selectedModelIds.includes(selectionId)
          : extraData.selectedModelId === selectionId);
      return (
        <ModelPickerRow
          contentInset={extraData.contentInset}
          density={extraData.density}
          isDisabled={
            extraData.disabled ||
            Boolean(item.disabled) ||
            (multiple && extraData.isFull && !isSelected)
          }
          isSelected={isSelected}
          item={item}
          multiple={multiple}
          onPressRow={onPressRow}
          trailingInset={extraData.trailingInset}
        />
      );
    },
    [onPressRow],
  );
  const keyExtractor = useCallback((item: ModelPickerListItem) => item.key, []);
  const getItemType = useCallback(
    (item: ModelPickerListItem) =>
      item.type === 'groupHeader' && item.content ? 'groupHeaderWithContent' : item.type,
    [],
  );
  const handleFirstVisibleItemChanged = useCallback(
    ({ index }: { index: number }) => {
      const anchorIndex = listRef.current?.getState().isAtEnd
        ? anchorIndexByListIndex[anchorIndexByListIndex.length - 1]
        : anchorIndexByListIndex[index];
      const anchor = anchorIndex === undefined ? undefined : fastScrollAnchors[anchorIndex];
      if (anchor) {
        setActiveAnchorKey((current) => (current === anchor.key ? current : anchor.key));
      }
    },
    [anchorIndexByListIndex, fastScrollAnchors],
  );
  const handleFastScrollNavigate = useCallback(
    (anchorIndex: number) => {
      const anchor = fastScrollAnchors[anchorIndex];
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
    [fastScrollAnchors],
  );
  const listContentContainerStyle = useMemo(
    () => ({ paddingBottom: bottomInset + layoutSpacing.listBottomPadding }),
    [bottomInset],
  );
  const emptyButton =
    !isLoading && emptyAction ? (
      <Button
        disabled={disabled}
        onPress={emptyAction.onPress}
        size="sm"
        variant={emptyAction.variant ?? 'secondary'}
      >
        {emptyAction.label}
      </Button>
    ) : null;

  if (listItems.length === 0) {
    return (
      <View
        className={cn(
          'flex-1 items-center justify-center gap-2 py-8',
          contentInset === 'default' && 'px-6',
        )}
      >
        {isLoading ? (
          <Typography.Description align="center">{loadingText}</Typography.Description>
        ) : (
          <ContentState.Empty
            description={emptyIcon ? undefined : emptyText}
            icon={emptyIcon}
            title={emptyIcon ? emptyText : undefined}
          />
        )}
        {emptyButton}
      </View>
    );
  }

  return (
    <ContentStack size="fill" testID="model-picker-list">
      <BlurTargetView ref={blurTarget} style={styles.list}>
        <LegendList<ModelPickerListItem>
          ref={listRef}
          contentContainerStyle={listContentContainerStyle}
          data={listItems}
          drawDistance={320}
          estimatedItemSize={density === 'compact' ? 44 : modelPickerEstimatedItemSize}
          extraData={listExtraData}
          getItemType={getItemType}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          keyExtractor={keyExtractor}
          onEndReached={onEndReached}
          ListFooterComponent={
            footer ??
            (modelCount === 0 &&
            emptyButton &&
            listItems.some((item) => item.type === 'groupHeader' && item.content) ? (
              <View className="items-center px-5 py-4">{emptyButton}</View>
            ) : undefined)
          }
          maintainVisibleContentPosition={false}
          nestedScrollEnabled
          onFirstVisibleItemChanged={
            isFastScrollerVisible ? handleFirstVisibleItemChanged : undefined
          }
          recycleItems
          renderItem={renderItem}
          showsVerticalScrollIndicator={false}
          style={styles.list}
        />
      </BlurTargetView>
      {isFastScrollerVisible ? (
        <IndexRail
          accessibilityLabel={t('modelPicker.fastScroll')}
          accessibilityHint={t('modelPicker.fastScrollHint')}
          accessibilityValueText={(anchor) => `${anchor.label}, ${t('modelPicker.providerMarker')}`}
          renderIcon={({ provider }, size) => (
            <ProviderAvatar
              builtinOnly={provider.builtinOnly}
              logoKey={provider.logoKey}
              presetProviderId={provider.presetProviderId}
              providerId={provider.id}
              providerName={provider.name}
              shape="rounded"
              size={size}
            />
          )}
          testID="model-picker-fast-scroller"
          scrollTestID="model-picker-provider-scroll"
          previewTestID="model-picker-provider-preview"
          activeIndex={activeAnchorIndex}
          anchors={fastScrollAnchors}
          blurTarget={blurTarget}
          bottomInset={bottomInset}
          onNavigate={handleFastScrollNavigate}
        />
      ) : null}
    </ContentStack>
  );
}

const ModelPickerRow = memo(function ModelPickerRow({
  contentInset,
  density,
  isDisabled,
  isSelected,
  item,
  multiple,
  onPressRow,
  trailingInset,
}: {
  contentInset: 'default' | 'none';
  density: ModelPickerDensity;
  isDisabled: boolean;
  isSelected: boolean;
  item: ModelPickerOption;
  multiple: boolean;
  onPressRow(key: string): void;
  /** The list owns clearance for its floating navigation. */
  trailingInset: number | undefined;
}) {
  const { t } = useTranslation();
  const accessibilityLabel = [
    item.name,
    item.description,
    ...(item.badges?.map((badge) => t(modelPickerBadgeLabelKeys[badge])) ?? []),
    item.trailing?.label,
  ]
    .filter(Boolean)
    .join(', ');
  const avatar = item.avatar;
  return (
    <Picker.Result
      accessibilityLabel={accessibilityLabel}
      contentInset={contentInset}
      density={density}
      disabled={isDisabled}
      selected={isSelected}
      multiple={multiple}
      onPress={() => onPressRow(item.key)}
      trailingInset={trailingInset}
      label={item.name}
      description={item.description}
      expandDescription={item.disabled}
      renderIcon={
        avatar
          ? (size) => (
              <ModelAvatar
                {...avatar}
                artwork={density === 'compact' ? 'brand' : 'model'}
                size={size}
              />
            )
          : undefined
      }
      badges={
        item.badges?.length
          ? item.badges.map((badge) => (
              <ModelPickerBadge badge={badge} key={badge} variant="icon" />
            ))
          : null
      }
      trailing={item.trailing ? <>{item.trailing.content}</> : undefined}
      indicator={
        <SelectionIndicator className="size-5" recyclingKey={item.key} selected={isSelected} />
      }
    />
  );
});

const styles = StyleSheet.create({
  list: {
    flex: 1,
  },
});
