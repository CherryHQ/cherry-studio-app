import { Button, Typography, CompactList } from '@cherrystudio/ui/components';
import { type LegendListRenderItemProps } from '@legendapp/list/react-native';
import { memo, useCallback, useDeferredValue, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { areAllSelected } from '@/frontend/components/Selection';
import type { Model, UniqueModelId } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';

import { ProviderModelPurposeTabs } from '../../../models/components/ProviderModelPurposeTabs';
import { ProviderModelRow } from '../../../models/components/ProviderModelRow';
import { useProtectedProviderModelIds } from '../../../models/hooks/useProtectedProviderModelIds';
import {
  getDuplicateModelNames,
  getProviderModelIdDisplay,
  type ProviderModelIdDisplay,
} from '../../../models/utils/providerModelIdentifier';
import {
  buildProviderModelPullListItems,
  filterProviderModelPullPreview,
  getRemovableModelIds,
  type ProviderModelPullListItem,
  type ProviderModelPullPreview,
  type ProviderModelPullSectionKey,
} from '../../../models/utils/providerModelPullPreview';
import {
  filterProviderModelsByPurpose,
  getEffectiveProviderModelPurpose,
  getProviderModelPurposeCounts,
  hasMultipleProviderModelPurposes,
  type ProviderModelPurpose,
} from '../../../models/utils/providerModelPurpose';

type PullSectionMap<T> = Record<ProviderModelPullSectionKey, T>;

type PullListExtraData = {
  duplicateModelNames: ReadonlySet<string>;
  protectedIds: ReadonlySet<UniqueModelId>;
  isApplying: boolean;
  onToggleAll: (ids: readonly UniqueModelId[]) => void;
  onToggleModel: (id: UniqueModelId) => void;
  provider: Provider | undefined;
  sectionCounts: PullSectionMap<number>;
  sectionIds: PullSectionMap<readonly UniqueModelId[]>;
  sectionSelectedAll: PullSectionMap<boolean>;
  selectedIds: ReadonlySet<UniqueModelId>;
};

export function ProviderModelPullPreviewContent({
  isApplying,
  preview,
  provider,
  searchText,
  selectedIds,
  toggleAll,
  toggleModel,
}: {
  isApplying: boolean;
  preview: ProviderModelPullPreview;
  provider: Provider | undefined;
  searchText: string;
  selectedIds: ReadonlySet<UniqueModelId>;
  toggleAll: (ids: readonly UniqueModelId[]) => void;
  toggleModel: (id: UniqueModelId) => void;
}) {
  const { t } = useTranslation();
  const protectedIds = useProtectedProviderModelIds();
  const deferredSearchText = useDeferredValue(searchText);
  const [modelPurpose, setModelPurpose] = useState<ProviderModelPurpose>('all');
  const missingCount = preview.missing.length;
  const previewModels = useMemo(() => [...preview.added, ...preview.missing], [preview]);
  const duplicateModelNames = useMemo(() => getDuplicateModelNames(previewModels), [previewModels]);
  const modelPurposeCounts = useMemo(
    () => getProviderModelPurposeCounts(previewModels),
    [previewModels],
  );
  const effectiveModelPurpose = getEffectiveProviderModelPurpose(modelPurpose, modelPurposeCounts);
  const showsModelPurposeTabs = hasMultipleProviderModelPurposes(modelPurposeCounts);
  const searchedPreview = useMemo(
    () => filterProviderModelPullPreview(preview, deferredSearchText),
    [deferredSearchText, preview],
  );
  const displayedPreview = useMemo(
    () => ({
      added: filterProviderModelsByPurpose(searchedPreview.added, effectiveModelPurpose),
      missing: filterProviderModelsByPurpose(searchedPreview.missing, effectiveModelPurpose),
    }),
    [effectiveModelPurpose, searchedPreview],
  );
  const visibleSections = useMemo<ProviderModelPullSectionKey[]>(
    () => (missingCount > 0 ? ['added', 'missing'] : ['added']),
    [missingCount],
  );
  const listItems = useMemo(
    () => buildProviderModelPullListItems(displayedPreview, visibleSections),
    [displayedPreview, visibleSections],
  );
  // Held here rather than rebuilt inside the section header: `extraData` turns
  // over on every tick, so a header that mapped its whole section per render
  // paid that walk once per tap, per section, for as long as the list was open.
  const sectionIds = useMemo<PullSectionMap<readonly UniqueModelId[]>>(
    () => ({
      added: displayedPreview.added.map((model) => model.id),
      missing: getRemovableModelIds(displayedPreview.missing, protectedIds),
    }),
    [displayedPreview, protectedIds],
  );
  const sectionSelectedAll = useMemo<PullSectionMap<boolean>>(
    () => ({
      added: areAllSelected(selectedIds, sectionIds.added),
      missing: areAllSelected(selectedIds, sectionIds.missing),
    }),
    [sectionIds, selectedIds],
  );
  const listExtraData = useMemo<PullListExtraData>(
    () => ({
      duplicateModelNames,
      protectedIds,
      isApplying,
      onToggleAll: toggleAll,
      onToggleModel: toggleModel,
      provider,
      sectionCounts: {
        added: displayedPreview.added.length,
        missing: displayedPreview.missing.length,
      },
      sectionIds,
      sectionSelectedAll,
      selectedIds,
    }),
    [
      displayedPreview,
      duplicateModelNames,
      isApplying,
      protectedIds,
      provider,
      sectionIds,
      sectionSelectedAll,
      selectedIds,
      toggleAll,
      toggleModel,
    ],
  );
  const isSearchEmpty = displayedPreview.added.length + displayedPreview.missing.length === 0;
  const purposeTabs = showsModelPurposeTabs ? (
    <ProviderModelPurposeTabs onChange={setModelPurpose} value={effectiveModelPurpose} />
  ) : null;
  const listHeader = purposeTabs ? (
    <CompactList.Filters preview>{purposeTabs}</CompactList.Filters>
  ) : null;

  return (
    <CompactList.Preview
      data={listItems}
      extraData={listExtraData}
      getItemType={getPullListItemType}
      keyExtractor={pullListKeyExtractor}
      ListFooterComponent={
        isSearchEmpty ? (
          <CompactList.Empty>{t('settings.provider.models.search.empty')}</CompactList.Empty>
        ) : null
      }
      ListHeaderComponent={listHeader}
      renderItem={renderPullListItem}
    />
  );
}

function pullListKeyExtractor(item: ProviderModelPullListItem) {
  return item.key;
}

function getPullListItemType(item: ProviderModelPullListItem) {
  // A section header is shorter than a model row, so the virtualizer sizes the
  // two separately.
  return item.type;
}

function renderPullListItem({
  extraData,
  item,
}: LegendListRenderItemProps<ProviderModelPullListItem>) {
  const listData = extraData as PullListExtraData;

  if (item.type === 'section') {
    return (
      <PullSectionHeader
        count={listData.sectionCounts[item.section]}
        ids={listData.sectionIds[item.section]}
        isApplying={listData.isApplying}
        isFirstSection={item.isFirstSection}
        isSelected={listData.sectionSelectedAll[item.section]}
        onToggleAll={listData.onToggleAll}
        section={item.section}
      />
    );
  }

  return (
    <PullModelRow
      isApplying={listData.isApplying}
      isProtected={item.section === 'missing' && listData.protectedIds.has(item.model.id)}
      isSelected={listData.selectedIds.has(item.model.id)}
      model={item.model}
      modelIdDisplay={getProviderModelIdDisplay(item.model, listData.duplicateModelNames)}
      provider={listData.provider}
      section={item.section}
      onToggleModel={listData.onToggleModel}
    />
  );
}

/**
 * Memoized on the section's own state, so ticking one row leaves both headers
 * alone unless that tick was the one that completed or broke a section.
 *
 * The two sections pull in opposite directions — one adds models, the other
 * drops them — so each owns its own select-all while the toolbar reports only
 * the total selection and commit action.
 */
const PullSectionHeader = memo(function PullSectionHeader({
  count,
  ids,
  isApplying,
  isFirstSection,
  isSelected,
  onToggleAll,
  section,
}: {
  count: number;
  ids: readonly UniqueModelId[];
  isApplying: boolean;
  isFirstSection: boolean;
  isSelected: boolean;
  onToggleAll: (ids: readonly UniqueModelId[]) => void;
  section: ProviderModelPullSectionKey;
}) {
  const { t } = useTranslation();
  const handleActionPress = useCallback(() => onToggleAll(ids), [ids, onToggleAll]);
  const actionLabel = t(isSelected ? 'common.selection.deselectAll' : 'common.selection.selectAll');

  return (
    <CompactList.GroupLabel
      first={isFirstSection}
      count={count}
      label={t(
        section === 'added'
          ? 'settings.provider.models.pullAddedSection'
          : 'settings.provider.models.pullMissingSection',
      )}
      action={
        <Button
          accessibilityLabel={actionLabel}
          disabled={isApplying || ids.length === 0}
          size="xs"
          variant="ghost"
          onPress={handleActionPress}
        >
          <Button.Label>{actionLabel}</Button.Label>
        </Button>
      }
    />
  );
});

const PullModelRow = memo(function PullModelRow({
  isApplying,
  isProtected,
  isSelected,
  model,
  modelIdDisplay,
  onToggleModel,
  provider,
  section,
}: {
  isApplying: boolean;
  isProtected: boolean;
  isSelected: boolean;
  model: Model;
  modelIdDisplay: ProviderModelIdDisplay;
  onToggleModel: (id: UniqueModelId) => void;
  provider: Provider | undefined;
  section: ProviderModelPullSectionKey;
}) {
  const { t } = useTranslation();
  const handleToggle = useCallback(() => {
    onToggleModel(model.id);
  }, [model.id, onToggleModel]);

  return (
    <ProviderModelRow
      model={model}
      modelIdDisplay={modelIdDisplay}
      provider={provider}
      selection={{
        isDisabled: isApplying || isProtected,
        isSelected: isSelected && !isProtected,
        onToggle: handleToggle,
      }}
      // Absence from this response is only a proposed removal, not proof of retirement.
      tone={section === 'missing' && !isProtected ? 'struck' : 'default'}
      variant="synchronization"
    >
      {isProtected ? (
        <Typography.Caption tone="subtle">
          {t('settings.provider.models.management.defaultProtected')}
        </Typography.Caption>
      ) : null}
    </ProviderModelRow>
  );
});
