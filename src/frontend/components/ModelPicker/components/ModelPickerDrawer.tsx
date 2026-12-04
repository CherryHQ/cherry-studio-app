import BrainIcon from '@cherrystudio/app-icons/icons/brain';
import EyeIcon from '@cherrystudio/app-icons/icons/eye';
import GlobeIcon from '@cherrystudio/app-icons/icons/globe';
import WrenchIcon from '@cherrystudio/app-icons/icons/wrench';
import { ActionMenu, Button, ContentState } from '@cherrystudio/ui/components';
import { useCallback, useDeferredValue, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useCloudModelBrowser, useReturnedCloudModel } from '@/frontend/appShell/cloud';
import { EmptyIllustration } from '@/frontend/components/EmptyIllustration';
import { ModelRegistryGate } from '@/frontend/components/ModelRegistry';
import { useModelChoice } from '@/frontend/components/Policy';
import { matchesSearchKeywords, toSearchKeywords } from '@/frontend/utils/search';
import {
  CLOUD_PROVIDER_ID,
  CLOUD_PROVIDER_NAME,
  type CloudModelUse,
} from '@/shared/contracts/cloud';
import { isEnterpriseProfile } from '@/shared/data/activeProfile';
import { capabilityPolicy } from '@/shared/data/managedPolicy';

import { useModelPickerData } from '../hooks/useModelPickerData';
import { buildLocalModelPickerList } from '../utils/buildLocalModelPickerList';
import {
  MODEL_PICKER_CAPABILITY_FILTERS,
  modelPickerCapabilityFilterLabelKeys,
  matchesModelPickerCapabilityFilters,
  type ModelPickerCapabilityFilter,
} from '../utils/modelPickerBadges';
import { addCloudOffers, EMPTY_CHERRY_AI_GROUP } from '../utils/modelPickerCloudOffers';
import type { ModelPickerModelItem } from '../utils/modelPickerData';
import { isImageOnlyModel, type ModelTypeFilter } from '../utils/modelTypeFilter';
import {
  buildRecentModelPickerGroup,
  recordRecentModelSelection,
  useRecentModelIds,
} from '../utils/recentModels';
import { ModelPickerBadge as ModelBadge } from './ModelPickerBadge';
import { ModelPickerCherryAiEntry } from './ModelPickerCherryAiEntry';
import { ModelPickerFilterIcon } from './ModelPickerFilterIcon';
import { ModelPickerList } from './ModelPickerList';
import { ModelPickerSearch, ModelPickerSheet } from './ModelPickerSheet';

export type ModelPickerDrawerVariant = 'default' | 'chat' | 'usage';

type ModelPickerDrawerProps = {
  cloudUse?: CloudModelUse;
  /** Destination for resuming this model selection after community sign-in. */
  loginReturnTo?: string;
  emptyText?: string;
  isModelVisible?: (item: ModelPickerModelItem) => boolean;
  modelType: ModelTypeFilter;
  onAddProvider?: () => void;
  onClose: () => void;
  onSelect: (item: ModelPickerModelItem) => void;
  open: boolean;
  providerId?: string;
  selectedModelId: string | null;
  /**
   * Offers a multi-select mode behind a header button. While enabled, a row tap
   * toggles the model through `onSelect`; the choice applies as it changes, so the sheet
   * needs no confirm step.
   */
  multiSelect?: ModelPickerMultiSelect;
  title?: string;
  variant?: ModelPickerDrawerVariant;
};

export type ModelPickerMultiSelect = {
  enabled: boolean;
  /** Leaving the mode returns to the caller's default choice. */
  onEnabledChange: (enabled: boolean) => void;
  /** In pick order. */
  selectedModelIds: readonly string[];
  maxCount: number;
};

