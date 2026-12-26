import { useAlert } from '@cherrystudio/ui/components';
import { useCallback, useMemo, useState } from 'react';

import { aiFailureReasonTitleKey } from '@/frontend/components/AiFailure/aiFailureDetail';
import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useI18n, type TextKey } from '@/frontend/i18n';
import type { AiFailureReason } from '@/shared/contracts/aiFailure';
import type { Model } from '@/shared/data/types/model';
import type { ApiKeyEntry } from '@/shared/data/types/provider';

import { resolveProviderModelCheckModel } from '../utils/providerModelCheckSelection';
import {
  createProviderModelHealthPendingStatuses,
  type ProviderModelHealthCheckStatus,
  providerModelCheckTimeoutMs,
} from '../utils/providerModelHealthCheck';

const checkMessages: Partial<Record<AiFailureReason, TextKey>> = {
  auth: 'onboarding.check.authentication',
  model_not_found: 'onboarding.check.model',
  network: 'onboarding.check.network',
  permission: 'onboarding.check.permission',
  quota: 'onboarding.check.quota',
  rate_limit: 'onboarding.check.rateLimit',
  timeout: 'onboarding.check.timeout',
  unknown: 'onboarding.check.unknown',
};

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
  const { t } = useI18n();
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
      return results[0];
    });
    if (outcome.status === 'cancelled' || outcome.status === 'ignored') return;

    const result: ProviderModelHealthCheckStatus =
      outcome.status === 'completed' && outcome.value
        ? outcome.value
        : { status: 'failed', model: selectedModel, reasonCode: 'unknown' };
    setResultState({ modelStatus: result, providerId, selectionKey });
    if (result.status === 'failed') {
      const key =
        result.issue === 'empty_response'
          ? 'onboarding.check.model'
          : (checkMessages[result.reasonCode] ??
            aiFailureReasonTitleKey(result.reasonCode) ??
            'onboarding.check.unknown');
      alert.show({
        description: t(key),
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
