import Trash2Icon from '@cherrystudio/app-icons/icons/trash-2';
import {
  Badge,
  Button,
  Glyph,
  Section,
  Spinner,
  StorageBreakdownBar,
  type StorageBreakdownSegment,
  type StorageBreakdownTone,
  Typography,
  useAlert,
  useToast,
} from '@cherrystudio/ui/components';
import { triggerHaptic } from '@cherrystudio/ui/haptics';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { useBackendModule } from '@/frontend/data';
import {
  STORAGE_CATEGORY_IDS,
  type StorageCategoryBreakdown,
  type StorageCategoryId,
  StorageError,
  type StorageVoiceModelItem,
} from '@/shared/contracts/storage';
import { VoiceError, type VoiceModelModule } from '@/shared/contracts/voice';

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

function useVoiceModelState(model: VoiceModelModule) {
  return useSyncExternalStore(model.subscribe, model.getState, model.getState);
}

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
  const router = useRouter();
  const { alert } = useAlert();
  const { toast } = useToast();
  const storage = useBackendModule('storage');
  const voice = useBackendModule('voice');
  const voiceModelState = useVoiceModelState(voice.localModel);
  const queryClient = useQueryClient();
  const [clearingCache, setClearingCache] = useState(false);
  const [deletingVoiceModelId, setDeletingVoiceModelId] = useState<string | null>(null);

  const {
    data: breakdown,
    isLoading,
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

  // Refresh sizes whenever the user returns from Trash, File Library, or Voice settings.
  useFocusEffect(
    useCallback(() => {
      void queryClient.invalidateQueries({ queryKey: LOCAL_STORAGE_BREAKDOWN_KEY });
    }, [queryClient]),
  );

  const language = i18n.resolvedLanguage ?? i18n.language;
  const formatBytes = (bytes: number) => formatLocalStorageSize(bytes, t, language);
  const byCategory = new Map<StorageCategoryId, StorageCategoryBreakdown>(
    breakdown?.categories.map((category) => [category.id, category]),
  );
  const bytesFor = (id: StorageCategoryId) => byCategory.get(id)?.bytes ?? 0;

  const formattedTotal = formatBytes(breakdown?.totalBytes ?? 0);
  const segments: StorageBreakdownSegment[] = STORAGE_CATEGORY_IDS.map((id) => {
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

  const senseVoiceItem: StorageVoiceModelItem | undefined =
    byCategory.get('voiceModels')?.voiceModels?.[0];
  const isVoiceTransferring =
    voiceModelState.status === 'checking' ||
    voiceModelState.status === 'downloading' ||
    voiceModelState.status === 'verifying' ||
    voiceModelState.status === 'removing';
  const isVoiceInUse = Boolean(senseVoiceItem?.isInUse) || isVoiceTransferring;
  const hasVoiceModelBytes = (senseVoiceItem?.bytes ?? 0) > 0;
  const canDeleteVoiceModel =
    Boolean(senseVoiceItem) && hasVoiceModelBytes && !isVoiceInUse && deletingVoiceModelId === null;

  const tempCacheBytes = bytesFor('tempCache');
  const sectionBusy = disabled || clearingCache || deletingVoiceModelId !== null;

  const handleClearCache = async () => {
    setClearingCache(true);
    onClearingChange(true);
    try {
      await queryClient.cancelQueries({ queryKey: LOCAL_STORAGE_BREAKDOWN_KEY });
      const result = await storage.clearTempCache();
      await queryClient.invalidateQueries({ queryKey: LOCAL_STORAGE_BREAKDOWN_KEY });
      const formattedReclaimed = formatBytes(result.reclaimedBytes);
      if (result.reclaimedBytes > 0) {
        triggerHaptic('success');
        toast.show({
          label: t(
            result.skippedLeases.length > 0
              ? 'settings.data.localStorage.clearCachePartial'
              : 'settings.data.localStorage.clearCacheReclaimed',
            { size: formattedReclaimed },
          ),
          variant: 'success',
        });
      } else if (result.skippedLeases.length > 0) {
        toast.show({
          label: t('settings.data.localStorage.clearCachePartial', { size: formattedReclaimed }),
          variant: 'default',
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
      description: t('settings.data.localStorage.clearCacheConfirmDescription'),
      role: 'destructive',
      title: t('settings.data.localStorage.clearCacheConfirmTitle'),
      onConfirm: () => void handleClearCache(),
    });
  };

  const handleDeleteVoiceModel = async (item: StorageVoiceModelItem) => {
    setDeletingVoiceModelId(item.id);
    onClearingChange(true);
    try {
      const result = await storage.deleteVoiceModel(item.id);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: LOCAL_STORAGE_BREAKDOWN_KEY }),
        queryClient.invalidateQueries({ queryKey: ['voice'] }),
      ]);
      triggerHaptic('success');
      toast.show({
        label: t('settings.data.localStorage.voiceModelDeleted', {
          name: item.name,
          size: formatBytes(result.reclaimedBytes),
        }),
        variant: 'success',
      });
    } catch (error) {
      toast.show({
        label: t(
          error instanceof VoiceError && error.code === 'busy'
            ? 'voice.error.busy'
            : 'settings.voice.model.storageFailed',
        ),
        variant: 'danger',
      });
      void refetch();
    } finally {
      setDeletingVoiceModelId(null);
      onClearingChange(false);
    }
  };

  const confirmDeleteVoiceModel = (item: StorageVoiceModelItem) => {
    alert.confirm({
      confirmLabel: t('common.delete'),
      description: t('settings.data.localStorage.voiceModelDeleteDescription'),
      role: 'destructive',
      title: t('settings.data.localStorage.voiceModelDeleteTitle', { name: item.name }),
      onConfirm: () => void handleDeleteVoiceModel(item),
    });
  };

  const voiceDescription =
    senseVoiceItem && hasVoiceModelBytes
      ? t(
          isVoiceInUse
            ? 'settings.data.localStorage.category.voiceModelsInUse'
            : 'settings.data.localStorage.category.voiceModelsDownloaded',
          { name: senseVoiceItem.name, size: formatBytes(senseVoiceItem.bytes) },
        )
      : t('settings.data.localStorage.category.voiceModelsDescription');

  return (
    <Section
      footer={t('settings.data.localStorage.footer')}
      testID="settings-data-local-storage"
      title={t('settings.data.localStorage.title')}
    >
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

      <Section.Item
        description={t('settings.data.localStorage.category.conversationsDescription')}
        disabled={sectionBusy}
        label={t('settings.data.localStorage.category.conversations')}
        leading={<CategorySwatch id="conversations" />}
        onPress={() => router.push('/settings/trash')}
        showChevron
        testID="settings-data-category-conversations"
        trailing={<CategorySize value={formatBytes(bytesFor('conversations'))} />}
      />

      <Section.Item
        description={t('settings.data.localStorage.category.filesDescription')}
        disabled={sectionBusy}
        label={t('settings.data.localStorage.category.files')}
        leading={<CategorySwatch id="files" />}
        onPress={() => router.push('/library')}
        showChevron
        testID="settings-data-category-files"
        trailing={<CategorySize value={formatBytes(bytesFor('files'))} />}
      />

      {senseVoiceItem && hasVoiceModelBytes ? (
        <Section.Item
          description={voiceDescription}
          label={t('settings.data.localStorage.category.voiceModels')}
          leading={<CategorySwatch id="voiceModels" />}
          testID="settings-data-category-voice-models"
          trailing={
            <Button
              disabled={sectionBusy || !canDeleteVoiceModel}
              loading={deletingVoiceModelId === senseVoiceItem.id}
              onPress={() => confirmDeleteVoiceModel(senseVoiceItem)}
              size="sm"
              testID="settings-data-delete-voice-model"
              variant="secondary"
            >
              {t('common.delete')}
            </Button>
          }
        />
      ) : (
        <Section.Item
          description={voiceDescription}
          disabled={sectionBusy}
          label={t('settings.data.localStorage.category.voiceModels')}
          leading={<CategorySwatch id="voiceModels" />}
          onPress={() => router.push('/settings/voice')}
          showChevron
          testID="settings-data-category-voice-models"
          trailing={<CategorySize value={formatBytes(bytesFor('voiceModels'))} />}
        />
      )}

      <Section.Item
        accessibilityValue={{ text: formatBytes(bytesFor('miniApps')) }}
        description={t('settings.data.localStorage.category.miniAppsDescription')}
        label={t('settings.data.localStorage.category.miniApps')}
        leading={<CategorySwatch id="miniApps" />}
        testID="settings-data-category-mini-apps"
        trailing={<CategorySize value={formatBytes(bytesFor('miniApps'))} />}
      />

      <Section.Item
        accessibilityValue={{ text: formatBytes(bytesFor('browserData')) }}
        description={t('settings.data.localStorage.category.browserDataDescription')}
        label={t('settings.data.localStorage.category.browserData')}
        leading={<CategorySwatch id="browserData" />}
        testID="settings-data-category-browser-data"
        trailing={<CategorySize value={formatBytes(bytesFor('browserData'))} />}
      />

      <Section.Item
        accessibilityValue={{ text: formatBytes(tempCacheBytes) }}
        description={t('settings.data.localStorage.category.tempCacheDescription')}
        label={t('settings.data.localStorage.category.tempCache')}
        leading={<CategorySwatch id="tempCache" />}
        testID="settings-data-category-temp-cache"
        trailing={<CategorySize value={formatBytes(tempCacheBytes)} />}
      />

      <Section.Item
        disabled={sectionBusy || isLoading || tempCacheBytes <= 0}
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
