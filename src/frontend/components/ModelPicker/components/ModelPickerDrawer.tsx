import EyeIcon from '@cherrystudio/app-icons/icons/eye';
import ListChecksIcon from '@cherrystudio/app-icons/icons/list-checks';
import SlidersHorizontalTwoIcon from '@cherrystudio/app-icons/icons/sliders-horizontal-two';
import {
  ActionMenu,
  Button,
  ContentState,
  EmptyIllustration,
  Glyph,
} from '@cherrystudio/ui/components';
import { ContentStack, StateRegion } from '@cherrystudio/ui/layout';
import { useCallback, useDeferredValue, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, Platform } from 'react-native';

import { useCloudModelBrowser, useReturnedCloudModel } from '@/frontend/appShell/cloud';
import { canShowCloudUpgradeEntries } from '@/frontend/appShell/cloud/billingChannel';
import { selectCloudPaidModelPlanNames } from '@/frontend/appShell/cloud/cloudSubscriptionSummary';
import { openSubscriptionSheet } from '@/frontend/appShell/cloud/subscriptionSheetStore';
import { SearchRow } from '@/frontend/components/InlineSearch/SearchRow';
import { ModelRegistryGate } from '@/frontend/components/ModelRegistry';
import { useModelChoice } from '@/frontend/components/Policy';
import { matchesSearchKeywords, toSearchKeywords } from '@/frontend/utils/search';
import {
  CLOUD_PROVIDER_ID,
  CLOUD_PROVIDER_NAME,
  getAvailableCloudSubscriptionModelIds,
  type CloudModelUse,
} from '@/shared/contracts/cloud';
import { isEnterpriseProfile } from '@/shared/data/activeProfile';
import { capabilityPolicy } from '@/shared/data/managedPolicy';

import { useModelPickerData } from '../hooks/useModelPickerData';
import { buildLocalModelPickerList } from '../utils/buildLocalModelPickerList';
import {
  MODEL_PICKER_BADGES,
  modelPickerBadgeLabelKeys,
  matchesModelPickerBadges,
  type ModelPickerBadge,
} from '../utils/modelPickerBadges';
import { addCloudOffers, EMPTY_CHERRY_AI_GROUP } from '../utils/modelPickerCloudOffers';
import type { ModelPickerModelItem } from '../utils/modelPickerData';
import type { ModelTypeFilter } from '../utils/modelTypeFilter';
import { ModelPickerBadge as ModelBadge } from './ModelPickerBadge';
import { ModelPickerCherryAiEntry } from './ModelPickerCherryAiEntry';
import { ModelPickerList } from './ModelPickerList';
import { ModelPickerSheet } from './ModelPickerSheet';

export type ModelPickerDrawerVariant = 'default' | 'chat' | 'usage';

