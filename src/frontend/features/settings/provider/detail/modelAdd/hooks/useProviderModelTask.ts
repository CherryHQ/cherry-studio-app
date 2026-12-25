import { type Href, useRouter } from 'expo-router';
import { useState } from 'react';

import { destinations } from '@/frontend/appShell/navigation/destinations';
import { useProviderEditGuard } from '@/frontend/components/ProviderConfiguration/editing';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';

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
  const { allowNavigation, closeWithoutPrompt, requestClose } = useProviderEditGuard({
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

  const detailReturnTo = destinations.provider.returnTo(provider.id);
  function openConfiguration() {
    beforeNavigate?.();
    allowNavigation();
    router.replace(
      destinations.provider.configure({
        providerId: provider.id,
        providerName: provider.name,
        intent: shouldEnableProvider ? 'enable' : 'sync',
        returnTo: returnTo ?? detailReturnTo,
      }),
    );
  }
  function openManualAdd() {
    beforeNavigate?.();
    allowNavigation();
    router.replace(
      destinations.provider.addModels({
        providerId: provider.id,
        mode: 'manual',
        returnTo: returnTo ?? detailReturnTo,
        enableProvider: shouldEnableProvider,
      }),
    );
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
