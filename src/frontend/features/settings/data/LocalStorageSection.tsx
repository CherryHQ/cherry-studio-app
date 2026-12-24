import Trash2Icon from '@cherrystudio/app-icons/icons/trash-2';
import {
  Badge,
  ContentState,
  Glyph,
  Section,
  Spinner,
  StorageBreakdownBar,
  type StorageBreakdownTone,
  Typography,
  useAlert,
  useToast,
} from '@cherrystudio/ui/components';
import { triggerHaptic } from '@cherrystudio/ui/haptics';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useBackendModule } from '@/frontend/data';
import { removeCardDrafts } from '@/frontend/data/cardDrafts';
import { usePersistCache } from '@/frontend/data/hooks/useCache';
import {
  STORAGE_CATEGORY_IDS,
  type StorageCategoryBreakdown,
  type StorageCategoryId,
  StorageError,
} from '@/shared/contracts/storage';

import { formatLocalStorageSize } from './formatLocalStorageSize';

const LOCAL_STORAGE_BREAKDOWN_KEY = ['settings', 'local-storage-breakdown'] as const;

const CATEGORY_TONES: Record<StorageCategoryId, StorageBreakdownTone> = {
  conversations: 'chart-1',
  files: 'chart-2',
  voiceModels: 'chart-3',
  miniApps: 'chart-4',
  browserData: 'warning',
  tempCache: 'chart-5',
};

const CATEGORY_LABEL_KEYS = {
  conversations: 'settings.data.localStorage.category.conversations',
  files: 'settings.data.localStorage.category.files',
  voiceModels: 'settings.data.localStorage.category.voiceModels',
  miniApps: 'settings.data.localStorage.category.miniApps',
  browserData: 'settings.data.localStorage.category.browserData',
  tempCache: 'settings.data.localStorage.category.tempCache',
} as const;

const CATEGORY_TEST_IDS: Record<StorageCategoryId, string> = {
  conversations: 'settings-data-category-conversations',
  files: 'settings-data-category-files',
  voiceModels: 'settings-data-category-voice-models',
  miniApps: 'settings-data-category-mini-apps',
  browserData: 'settings-data-category-browser-data',
  tempCache: 'settings-data-category-temp-cache',
};

function CategorySwatch({ id }: { id: StorageCategoryId }) {
  return (
    <Badge.Slot>
      <StorageBreakdownBar.Swatch tone={CATEGORY_TONES[id]} />
    </Badge.Slot>
  );
}

function CategorySize({ value }: { value: string }) {
  return (
    <Typography.Description align="right" fit="compress" format="numeric" numberOfLines={1}>
      {value}
    </Typography.Description>
  );
}