/** The complete model-picking interaction; callers only supply business state and actions. */
export function ModelPickerDrawer({
  cloudUse = 'agent',
  loginReturnTo,
  emptyText,
  isModelVisible,
  modelType,
  onAddProvider,
  onClose,
  onSelect,
  open,
  providerId,
  selectedModelId,
  multiSelect,
  title,
  variant = 'default',
}: ModelPickerDrawerProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [searchText, setSearchText] = useState('');
  const [selectedBadge, setSelectedBadge] = useState<ModelPickerCapabilityFilter | null>(null);
  const deferredSearchText = useDeferredValue(searchText);
  // The sheet renders through a portal at the app root, outside the screen's PolicyScope.
  const { allowedModelIds } = useModelChoice();

  const reset = useCallback(() => {
    setSearchText('');
    setSelectedBadge(null);
  }, []);

  return (
    <ModelPickerSheet
      headerAction={
        // A mode entered and left like selecting photos, not a setting the sheet keeps.
        multiSelect ? (
          <Button
            onPress={() => multiSelect.onEnabledChange(!multiSelect.enabled)}
            size="sm"
            testID="model-picker-multi-select"
            variant="ghost"
          >
            <Button.Label>
              {t(
                multiSelect.enabled
                  ? 'modelPicker.multiSelect.exit'
                  : 'modelPicker.multiSelect.label',
              )}
            </Button.Label>
          </Button>
        ) : undefined
      }
      onClose={onClose}
      onReset={reset}
      open={open}
      title={
        multiSelect?.enabled
          ? t('modelPicker.multiSelect.title', {
              max: multiSelect.maxCount,
              selected: multiSelect.selectedModelIds.length,
            })
          : (title ?? t('modelPicker.title'))
      }
    >
      {({ closeForNavigation, expand }) => (
        <ModelRegistryGate>
          <ModelPickerDrawerContent
            cloudUse={cloudUse}
            loginReturnTo={loginReturnTo}
            allowedModelIds={allowedModelIds}
            bottomInset={insets.bottom}
            deferredSearchText={deferredSearchText}
            emptyText={emptyText}
            isModelVisible={isModelVisible}
            modelType={modelType}
            onAddProvider={onAddProvider}
            onClose={closeForNavigation}
            onSelect={onSelect}
            onSearchFocus={expand}
            onSearchTextChange={setSearchText}
            open={open}
            providerId={providerId}
            searchText={searchText}
            multiSelect={multiSelect?.enabled ? multiSelect : undefined}
            selectedModelId={selectedModelId}
            selectedBadge={selectedBadge}
            setSelectedBadge={setSelectedBadge}
            variant={variant}
          />
        </ModelRegistryGate>
      )}
    </ModelPickerSheet>
  );
}

