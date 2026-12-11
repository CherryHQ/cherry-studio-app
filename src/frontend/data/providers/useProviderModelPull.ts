import { useToast } from '@cherrystudio/ui/components';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import {
  ModelPullError,
  type ModelPullPreview,
  ModelPullTimeoutError,
  ProviderSetupError,
  type ProviderConfigurationIssue,
} from '@/shared/contracts';
import type { Model, UniqueModelId } from '@/shared/data/types/model';

import { useBackendModule } from '../BackendProvider';
import { refreshProviderModelQueries } from './refreshProviderModelQueries';

export type ProviderModelPullLoadResult =
  | 'empty'
  | 'failed'
  | 'ready'
  | 'timedOut'
  | 'cancelled'
  | ModelPullError['reason']
  | ProviderConfigurationIssue;

export function useProviderModelPull({
  providerId,
  preload = false,
}: {
  providerId: string;
  preload?: boolean;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const models = useBackendModule('models');
  const queryClient = useQueryClient();
  const [preview, setPreview] = useState<ModelPullPreview | null>(null);
  const [syncLoadResult, setSyncLoadResult] = useState<ProviderModelPullLoadResult>();
  const {
    isRunning: isPreviewLoading,
    run,
    cancel: cancelPull,
  } = useAsyncAction({ mode: 'replace', resetKey: providerId });

  const loadPullPreview = useCallback(async (): Promise<ProviderModelPullLoadResult> => {
    if (!providerId) return 'failed';
    const outcome = await run(async ({ signal, isCurrent }) => {
      setPreview(null);
      const result = await models.pull(providerId, signal);
      if (result.status === 'changes' && isCurrent()) {
        setPreview(result.preview);
      }
      return result;
    });
    if (outcome.status === 'cancelled' || outcome.status === 'ignored') {
      return 'cancelled';
    }
    if (outcome.status === 'completed') {
      return outcome.value.status === 'up-to-date' ? 'empty' : 'ready';
    }
    const error = outcome.error;
    if (error instanceof ModelPullTimeoutError) return 'timedOut';
    if (error instanceof ModelPullError) return error.reason;
    if (error instanceof ProviderSetupError && error.reason !== 'no-models') return error.reason;
    return 'failed';
  }, [models, providerId, run]);

  const loadSyncPreview = useCallback(() => {
    setSyncLoadResult(undefined);
    void loadPullPreview().then((result) => {
      if (result !== 'cancelled') setSyncLoadResult(result);
    });
  }, [loadPullPreview]);
  useEffect(() => {
    if (!preload) return;
    void loadPullPreview().then((result) => {
      if (result !== 'cancelled') setSyncLoadResult(result);
    });
    return cancelPull;
  }, [cancelPull, loadPullPreview, preload]);

  const applyModelChange = useCallback(
    async ({ toAdd = [], toRemove = [] }: { toAdd?: Model[]; toRemove?: UniqueModelId[] }) => {
      if (toAdd.length === 0 && toRemove.length === 0) return false;
      try {
        const result = await models.reconcile(providerId, { toAdd, toRemove });
        await refreshProviderModelQueries(queryClient, providerId);
        const skippedCount = toRemove.length - result.removedIds.length;
        if (skippedCount > 0) {
          toast.show({
            label: t('settings.provider.models.management.protectedSkipped', {
              count: skippedCount,
            }),
            variant: 'warning',
          });
        }
        return result.added.length + result.removedIds.length > 0;
      } catch {
        toast.show({ label: t('settings.provider.models.pullApplyFailed'), variant: 'danger' });
        return false;
      }
    },
    [models, providerId, queryClient, t, toast],
  );

  return {
    applyModelChange,
    cancelPull,
    isPreviewLoading,
    loadPullPreview,
    loadSyncPreview,
    preview,
    syncLoadResult,
  };
}