type ModelPickerDrawerProps = {
  cloudUse?: CloudModelUse;
  /** Only offer usable paid models covered by the current account. */
  cloudSubscriptionOnly?: boolean;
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
   * Offers a multi-select toggle beside the search capsule. While enabled, a row tap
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
  cloudSubscriptionOnly = false,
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
  const [searchText, setSearchText] = useState('');
  const [selectedBadge, setSelectedBadge] = useState<ModelPickerBadge | null>(null);
  const deferredSearchText = useDeferredValue(searchText);
  // The sheet renders through a portal at the app root, outside the screen's PolicyScope.
  const { allowedModelIds } = useModelChoice();

  const reset = useCallback(() => {
    setSearchText('');
    setSelectedBadge(null);
  }, []);

  return (
    <ModelPickerSheet onClose={onClose} onReset={reset} open={open} title={title}>
      {({ bottomInset, closeForNavigation, expand }) => (
        <ModelRegistryGate>
          <ModelPickerDrawerContent
            cloudUse={cloudUse}
            cloudSubscriptionOnly={cloudSubscriptionOnly}
            loginReturnTo={loginReturnTo}
            allowedModelIds={allowedModelIds}
            bottomInset={bottomInset}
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
            multiSelect={multiSelect}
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
  cloudSubscriptionOnly,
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
  | 'cloudSubscriptionOnly'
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
  selectedBadge: ModelPickerBadge | null;
  setSelectedBadge: (badge: ModelPickerBadge | null) => void;
}) {
  const { t } = useTranslation();
  const {
    cloudState: catalogState,
    error,
    groups,
    hasLoadedCatalog,
    isLoading,
    providers,
    refresh,
  } = useModelPickerData({
    cloudUse,
    modelType,
    providerId: cloudSubscriptionOnly ? CLOUD_PROVIDER_ID : providerId,
    searchText: deferredSearchText,
  });
  const filteredGroups = useMemo(
    () =>
      selectedBadge === null
        ? groups
        : groups.flatMap((group) => {
            const items = group.items.filter((item) =>
              matchesModelPickerBadges(item.model, [selectedBadge], item.isCloudFree),
            );
            return items.length > 0 ? [{ ...group, items }] : [];
          }),
    [groups, selectedBadge],
  );
  const subscriptionModelIds = useMemo(
    () =>
      cloudSubscriptionOnly
        ? getAvailableCloudSubscriptionModelIds(catalogState, cloudUse ?? 'agent')
        : undefined,
    [catalogState, cloudSubscriptionOnly, cloudUse],
  );
  const visibleGroups = useMemo(
    () =>
      isModelVisible || allowedModelIds || subscriptionModelIds
        ? filteredGroups.flatMap((group) => {
            const items = group.items.filter(
              (item) =>
                (allowedModelIds?.has(item.modelId) ?? true) &&
                (isModelVisible?.(item) ?? true) &&
                (!subscriptionModelIds ||
                  (!item.paintingIssue &&
                    item.model.providerId === CLOUD_PROVIDER_ID &&
                    subscriptionModelIds.has(item.model.modelId))),
            );
            return items.length > 0 ? [{ ...group, items }] : [];
          })
        : filteredGroups,
    [allowedModelIds, filteredGroups, isModelVisible, subscriptionModelIds],
  );
  const hasActiveFilters = selectedBadge !== null;
  const hasConditions = deferredSearchText.trim().length > 0 || hasActiveFilters;
  const showBadges = variant !== 'default';
  const canOfferCherryAi =
    !cloudSubscriptionOnly &&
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
    signInAgain,
  } = useCloudModelBrowser(canOfferCherryAi && open, cloudUse);
  const returnTo = loginReturnTo ?? '/';
  const resumeAfterLogin = !cloudSubscriptionOnly && variant === 'chat' && Boolean(loginReturnTo);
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
        ? addCloudOffers(visibleGroups, offers, keywords, selectedBadge, amdName)
        : visibleGroups,
    [amdName, canOfferCherryAi, keywords, offers, selectedBadge, visibleGroups],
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
        if (item && canOfferCherryAi && offer && !offer.reason) onSelect(item);
        else if (canOfferCherryAi) pressCloudOffer(id);
      };
    },
  });
  const hasCloudGroup = displayGroups.some((group) => group.provider.id === CLOUD_PROVIDER_ID);
  const hasOtherGroups = displayGroups.some((group) => group.provider.id !== CLOUD_PROVIDER_ID);
  const hasCloudError = cloudState.phase === 'error' || cloudState.guestCatalog === 'error';
  const hasCloudAccountIssue =
    cloudState.accountIssue === 'reauth_required' || cloudState.accountIssue === 'account_disabled';
  const matchesCherryAi = matchesSearchKeywords(keywords, [CLOUD_PROVIDER_NAME, amdName]);
  const isSearchingCherryAi = keywords.length > 0 && matchesCherryAi;
  // Hide an empty unavailable cloud group when other providers are already usable, unless
  // the user explicitly searches for CherryAI or has a signed-in account issue to resolve.
  const showCherryAiEntry =
    variant === 'chat' &&
    canOfferCherryAi &&
    hasLoadedCatalog &&
    !hasActiveFilters &&
    !hasCloudGroup &&
    matchesCherryAi &&
    (!hasOtherGroups || hasCloudAccountIssue || isSearchingCherryAi);
  const showCloudEntry = showCherryAiEntry || (canOfferCherryAi && hasCloudGroup && hasCloudError);
  const canOfferEmptySubscribe =
    canOfferCherryAi &&
    cloudState.phase === 'signed_out' &&
    !accountState.isSignedIn &&
    canShowCloudUpgradeEntries({
      platform: Platform.OS,
      distributionChannel: cloudState.distributionChannel,
      billingState: cloudState.billing,
    });
  const cherryAiEntry = useMemo(
    () =>
      showCloudEntry ? (
        <ModelPickerCherryAiEntry
          state={cloudState}
          restoring={accountState.isRestoringSession}
          onSignInAgain={() => {
            onClose();
            signInAgain(returnTo);
          }}
          onSubscribe={
            canOfferEmptySubscribe
              ? () => {
                  onClose();
                  openSubscriptionSheet({ source: 'model_picker' });
                }
              : undefined
          }
        />
      ) : undefined,
    [
      accountState.isRestoringSession,
      canOfferEmptySubscribe,
      cloudState,
      onClose,
      returnTo,
      showCloudEntry,
      signInAgain,
    ],
  );
  const cloudPlanNames = useMemo(
    () => (!isEnterpriseProfile() ? selectCloudPaidModelPlanNames(catalogState) : undefined),
    [catalogState],
  );
  const picker = useMemo(
    () =>
      buildLocalModelPickerList(
        showCherryAiEntry ? [EMPTY_CHERRY_AI_GROUP, ...displayGroups] : displayGroups,
        {
          onSelect,
          onCloudOffer: canOfferCherryAi ? pressCloudOffer : undefined,
          cloudHeader: cherryAiEntry,
          cloudPlanNames,
          showBadges,
          t,
        },
      ),
    [
      canOfferCherryAi,
      cherryAiEntry,
      cloudPlanNames,
      displayGroups,
      onSelect,
      pressCloudOffer,
      showBadges,
      showCherryAiEntry,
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
          variant: 'link' as const,
        }
      : !cloudSubscriptionOnly &&
          onAddProvider &&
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
      <Glyph icon={EyeIcon} size="inherit" tone="tagBlue" />
    ) : selectedBadge === 'free' ? (
      <ModelBadge badge="free" testIDPrefix="model-picker-filter-badge" />
    ) : (
      <SlidersHorizontalTwoIcon />
    );

  return (
    <ContentStack size="viewport">
      <SearchRow
        fieldTrailing={
          showBadges ? (
            <ActionMenu
              items={[
                {
                  checked: selectedBadge === null,
                  id: 'all',
                  label: t('settings.provider.models.purpose.all'),
                  onPress: () => setSelectedBadge(null),
                },
                ...MODEL_PICKER_BADGES.filter(
                  (badge) => !cloudSubscriptionOnly || badge !== 'free',
                ).map((badge) => ({
                  checked: selectedBadge === badge,
                  id: badge,
                  label: t(modelPickerBadgeLabelKeys[badge]),
                  onPress: () => setSelectedBadge(badge),
                })),
              ]}
            >
              <Button
                accessibilityLabel={t('common.filter')}
                accessibilityState={{ selected: hasActiveFilters }}
                accessibilityValue={
                  selectedBadge ? { text: t(modelPickerBadgeLabelKeys[selectedBadge]) } : undefined
                }
                icon={filterIcon}
                shape="pill"
                size="sm"
                testID="model-picker-filter"
                touchTarget="control"
                variant="ghost"
              />
            </ActionMenu>
          ) : undefined
        }
        onChangeText={onSearchTextChange}
        onFocus={onSearchFocus}
        onSubmit={Keyboard.dismiss}
        placeholder={t('modelPicker.searchPlaceholder')}
        placement="toolbar"
        testID="model-picker-search"
        trailing={
          multiSelect ? (
            // A mode entered and left like selecting photos, not a setting the sheet keeps.
            <Button
              accessibilityHint={
                multiSelect.enabled ? t('modelPicker.multiSelect.exit') : undefined
              }
              accessibilityLabel={
                multiSelect.enabled
                  ? t('modelPicker.multiSelect.title', {
                      max: multiSelect.maxCount,
                      selected: multiSelect.selectedModelIds.length,
                    })
                  : t('modelPicker.multiSelect.label')
              }
              accessibilityState={{ selected: multiSelect.enabled }}
              icon={<ListChecksIcon />}
              onPress={() => multiSelect.onEnabledChange(!multiSelect.enabled)}
              shape="pill"
              size="sm"
              testID="model-picker-multi-select"
              touchTarget="control"
              variant={multiSelect.enabled ? 'default' : 'secondary'}
            >
              <Button.Label numberOfLines={1}>
                {multiSelect.enabled
                  ? `${multiSelect.selectedModelIds.length}/${multiSelect.maxCount}`
                  : t('modelPicker.multiSelect.label')}
              </Button.Label>
            </Button>
          ) : undefined
        }
        value={searchText}
        variant="subtle"
      />
      <ContentStack size="viewport">
        {!waitingForCatalog && error && picker.listItems.length === 0 ? (
          <StateRegion placement="fill" spacing="picker">
            <ContentState.Error
              primaryAction={{ children: t('common.retry'), onPress: () => void refresh() }}
              title={t('settings.provider.models.syncRecovery.failed')}
            />
          </StateRegion>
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
            maxSelectedCount={multiSelect?.enabled ? multiSelect.maxCount : undefined}
            selectedModelIds={multiSelect?.enabled ? multiSelect.selectedModelIds : undefined}
            selectedModelId={selectedModelId}
          />
        )}
      </ContentStack>
    </ContentStack>
  );
}
