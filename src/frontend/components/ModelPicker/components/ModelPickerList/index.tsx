import {
  Button,
  ContentState,
  Typography,
  Picker,
  IndexedPicker,
} from '@cherrystudio/ui/components';
import { type LegendListRenderItemProps } from '@legendapp/list/react-native';
import { Fragment, memo, type ReactElement, type ReactNode, useCallback, useMemo } from 'react';

import { ModelAvatar, ProviderAvatar } from '@/frontend/components/Avatar';
import { useI18n } from '@/frontend/i18n';

import { modelPickerBadgeLabelKeys } from '../../utils/modelPickerBadges';
import {
  buildModelPickerFastScrollNavigation,
  type ModelPickerFastScrollAnchor,
} from '../../utils/modelPickerFastScroll';
import type { ModelPickerListItem, ModelPickerOption } from '../../utils/modelPickerListItems';
import { ModelPickerBadge } from '../ModelPickerBadge';

type ModelPickerDensity = 'default' | 'compact';

type ModelPickerListProps = {
  bottomInset?: number;
  disabled?: boolean;
  /** The containing surface can own the gutter when embedding the list. */
  contentInset?: 'default' | 'none';
  density?: ModelPickerDensity;
  emptyAction?: { label: string; onPress: () => void; variant?: 'default' | 'secondary' | 'link' };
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
  const { t } = useI18n();
  const fastScrollNavigation = useMemo(
    () => buildModelPickerFastScrollNavigation(listItems),
    [listItems],
  );
  const { anchorIndexByListIndex, anchors: fastScrollAnchors, modelCount } = fastScrollNavigation;
  const selectedRowIndex = useMemo(() => {
    if (!selectedModelId) {
      return -1;
    }

    return listItems.findIndex(
      (item) => item.type === 'model' && item.selectionId === selectedModelId,
    );
  }, [listItems, selectedModelId]);
  const listExtraData = useMemo<ModelPickerListExtraData>(
    () => ({
      disabled,
      contentInset,
      density,
      selectedModelId,
      selectedModelIds,
      isFull: (selectedModelIds?.length ?? 0) >= maxSelectedCount,
    }),
    [contentInset, density, disabled, maxSelectedCount, selectedModelId, selectedModelIds],
  );
  const renderItem = useCallback(
    ({ extraData, item }: LegendListRenderItemProps<ModelPickerListItem>) => {
      if (item.type === 'groupHeader') {
        return (
          <Picker.Group
            contentInset={extraData.contentInset}
            isFirstGroup={item.isFirstGroup}
            title={item.title}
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

  return (
    <IndexedPicker
      testID="model-picker-list"
      bottomInset={bottomInset}
      isOpen={isOpen}
      selectedIndex={selectedRowIndex}
      density={density}
      data={listItems}
      extraData={listExtraData}
      getItemType={getItemType}
      keyExtractor={keyExtractor}
      onEndReached={onEndReached}
      renderItem={renderItem}
      empty={
        <IndexedPicker.Empty contentInset={contentInset}>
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
        </IndexedPicker.Empty>
      }
      ListFooterComponent={
        footer ??
        (modelCount === 0 &&
        emptyButton &&
        listItems.some((item) => item.type === 'groupHeader' && item.content) ? (
          <IndexedPicker.Footer>{emptyButton}</IndexedPicker.Footer>
        ) : undefined)
      }
      rail={{
        anchors: fastScrollAnchors,
        anchorIndexByListIndex,
        itemCount: modelCount,
        accessibilityLabel: t('modelPicker.fastScroll'),
        accessibilityHint: t('modelPicker.fastScrollHint'),
        accessibilityValueText: (anchor) => `${anchor.label}, ${t('modelPicker.providerMarker')}`,
        renderIcon: renderProviderIcon,
        testID: 'model-picker-fast-scroller',
        scrollTestID: 'model-picker-provider-scroll',
        previewTestID: 'model-picker-provider-preview',
      }}
    />
  );
}

function renderProviderIcon({ provider }: ModelPickerFastScrollAnchor, size: number) {
  return (
    <ProviderAvatar
      avatarUri={provider.avatarUri}
      builtinOnly={provider.builtinOnly}
      logoKey={provider.logoKey}
      presetProviderId={provider.presetProviderId}
      providerId={provider.id}
      providerName={provider.name}
      shape="rounded"
      size={size}
    />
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
}: {
  contentInset: 'default' | 'none';
  density: ModelPickerDensity;
  isDisabled: boolean;
  isSelected: boolean;
  item: ModelPickerOption;
  multiple: boolean;
  onPressRow(key: string): void;
}) {
  const { t } = useI18n();
  const freeBadges = item.badges?.filter((badge) => badge === 'free') ?? [];
  const capabilityBadges = item.badges?.filter((badge) => badge !== 'free') ?? [];
  const accessibilityLabel = [
    item.name,
    item.description,
    ...freeBadges.map((badge) => t(modelPickerBadgeLabelKeys[badge])),
    item.tag?.label,
    ...capabilityBadges.map((badge) => t(modelPickerBadgeLabelKeys[badge])),
  ]
    .filter(Boolean)
    .join(', ');
  const badgeItems: ReactNode[] = [
    ...freeBadges.map((badge) => <ModelPickerBadge badge={badge} key={badge} variant="icon" />),
    ...(item.tag ? [<Fragment key="tag">{item.tag.content}</Fragment>] : []),
    ...capabilityBadges.map((badge) => (
      <ModelPickerBadge badge={badge} key={badge} variant="icon" />
    )),
  ];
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
      badges={badgeItems.length ? badgeItems : null}
      indicator={<IndexedPicker.Indicator recyclingKey={item.key} selected={isSelected} />}
    />
  );
});
