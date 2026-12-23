import { useAlert } from '@cherrystudio/ui/components';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { Model } from '@/shared/data/types/model';
import type { ApiKeyEntry } from '@/shared/data/types/provider';

import { resolveProviderModelCheckModel } from '../utils/providerModelCheckSelection';
import {
  createProviderModelHealthPendingStatuses,
  type ProviderModelHealthCheckStatus,
  providerModelCheckTimeoutMs,
} from '../utils/providerModelHealthCheck';

type UseProviderModelCheckOptions = {
  apiKeys: readonly ApiKeyEntry[] | undefined;
  models: readonly Model[];
  providerId: string;
  selectedApiKeyId?: string;
  selectedModelId?: string;
};

type ProviderModelCheckResultState = {
  modelStatus: ProviderModelHealthCheckStatus;
  providerId: string;
  /** What the result is about, so it stops being shown once it isn't. */
  selectionKey: string;
};

export function useProviderModelCheck({
  apiKeys,
  models,
  providerId,
  selectedApiKeyId,
  selectedModelId,
}: UseProviderModelCheckOptions) {
  const { t } = useTranslation();
  const { alert } = useAlert();
  const modelsBackend = useBackendModule('models');
  const [resultState, setResultState] = useState<ProviderModelCheckResultState | null>(null);
  const selectedModel = useMemo(
    () => resolveProviderModelCheckModel(models, selectedModelId),
    [models, selectedModelId],
  );
  const selectedApiKey = useMemo(
    () =>
      apiKeys?.find((apiKey) => apiKey.id === selectedApiKeyId && apiKey.isEnabled) ??
      apiKeys?.find((apiKey) => apiKey.isEnabled),
    [apiKeys, selectedApiKeyId],
  );
  const selectionKey = createProviderModelCheckSelectionKey({ selectedApiKey, selectedModel });
  const { isRunning: isChecking, run } = useAsyncAction({
    resetKey: JSON.stringify([providerId, selectionKey]),
    cancelOnBackground: true,
  });
  // A result belongs to the model and key it ran with. Changing either means
  // the answer on screen is no longer the current question.
  const modelStatus =
    resultState &&
    (isChecking || resultState.modelStatus?.status !== 'checking') &&
    resultState.providerId === providerId &&
    resultState.selectionKey === selectionKey
      ? resultState.modelStatus
      : (createProviderModelHealthPendingStatuses(selectedModel ? [selectedModel] : [])[0] ?? null);

  const startCheck = useCallback(async () => {
    if (!providerId || !selectedModel) {
      return;
    }

    const outcome = await run(async ({ signal, isCurrent }) => {
      setResultState({
        modelStatus: { model: selectedModel, status: 'checking' },
        providerId,
        selectionKey,
      });
      const results = await modelsBackend.checkHealth({
        ...(selectedApiKey?.key !== undefined && { apiKey: selectedApiKey.key }),
        modelIds: [selectedModel.id],
        onResult: (result) => {
          if (isCurrent()) {
            setResultState({ modelStatus: result, providerId, selectionKey });
          }
        },
        providerId,
        signal,
        timeoutMs: providerModelCheckTimeoutMs,
      });
      return results[0] ?? { model: selectedModel, status: 'failed' as const };
    });

    if (outcome.status === 'completed') {
      const result = outcome.value;
      setResultState({ modelStatus: result, providerId, selectionKey });
      // Success shows where the check was started; only a failure needs an explanation.
      if (result.status !== 'success') {
        alert.show({
          description: result.reason
            ? t(`onboarding.check.${result.reason}`)
            : result.error || t('settings.provider.models.checkFailedStatus'),
          title: t('settings.provider.models.checkFailed'),
        });
      }
    } else if (outcome.status === 'failed') {
      const error = outcome.error;
      setResultState({
        modelStatus: {
          error: error instanceof Error ? error.message : undefined,
          model: selectedModel,
          status: 'failed',
        },
        providerId,
        selectionKey,
      });
      alert.show({
        description:
          error instanceof Error ? error.message : t('settings.provider.models.checkFailedStatus'),
        title: t('settings.provider.models.checkFailed'),
      });
    }
  }, [alert, modelsBackend, providerId, run, selectedApiKey, selectedModel, selectionKey, t]);

  return {
    isChecking,
    modelStatus,
    selectedApiKey,
    selectedModel,
    startCheck,
  };
}

function createProviderModelCheckSelectionKey({
  selectedApiKey,
  selectedModel,
}: {
  selectedApiKey: ApiKeyEntry | undefined;
  selectedModel: Model | null;
}): string {
  return `${selectedModel?.id ?? ''}|${selectedApiKey?.id ?? ''}`;
}