export function LocalStorageSection({
  disabled,
  onClearingChange,
}: {
  disabled: boolean;
  onClearingChange: (clearing: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const { alert } = useAlert();
  const { toast } = useToast();
  const storage = useBackendModule('storage');
  const queryClient = useQueryClient();
  const [clearingCache, setClearingCache] = useState(false);
  const [cardDrafts] = usePersistCache('chat.card_drafts_v1');
  const hasDrafts = Object.keys(cardDrafts).length > 0;

  const {
    data: breakdown,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: LOCAL_STORAGE_BREAKDOWN_KEY,
    queryFn: ({ signal }) => storage.inspect({ signal }),
    placeholderData: keepPreviousData,
    networkMode: 'always',
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  });

  // Refresh sizes whenever the Data settings screen regains focus.
  useFocusEffect(
    useCallback(() => {
      void queryClient.invalidateQueries({ queryKey: LOCAL_STORAGE_BREAKDOWN_KEY });
    }, [queryClient]),
  );

  if (isError) {
    return (
      <Section testID="settings-data-local-storage" title={t('settings.data.localStorage.title')}>
        <ContentState.Error
          primaryAction={{ children: t('common.retry'), onPress: () => void refetch() }}
          title={t('settings.data.localStorage.loadFailed')}
        />
      </Section>
    );
  }

  const language = i18n.resolvedLanguage ?? i18n.language;
  const formatBytes = (bytes: number) => formatLocalStorageSize(bytes, t, language);
  const byCategory = new Map<StorageCategoryId, StorageCategoryBreakdown>(
    breakdown?.categories.map((category) => [category.id, category]),
  );
  const bytesFor = (id: StorageCategoryId) => byCategory.get(id)?.bytes ?? 0;

  const formattedTotal = formatBytes(breakdown?.totalBytes ?? 0);
  const segments = STORAGE_CATEGORY_IDS.map((id) => {
    const bytes = bytesFor(id);
    const label = t(CATEGORY_LABEL_KEYS[id]);
    const formattedValue = formatBytes(bytes);
    return {
      id,
      label,
      value: bytes,
      formattedValue,
      tone: CATEGORY_TONES[id],
      accessibilityLabel: `${label}: ${formattedValue}`,
    };
  });
  const visibleCategories = segments.filter(
    (segment) =>
      (segment.id !== 'miniApps' && segment.id !== 'browserData') ||
      byCategory.get(segment.id)?.available,
  );

  const tempCacheBytes = bytesFor('tempCache');

  const handleClearCache = async () => {
    setClearingCache(true);
    onClearingChange(true);
    try {
      await queryClient.cancelQueries({ queryKey: LOCAL_STORAGE_BREAKDOWN_KEY });
      const result = await storage.clearTempCache();
      const cleared = !hasDrafts || removeCardDrafts();
      await queryClient.invalidateQueries({ queryKey: LOCAL_STORAGE_BREAKDOWN_KEY });
      const size = formatBytes(result.reclaimedBytes);
      const skippedBusy = result.skippedBusyEntries > 0;
      if (!cleared || result.failedEntries > 0 || result.skippedBoundaryViolations > 0) {
        toast.show({
          label: t(
            skippedBusy
              ? 'settings.data.localStorage.clearCacheIncompleteBusy'
              : 'settings.data.localStorage.clearCacheIncomplete',
            { size },
          ),
          variant: 'danger',
        });
      } else if (skippedBusy) {
        toast.show({
          label: t('settings.data.localStorage.clearCachePartial', { size }),
          variant: 'default',
        });
      } else if (result.removedEntries > 0 || hasDrafts) {
        triggerHaptic('success');
        toast.show({
          label: t('settings.data.localStorage.clearCacheReclaimed', { size }),
          variant: 'success',
        });
      } else {
        toast.show({
          label: t('settings.data.localStorage.clearCacheNothing'),
          variant: 'default',
        });
      }
    } catch (error) {
      toast.show({
        label: t(
          error instanceof StorageError && error.code === 'busy'
            ? 'settings.data.localStorage.clearCacheBusy'
            : 'settings.data.localStorage.clearCacheFailed',
        ),
        variant: 'danger',
      });
      void refetch();
    } finally {
      setClearingCache(false);
      onClearingChange(false);
    }
  };

  const confirmClearCache = () => {
    alert.confirm({
      confirmLabel: t('settings.data.localStorage.clearCacheConfirm'),
      description: [
        t('settings.data.localStorage.clearCacheConfirmDescription'),
        hasDrafts ? t('settings.data.localStorage.clearCacheConfirmDrafts') : undefined,
      ]
        .filter(Boolean)
        .join('\n'),
      role: 'destructive',
      title: t('settings.data.localStorage.clearCacheConfirmTitle'),
      onConfirm: () => void handleClearCache(),
    });
  };

  return (
    <Section testID="settings-data-local-storage" title={t('settings.data.localStorage.title')}>
      <Section.Item density="comfortable" testID="settings-data-storage-summary">
        <StorageBreakdownBar
          accessibilityLabel={t('settings.data.localStorage.summaryAccessibility', {
            total: formattedTotal,
          })}
          emptyLabel={t('settings.data.localStorage.empty')}
          loading={isLoading}
          loadingLabel={t('settings.data.localStorage.calculating')}
          segments={segments}
          showLegend={false}
          testID="settings-data-storage-bar"
          totalLabel={t('settings.data.localStorage.total')}
          totalValue={formattedTotal}
        />
      </Section.Item>

      {visibleCategories.map((category) => (
        <Section.Item
          accessibilityLabel={category.label}
          accessibilityValue={{ text: category.formattedValue }}
          key={category.id}
          label={<Typography.Body numberOfLines={1}>{category.label}</Typography.Body>}
          leading={<CategorySwatch id={category.id} />}
          testID={CATEGORY_TEST_IDS[category.id]}
          trailing={<CategorySize value={category.formattedValue} />}
        />
      ))}

      <Section.Item
        disabled={disabled || clearingCache || isLoading || (tempCacheBytes <= 0 && !hasDrafts)}
        label={t('settings.data.localStorage.clearCache')}
        leading={
          <Badge.Slot>
            <Glyph icon={Trash2Icon} tone="muted" />
          </Badge.Slot>
        }
        onPress={confirmClearCache}
        showChevron={false}
        testID="settings-data-clear-cache"
        trailing={clearingCache ? <Spinner size="sm" /> : undefined}
      />
    </Section>
  );
}
