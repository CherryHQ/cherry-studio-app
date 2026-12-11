import { useToast } from '@cherrystudio/ui/components';
import { useQuery as useQueryResource, useQueryClient } from '@tanstack/react-query';
import { useCallback, useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { queryKeys, useBackendModule } from '@/frontend/data';
import { refreshProviderModelQueries } from '@/frontend/data/providers/refreshProviderModelQueries';
import { useProviderRegistryRefresh } from '@/frontend/data/providers/useProviderRegistryRefresh';
import type { Model, UniqueModelId } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';

import {
  AUTO_SYNC_COOLDOWN_MS,
  classifyAutoSyncPullError,
  selectInitialModelsToAutoAdd,
} from '../utils/providerDetailAutoSync';

export type ProviderAutoSyncResult = {
  authError: boolean;
  staleModels: Model[];
  status: 'auth-error' | 'quiet-error' | 'synced';
};

const NOOP = () => {};

/**
 * Coordinates automatic background synchronization when opening or configuring a provider:
 * 1. Quiet cloud registry refresh (`useProviderRegistryRefresh`, zero noisy success toast).
 * 2. Cooled-down (5 min per provider, bypassed on credential change) `models.pull` check for
 *    API-backed providers, cancelled cleanly on unmount by TanStack Query's AbortSignal.
 * 3. First-time post-configure sync: auto-adds initial models via `models.reconcile` and
 *    auto-enables the provider via `providers.enable`.
 * 4. Detects 401 authentication errors so the screen can spring-reopen the config panel.
 */
export function useProviderAutoSync({
  autoEnable = false,
  connectionKey,
  currentModels,
  isConfigured,
  isModelsLoaded,
  isVirtualPreset,
  provider,
  providerId,
}: {
  autoEnable?: boolean;
  connectionKey?: string;
  currentModels: readonly Model[];
  isConfigured: boolean;
  isModelsLoaded: boolean;
  isVirtualPreset: boolean;
  provider: Provider | undefined;
  providerId: string;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const modelsModule = useBackendModule('models');
  const providersModule = useBackendModule('providers');
  const queryClient = useQueryClient();
  const provisionSession = useId();
  const [isCleaningStale, setIsCleaningStale] = useState(false);
  const [forceInitialSync, setForceInitialSync] = useState(false);
  const [manualSyncNonce, setManualSyncNonce] = useState(0);
  const [cleanedIds, setCleanedIds] = useState<ReadonlySet<string>>(() => new Set());

  const canRunCloudRefresh = isConfigured && !isVirtualPreset;
  useProviderRegistryRefresh(canRunCloudRefresh, NOOP);

  const isRegistryOnly = provider?.modelListSource === 'registry';
  const needsInitialProvision =
    canRunCloudRefresh &&
    isModelsLoaded &&
    (forceInitialSync || (autoEnable && !provider?.isEnabled));
  const shouldRunPull =
    canRunCloudRefresh && isModelsLoaded && (!isRegistryOnly || needsInitialProvision);

  const passiveQueryKey = useMemo(
    () => ['provider-detail-auto-sync', providerId, connectionKey ?? ''] as const,
    [connectionKey, providerId],
  );
  const queryKey = useMemo(
    () =>
      needsInitialProvision
        ? [...passiveQueryKey, provisionSession, manualSyncNonce]
        : passiveQueryKey,
    [manualSyncNonce, needsInitialProvision, passiveQueryKey, provisionSession],
  );

  const pullQuery = useQueryResource<ProviderAutoSyncResult>({
    enabled: shouldRunPull,
    queryFn: async ({ signal }) => {
      try {
        const result = await modelsModule.pull(providerId, signal);
        signal.throwIfAborted();
        let staleModels: Model[] = [];

        if (result.status === 'changes') {
          staleModels = result.preview.missing;
          if (needsInitialProvision && result.preview.added.length > 0) {
            const toAdd = selectInitialModelsToAutoAdd(result.preview.added);
            if (toAdd.length > 0) {
              await modelsModule.reconcile(providerId, { toAdd, toRemove: [] });
              await refreshProviderModelQueries(queryClient, providerId);
            }
          }
        }

        signal.throwIfAborted();
        if (needsInitialProvision && provider && !provider.isEnabled) {
          try {
            await providersModule.enable(providerId);
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: queryKeys.providers.detail(providerId) }),
              queryClient.invalidateQueries({ queryKey: queryKeys.providers.list() }),
              queryClient.invalidateQueries({ queryKey: queryKeys.providers.page() }),
              queryClient.invalidateQueries({ queryKey: queryKeys.providers.catalog() }),
              queryClient.invalidateQueries({ queryKey: queryKeys.models.list() }),
            ]);
          } catch {
            // Leave provider disabled silently if backend preconditions (e.g. no-models) aren't met yet.
          }
        }

        const synced = { authError: false, staleModels, status: 'synced' } as const;
        if (needsInitialProvision) {
          queryClient.setQueryData(passiveQueryKey, synced);
        }
        if (forceInitialSync) setForceInitialSync(false);
        return synced;
      } catch (error) {
        if (signal?.aborted) {
          throw error;
        }
        const classification = classifyAutoSyncPullError(error);
        if (classification === 'authentication') {
          return {
            authError: true,
            staleModels: [],
            status: 'auth-error',
          };
        }
        return {
          authError: false,
          staleModels: [],
          status: 'quiet-error',
        };
      }
    },
    queryKey,
    retry: false,
    staleTime: AUTO_SYNC_COOLDOWN_MS,
  });

  const currentModelIdSet = useMemo(
    () => new Set(currentModels.map((model) => model.id)),
    [currentModels],
  );

  const staleModels = useMemo(() => {
    const reported = pullQuery.data?.staleModels ?? [];
    if (reported.length === 0) return [];
    return reported.filter((model) => currentModelIdSet.has(model.id) && !cleanedIds.has(model.id));
  }, [cleanedIds, currentModelIdSet, pullQuery.data?.staleModels]);

  const triggerPostConfigureSync = useCallback(() => {
    setCleanedIds(new Set());
    setForceInitialSync(true);
    setManualSyncNonce((value) => value + 1);
  }, []);

  const cleanupStaleModels = useCallback(
    async (removableIds: readonly UniqueModelId[]): Promise<boolean> => {
      if (removableIds.length === 0 || isCleaningStale) return false;
      setIsCleaningStale(true);
      try {
        const result = await modelsModule.reconcile(providerId, {
          toAdd: [],
          toRemove: removableIds,
        });
        setCleanedIds((previous) => {
          const next = new Set(previous);
          for (const id of result.removedIds) {
            next.add(id);
          }
          return next;
        });
        await refreshProviderModelQueries(queryClient, providerId);
        queryClient.setQueryData<ProviderAutoSyncResult>(queryKey, (previous) =>
          previous
            ? {
                ...previous,
                staleModels: previous.staleModels.filter(
                  (model) => !result.removedIds.includes(model.id),
                ),
              }
            : previous,
        );

        const skippedCount = removableIds.length - result.removedIds.length;
        if (skippedCount > 0) {
          toast.show({
            label: t('settings.provider.models.management.protectedSkipped', {
              count: skippedCount,
            }),
            variant: 'warning',
          });
        } else if (result.removedIds.length > 0) {
          toast.show({
            label: t('settings.provider.models.management.deleted', {
              count: result.removedIds.length,
            }),
            variant: 'success',
          });
        }
        return result.removedIds.length > 0;
      } catch {
        toast.show({
          label: t('settings.provider.models.pullApplyFailed'),
          variant: 'danger',
        });
        return false;
      } finally {
        setIsCleaningStale(false);
      }
    },
    [isCleaningStale, modelsModule, providerId, queryClient, queryKey, t, toast],
  );

  return {
    authErrorKey:
      pullQuery.data?.authError === true
        ? `${connectionKey ?? ''}:${pullQuery.dataUpdatedAt}`
        : null,
    cleanupStaleModels,
    isCleaningStale,
    isSyncing: shouldRunPull && pullQuery.isFetching,
    staleModels,
    triggerPostConfigureSync,
  };
}