function ModelPickerDrawerContent({
  cloudUse,
  loginReturnTo,
  allowedModelIds,
  bottomInset,
  deferredSearchText,
  emptyText,
  isModelVisible,
  modelType,
  onAddProvider,
  onClose,
  onSelect,
  onSearchFocus,
  onSearchTextChange,
  open,
  providerId,
  searchText,
  selectedModelId,
  multiSelect,
  selectedBadge,
  setSelectedBadge,
  variant,
}: Pick<
  ModelPickerDrawerProps,
  | 'loginReturnTo'
  | 'cloudUse'
  | 'isModelVisible'
  | 'emptyText'
  | 'modelType'
  | 'onAddProvider'
  | 'onClose'
  | 'onSelect'
  | 'open'
  | 'providerId'
  | 'selectedModelId'
  | 'multiSelect'
  | 'variant'
> & {
  allowedModelIds: ReadonlySet<string> | null;
  bottomInset: number;
  deferredSearchText: string;
  onSearchFocus: () => void;
  onSearchTextChange: (value: string) => void;
  searchText: string;
  selectedBadge: ModelPickerCapabilityFilter | null;
  setSelectedBadge: (badge: ModelPickerCapabilityFilter | null) => void;
}) {
  const { t } = useTranslation();
  const recentModelIds = useRecentModelIds();
  const { error, groups, hasLoadedCatalog, isLoading, providers, refresh } = useModelPickerData({
    cloudUse,
    modelType,
    providerId,
    searchText: deferredSearchText,
  });
  const excludeImageOnlyModels = modelType === 'all' && variant !== 'usage';
  const typeCompatibleGroups = useMemo(
    () =>
      excludeImageOnlyModels
        ? groups.flatMap((group) => {
            const items = group.items.filter((item) => !isImageOnlyModel(item.model));
            return items.length > 0 ? [{ ...group, items }] : [];
          })
        : groups,
    [excludeImageOnlyModels, groups],
  );
  const filteredGroups = useMemo(
    () =>
      selectedBadge === null
        ? typeCompatibleGroups
        : typeCompatibleGroups.flatMap((group) => {
            const items = group.items.filter((item) =>
              matchesModelPickerCapabilityFilters(item.model, [selectedBadge], item.isCloudFree),
            );
            return items.length > 0 ? [{ ...group, items }] : [];
          }),
    [selectedBadge, typeCompatibleGroups],
  );
  const visibleGroups = useMemo(
    () =>
      isModelVisible || allowedModelIds
        ? filteredGroups.flatMap((group) => {
            const items = group.items.filter(
              (item) =>
                (allowedModelIds?.has(item.modelId) ?? true) && (isModelVisible?.(item) ?? true),
            );
            return items.length > 0 ? [{ ...group, items }] : [];
          })
        : filteredGroups,
    [allowedModelIds, filteredGroups, isModelVisible],
  );
  const hasActiveFilters = selectedBadge !== null;
  const hasConditions = deferredSearchText.trim().length > 0 || hasActiveFilters;
  const showBadges = variant !== 'default';
  const canOfferCherryAi =
    variant !== 'usage' &&
    !isEnterpriseProfile() &&
    allowedModelIds === null &&
    !isModelVisible &&
    modelType !== 'image' &&
    providers.some((provider) => provider.id === CLOUD_PROVIDER_ID);
  const {
    state: cloudState,
    accountState,
    offers,
    press,
    refresh: refreshCloud,
    signInAgain,
  } = useCloudModelBrowser(canOfferCherryAi && open, cloudUse);
  const returnTo = loginReturnTo ?? '/';
  const resumeAfterLogin = variant === 'chat' && Boolean(loginReturnTo);
  const pressCloudOffer = useCallback(
    (id: string) => {
      press(id, returnTo, onClose, resumeAfterLogin);
    },
    [onClose, press, resumeAfterLogin, returnTo],
  );
  const amdName = t('cloud.amd.title');
  const keywords = useMemo(() => toSearchKeywords(deferredSearchText), [deferredSearchText]);
  const displayGroups = useMemo(
    () =>
      canOfferCherryAi
        ? addCloudOffers(
            visibleGroups,
            offers,
            keywords,
            selectedBadge,
            amdName,
            excludeImageOnlyModels,
          )
        : visibleGroups,
    [
      amdName,
      canOfferCherryAi,
      excludeImageOnlyModels,
      keywords,
      offers,
      selectedBadge,
      visibleGroups,
    ],
  );
  const handleSelectModel = useCallback(
    (item: ModelPickerModelItem) => {
      if (variant !== 'usage') {
        recordRecentModelSelection(item.modelId, selectedModelId);
      }
      onSelect(item);
    },
    [onSelect, selectedModelId, variant],
  );
  useReturnedCloudModel({
    pathname: '/',
    destination: returnTo,
    enabled: resumeAfterLogin && open && hasLoadedCatalog,
    state: cloudState,
    account: accountState,
    resume: (id) => {
      const item = visibleGroups
        .flatMap((group) => group.items)
        .find((item) => item.model.providerId === CLOUD_PROVIDER_ID && item.model.modelId === id);
      const offer = offers.get(id);
      if (offer && !offer.reason && !item && canOfferCherryAi) return undefined;
      return () => {
        if (item && canOfferCherryAi && offer && !offer.reason) handleSelectModel(item);
        else if (canOfferCherryAi) pressCloudOffer(id);
      };
    },
  });
  const showCherryAiEntry =
    variant === 'chat' &&
    canOfferCherryAi &&
    hasLoadedCatalog &&
    !hasActiveFilters &&
    !displayGroups.some((group) => group.provider.id === CLOUD_PROVIDER_ID) &&
    matchesSearchKeywords(keywords, [CLOUD_PROVIDER_NAME, amdName]);
  const showCloudEntry =
    showCherryAiEntry ||
    (canOfferCherryAi && (cloudState.phase === 'error' || cloudState.guestCatalog === 'error'));
  const cherryAiEntry = useMemo(
    () =>
      showCloudEntry ? (
        <ModelPickerCherryAiEntry
          state={cloudState}
          restoring={accountState.isRestoringSession}
          onRetry={
            cloudState.accountIssue === 'reauth_required'
              ? () => {
                  onClose();
                  signInAgain(returnTo);
                }
              : refreshCloud
          }
        />
      ) : undefined,
    [
      accountState.isRestoringSession,
      cloudState,
      refreshCloud,
      showCloudEntry,
      onClose,
      returnTo,
      signInAgain,
    ],
  );
  const recentGroup = useMemo(
    () =>
      !hasConditions && variant !== 'usage'
        ? buildRecentModelPickerGroup(displayGroups, recentModelIds, t('modelPicker.recent'))
        : null,
    [displayGroups, hasConditions, recentModelIds, t, variant],
  );
  const listGroups = useMemo(() => {
    const providerGroups = showCherryAiEntry
      ? [EMPTY_CHERRY_AI_GROUP, ...displayGroups]
      : displayGroups;
    return recentGroup ? [recentGroup, ...providerGroups] : providerGroups;
  }, [displayGroups, recentGroup, showCherryAiEntry]);
  const picker = useMemo(
    () =>
      buildLocalModelPickerList(listGroups, {
        onSelect: handleSelectModel,
        onCloudOffer: canOfferCherryAi ? pressCloudOffer : undefined,
        cloudHeader: cherryAiEntry,
        showBadges,
        t,
      }),
    [
      canOfferCherryAi,
      cherryAiEntry,
      handleSelectModel,
      listGroups,
      pressCloudOffer,
      showBadges,
      t,
    ],
  );
  const waitingForCatalog = isLoading || (!hasLoadedCatalog && !error);
  const emptyAction =
    // Enterprise providers come from the organization and cannot be added here.
    hasConditions
      ? {
          label: t('modelPicker.clearConditions'),
          onPress: () => {
            onSearchTextChange('');
            setSelectedBadge(null);
          },
          variant: 'text' as const,
        }
      : onAddProvider &&
          allowedModelIds === null &&
          capabilityPolicy('providerSettings').canEdit('providerSettings')
        ? {
            label: t('modelPicker.addProvider'),
            onPress: onAddProvider,
            variant: 'default' as const,
          }
        : undefined;
  const filterIcon =
    selectedBadge === 'vision' ? (
      <EyeIcon className="text-tag-blue-foreground" />
    ) : selectedBadge === 'reasoning' ? (
      <BrainIcon className="text-tag-amber-foreground" />
    ) : selectedBadge === 'functionCalling' ? (
      <WrenchIcon className="text-foreground" />
    ) : selectedBadge === 'webSearch' ? (
      <GlobeIcon className="text-tag-blue-foreground" />
    ) : selectedBadge === 'free' ? (
      <ModelBadge badge="free" testIDPrefix="model-picker-filter-badge" />
    ) : (
      <ModelPickerFilterIcon />
    );

  return (
    <View className="min-h-0 flex-1">
      <ModelPickerSearch value={searchText} onChange={onSearchTextChange} onFocus={onSearchFocus}>
        {showBadges ? (
          <ActionMenu
            items={[
              {
                checked: selectedBadge === null,
                id: 'all',
                label: t('settings.provider.models.purpose.all'),
                onPress: () => setSelectedBadge(null),
              },
              ...MODEL_PICKER_CAPABILITY_FILTERS.map((badge) => ({
                checked: selectedBadge === badge,
                id: badge,
                label: t(modelPickerCapabilityFilterLabelKeys[badge]),
                onPress: () => setSelectedBadge(badge),
              })),
            ]}
          >
            <Button
              accessibilityLabel={t('common.filter')}
              accessibilityState={{ selected: hasActiveFilters }}
              accessibilityValue={
                selectedBadge
                  ? { text: t(modelPickerCapabilityFilterLabelKeys[selectedBadge]) }
                  : undefined
              }
              icon={filterIcon}
              testID="model-picker-filter"
              variant="ghost"
            />
          </ActionMenu>
        ) : null}
      </ModelPickerSearch>
      <View className="min-h-0 flex-1">
        {!waitingForCatalog && error && picker.listItems.length === 0 ? (
          <View className="flex-1 justify-center px-6 py-8">
            <ContentState.Error
              primaryAction={{ children: t('common.retry'), onPress: () => void refresh() }}
              title={t('settings.provider.models.syncRecovery.failed')}
            />
          </View>
        ) : (
          <ModelPickerList
            bottomInset={bottomInset}
            emptyAction={emptyAction}
            emptyIcon={
              hasLoadedCatalog ? (
                <EmptyIllustration
                  scene={hasConditions || groups.length > 0 ? 'search' : 'connection'}
                  size="panel"
                />
              ) : undefined
            }
            emptyText={
              hasConditions
                ? t('settings.provider.models.search.empty')
                : (emptyText ?? t('modelPicker.empty'))
            }
            isLoading={waitingForCatalog}
            isOpen={open}
            {...picker}
            loadingText={t('settings.provider.models.loading')}
            maxSelectedCount={multiSelect?.maxCount}
            selectedModelIds={multiSelect?.selectedModelIds}
            selectedModelId={selectedModelId}
          />
        )}
      </View>
    </View>
  );
}
