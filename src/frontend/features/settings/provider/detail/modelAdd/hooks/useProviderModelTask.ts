import { type Href, useRouter } from 'expo-router';
import { useState } from 'react';

import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';

import { useProviderApiServiceSheetClose } from '../../../apiService';
import { useProviderSetup } from '../../../hooks/useProviderSetup';
import type { ProviderModelTaskProps } from '../types';

/** Shared completion and navigation; each task owns its form or synchronization state. */
export function useProviderModelTask({
  provider,
  returnTo,
  shouldEnableProvider,
  hasUnsavedChanges = false,
  isSaving,
  beforeNavigate,
}: ProviderModelTaskProps & {
  hasUnsavedChanges?: boolean;
  isSaving: boolean;
  beforeNavigate?: () => void;
}) {
  const router = useRouter();
  const { completeSetup } = useProviderSetup();
  const [hasSavedModels, setHasSavedModels] = useState(false);
  const { isRunning: isEnabling, run, getState, isActive } = useAsyncAction();
  const { allowNavigation, closeWithoutPrompt, requestClose } = useProviderApiServiceSheetClose({
    hasUnsavedChanges: hasUnsavedChanges && !hasSavedModels,
    isSaving: isSaving || isEnabling,
  });

  async function completeFlow() {
    if (getState().status === 'running') return;
    if (shouldEnableProvider) {
      const outcome = await run(() => completeSetup(provider.id));
      if (outcome.status === 'failed') throw outcome.error;
      if (outcome.status !== 'completed' || !outcome.value) return;
    }
    if (!isActive()) return;
    beforeNavigate?.();
    if (returnTo) {
      allowNavigation();
      router.dismissTo(returnTo as Href);
    } else {
      closeWithoutPrompt();
    }
  }

  async function completeAfterSave() {
    if (!isActive()) return;
    setHasSavedModels(true);
    await completeFlow();
  }

  const detailReturnTo = `/settings/provider/${encodeURIComponent(provider.id)}?tab=models`;
  function openConfiguration() {
    beforeNavigate?.();
    allowNavigation();
    router.replace({
      pathname: '/settings/provider/new',
      params: {
        providerId: provider.id,
        providerName: provider.name,
        intent: shouldEnableProvider ? 'enable' : 'sync',
        returnTo: returnTo ?? detailReturnTo,
      },
    });
  }
  function openManualAdd() {
    beforeNavigate?.();
    allowNavigation();
    router.replace({
      pathname: '/settings/provider/[providerId]/model-add',
      params: {
        providerId: provider.id,
        mode: 'manual',
        returnTo: returnTo ?? detailReturnTo,
        ...(shouldEnableProvider ? { enableProvider: 'true' } : {}),
      },
    });
  }

  return {
    completeAfterSave,
    completeFlow,
    hasSavedModels,
    isEnabling,
    openConfiguration,
    openManualAdd,
    requestClose,
  };
}
