import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import { Button, type MenuItem, Sortable, Glyph, CompactList } from '@cherrystudio/ui/components';
import { type LegendListRenderItemProps } from '@legendapp/list/react-native';
import { useRouter } from 'expo-router';
import { type ReactElement, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { destinations } from '@/frontend/appShell/navigation/destinations';
import { useListBottomInset } from '@/frontend/components/Selection';
import { reorderLocally } from '@/frontend/data/utils/reorder';
import type { Model } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';

import type { useProviderModelManagement } from '../hooks/useProviderModelManagement';
import { getProviderModelEndpointLabelKey } from '../utils/providerModelAdd';
import {
  getProviderModelEndpointState,
  shouldShowProviderModelEndpointPicker,
} from '../utils/providerModelEndpoint';
import {
  getDuplicateModelNames,
  getProviderModelIdDisplay,
  type ProviderModelIdDisplay,
} from '../utils/providerModelIdentifier';
import {
  buildProviderModelListItems,
  type ProviderModelListItem,
} from '../utils/providerModelListItems';
import { filterProviderModelsByPurpose } from '../utils/providerModelPurpose';
import { ProviderModelRow } from './ProviderModelRow';

export type ProviderModelListContentProps = {
  canReorder?: boolean;
  groupByPurpose: boolean;
  supportedModelIds?: ReadonlySet<string>;
  management?: ReturnType<typeof useProviderModelManagement>;
  ListEmptyComponent?: ReactElement;
  isEndpointSelectionDisabled?: boolean;
  /** Draws the list inside one locked group: an organization supplies these models. */
  locked?: boolean;
  models: readonly Model[];
  onEndpointPress?: (model: Model) => void;
  onReorderModels?: (newItems: readonly Model[]) => Promise<boolean>;
  provider: Provider | undefined;
  updatingModelId?: string;
};

type ModelSortablePosition = {
  groupId: string;
  groupIndex: number;
  groupSize: number;
};

type ModelSortableGroup = {
  groupId: string;
  itemIds: string[];
  models: Model[];
};

type ProviderModelListExtraData = {
  canReorder: boolean;
  duplicateModelNames: ReadonlySet<string>;
  supportedModelIds?: ReadonlySet<string>;
  management?: ReturnType<typeof useProviderModelManagement>;
  isEndpointSelectionDisabled: boolean;
  modelPositionById: ReadonlyMap<string, ModelSortablePosition>;
  onEndpointPress?: (model: Model) => void;
  onReorderGroup: (groupId: string, fromIndex: number, toIndex: number) => void;
  provider: Provider | undefined;
  updatingModelId?: string;
};

export function ProviderModelListContent({
  canReorder = false,
  groupByPurpose,
  management,
  supportedModelIds,
  isEndpointSelectionDisabled = false,
  ListEmptyComponent,
  locked = false,
  models,
  onEndpointPress,
  onReorderModels,
  provider,
  updatingModelId,
}: ProviderModelListContentProps) {
  const { t } = useTranslation();
  const bottomInset = useListBottomInset();
  const duplicateModelNames = useMemo(() => getDuplicateModelNames(models), [models]);
  const listItems = useMemo(
    () => buildProviderModelListItems(models, groupByPurpose),
    [groupByPurpose, models],
  );
  const { groupById, modelPositionById, sortableGroups } = useMemo(() => {
    const groups: ModelSortableGroup[] = [];
    const byId = new Map<string, Model[]>();
    const positions = new Map<string, ModelSortablePosition>();

    if (groupByPurpose) {
      for (const purpose of ['chat', 'painting'] as const) {
        const purposeModels = filterProviderModelsByPurpose(models, purpose);
        if (purposeModels.length === 0) continue;
        groups.push({
          groupId: purpose,
          itemIds: purposeModels.map((model) => model.id),
          models: purposeModels,
        });
      }
    } else if (models.length > 0) {
      groups.push({
        groupId: 'models',
        itemIds: models.map((model) => model.id),
        models: [...models],
      });
    }

    for (const group of groups) {
      byId.set(group.groupId, group.models);
      const groupSize = group.models.length;
      group.models.forEach((model, groupIndex) => {
        positions.set(model.id, { groupId: group.groupId, groupIndex, groupSize });
      });
    }

    return { groupById: byId, modelPositionById: positions, sortableGroups: groups };
  }, [groupByPurpose, models]);

  const handleReorderGroup = useCallback(
    (groupId: string, fromIndex: number, toIndex: number) => {
      if (!canReorder || !onReorderModels) return;
      const groupModels = groupById.get(groupId);
      if (!groupModels) return;
      void onReorderModels(reorderLocally(groupModels, fromIndex, toIndex));
    },
    [canReorder, groupById, onReorderModels],
  );

  const extraData = useMemo<ProviderModelListExtraData>(
    () => ({
      canReorder,
      duplicateModelNames,
      management,
      supportedModelIds,
      isEndpointSelectionDisabled,
      modelPositionById,
      onEndpointPress,
      onReorderGroup: handleReorderGroup,
      provider,
      updatingModelId,
    }),
    [
      canReorder,
      duplicateModelNames,
      supportedModelIds,
      management,
      isEndpointSelectionDisabled,
      modelPositionById,
      onEndpointPress,
      handleReorderGroup,
      provider,
      updatingModelId,
    ],
  );
  const renderListItem = useCallback(
    ({ extraData: itemExtraData, item }: LegendListRenderItemProps<ProviderModelListItem>) => {
      if (item.type === 'section') {
        return (
          <CompactList.GroupLabel
            first={item.isFirstSection}
            label={t(
              item.purpose === 'chat'
                ? 'settings.provider.models.section.chat'
                : 'settings.provider.models.section.painting',
            )}
            count={item.count}
          />
        );
      }

      const itemProvider = itemExtraData.provider;
      const rawEndpointButton =
        itemProvider &&
        itemExtraData.onEndpointPress &&
        shouldShowProviderModelEndpointPicker({ model: item.model, provider: itemProvider }) ? (
          <ProviderModelEndpointButton
            disabled={
              itemExtraData.isEndpointSelectionDisabled || Boolean(itemExtraData.updatingModelId)
            }
            model={item.model}
            onPress={itemExtraData.onEndpointPress}
            provider={itemProvider}
          />
        ) : null;
      const endpointButton = rawEndpointButton ? (
        <Sortable.Exclusion>{rawEndpointButton}</Sortable.Exclusion>
      ) : null;

      const modelIdDisplay = getProviderModelIdDisplay(
        item.model,
        itemExtraData.duplicateModelNames,
      );

      if (itemExtraData.management) {
        const position = itemExtraData.modelPositionById.get(item.model.id) ?? {
          groupId: 'models',
          groupIndex: 0,
          groupSize: 1,
        };
        return (
          <ManagedModelRow
            canReorder={itemExtraData.canReorder}
            endpointButton={endpointButton}
            isDeleting={itemExtraData.management.isDeleting}
            isSelected={itemExtraData.management.selectedIds.has(item.model.id)}
            isSelecting={itemExtraData.management.isSelecting}
            model={item.model}
            modelIdDisplay={modelIdDisplay}
            onDelete={itemExtraData.management.requestDelete}
            onMoveToTop={() =>
              itemExtraData.onReorderGroup(position.groupId, position.groupIndex, 0)
            }
            onSelect={itemExtraData.management.beginSelection}
            onToggle={itemExtraData.management.toggleModel}
            position={position}
            provider={itemProvider}
            statusLabel={
              !item.model.isEnabled
                ? t('settings.provider.models.management.disabled')
                : itemExtraData.supportedModelIds &&
                    !itemExtraData.supportedModelIds.has(item.model.id)
                  ? t('settings.provider.models.management.unsupported')
                  : undefined
            }
          />
        );
      }
      return (
        <DetailModelRow model={item.model} modelIdDisplay={modelIdDisplay} provider={itemProvider}>
          {rawEndpointButton}
        </DetailModelRow>
      );
    },
    [t],
  );
  const lastIndex = listItems.length - 1;
  const renderItem = useCallback(
    (props: LegendListRenderItemProps<ProviderModelListItem>) =>
      locked ? (
        <CompactList.Locked first={props.index === 0} last={props.index === lastIndex}>
          {renderListItem(props)}
        </CompactList.Locked>
      ) : (
        renderListItem(props)
      ),
    [lastIndex, locked, renderListItem],
  );

  return (
    <CompactList
      bottomInset={bottomInset}
      data={listItems}
      ordering={canReorder ? { groups: sortableGroups, onReorder: handleReorderGroup } : undefined}
      extraData={extraData}
      getItemType={getProviderModelListItemType}
      keyExtractor={providerModelListKeyExtractor}
      ListEmptyComponent={ListEmptyComponent}
      renderItem={renderItem}
    />
  );
}

/** A row without management actions still opens the model's details. */
function DetailModelRow({
  children,
  model,
  modelIdDisplay,
  provider,
}: {
  children: ReactElement | null;
  model: Model;
  modelIdDisplay: ProviderModelIdDisplay;
  provider: Provider | undefined;
}) {
  const router = useRouter();
  return (
    <ProviderModelRow
      model={model}
      modelIdDisplay={modelIdDisplay}
      provider={provider}
      variant="management"
      onPress={() => openModelDetails(router, model)}
    >
      {children}
    </ProviderModelRow>
  );
}

function openModelDetails(router: ReturnType<typeof useRouter>, model: Model) {
  router.push(destinations.provider.model({ providerId: model.providerId, modelId: model.id }));
}

function ManagedModelRow({
  canReorder,
  model,
  modelIdDisplay,
  position,
  provider,
  isSelecting,
  isDeleting,
  isSelected,
  onMoveToTop,
  onSelect,
  onDelete,
  onToggle,
  statusLabel,
  endpointButton,
}: {
  canReorder: boolean;
  model: Model;
  modelIdDisplay: ProviderModelIdDisplay;
  position: ModelSortablePosition;
  provider: Provider | undefined;
  isSelecting: boolean;
  isDeleting: boolean;
  isSelected: boolean;
  onMoveToTop: () => void;
  onSelect: ReturnType<typeof useProviderModelManagement>['beginSelection'];
  onDelete: ReturnType<typeof useProviderModelManagement>['requestDelete'];
  onToggle: ReturnType<typeof useProviderModelManagement>['toggleModel'];
  statusLabel?: string;
  endpointButton: ReactElement | null;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const openModel = () => openModelDetails(router, model);
  const canMove = canReorder && !isDeleting && position.groupSize > 1;
  const items: readonly MenuItem[] = [
    {
      id: 'detail',
      label: t('settings.provider.models.management.details'),
      onPress: () => openModel(),
    },
    ...(canMove && position.groupIndex > 0
      ? [
          {
            id: 'move-to-top',
            label: t('common.moveToTop'),
            onPress: onMoveToTop,
          },
        ]
      : []),
    {
      id: 'select',
      label: t('settings.provider.models.management.select'),
      onPress: () => onSelect(model),
    },
    {
      id: 'delete',
      label: t('common.delete'),
      destructive: true,
      onPress: () => onDelete([model]),
    },
  ];
  if (isSelecting) {
    return (
      <ProviderModelRow
        model={model}
        modelIdDisplay={modelIdDisplay}
        provider={provider}
        variant="management"
        statusLabel={statusLabel}
        selection={{
          isDisabled: isDeleting,
          isSelected,
          onToggle: () => onToggle(model.id),
        }}
      />
    );
  }
  return (
    <CompactList.Item
      accessibilityLabels={{
        moveDown: t('common.moveDown', { name: model.name }),
        moveToTop: t('common.moveToTop'),
        moveUp: t('common.moveUp', { name: model.name }),
      }}
      disabled={isDeleting}
      groupId={position.groupId}
      groupSize={position.groupSize}
      id={model.id}
      index={position.groupIndex}
      menuItems={isDeleting ? [] : items}
      movable={canMove}
    >
      <ProviderModelRow
        model={model}
        modelIdDisplay={modelIdDisplay}
        provider={provider}
        variant="management"
        statusLabel={statusLabel}
        disabled={isDeleting}
        onPress={() => openModel()}
      >
        {endpointButton}
      </ProviderModelRow>
    </CompactList.Item>
  );
}

function ProviderModelEndpointButton({
  disabled,
  model,
  onPress,
  provider,
}: {
  disabled: boolean;
  model: Model;
  onPress: (model: Model) => void;
  provider: Provider;
}) {
  const { t } = useTranslation();
  const endpointState = getProviderModelEndpointState(provider, model);
  const endpointLabel =
    (endpointState.kind === 'default' || endpointState.kind === 'explicit') &&
    endpointState.endpointType
      ? t(getProviderModelEndpointLabelKey(endpointState.endpointType))
      : undefined;
  const label =
    endpointState.kind === 'default'
      ? t('settings.provider.models.endpoint.defaultLabel', { endpoint: endpointLabel })
      : endpointState.kind === 'explicit'
        ? endpointLabel
        : t(
            endpointState.kind === 'unsupported'
              ? 'settings.provider.models.endpoint.unsupported'
              : 'settings.provider.models.endpoint.unavailable',
          );
  const handlePress = useCallback(() => onPress(model), [model, onPress]);

  return (
    <Button
      accessibilityLabel={t('settings.provider.models.endpoint.changeAccessibility', {
        model: model.name,
      })}
      disabled={disabled}
      onPress={handlePress}
      size="inline"
      variant="ghost"
    >
      <Button.Label numberOfLines={1}>{label}</Button.Label>
      <Glyph icon={ChevronDownIcon} tone="muted" />
    </Button>
  );
}

function providerModelListKeyExtractor(item: ProviderModelListItem) {
  return item.key;
}

function getProviderModelListItemType(item: ProviderModelListItem) {
  return item.type;
}
