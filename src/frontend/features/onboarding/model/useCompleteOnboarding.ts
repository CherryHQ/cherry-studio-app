import { useToast } from '@cherrystudio/ui/components';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { chatHref } from '@/frontend/appShell/navigation/chat';
import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { OnboardingModelSelection } from '@/shared/contracts/modelSetup';

export function useCompleteOnboarding() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const router = useRouter();
  const setup = useBackendModule('modelSetup');
  const { isRunning, run, cancel, activate, deactivate } = useAsyncAction({ autoActivate: false });
  useFocusEffect(
    useCallback(() => {
      activate();
      return deactivate;
    }, [activate, deactivate]),
  );

  async function complete(selection: OnboardingModelSelection) {
    const outcome = await run(({ signal }) =>
      setup.completeOnboarding({
        selection,
        signal,
        agentName: t('agent.default.name'),
      }),
    );
    if (outcome.status === 'failed')
      toast.show({ label: t('onboarding.saveFailed'), variant: 'danger' });
    if (outcome.status !== 'completed') return false;
    router.replace(chatHref({ agentId: outcome.value.agentId, kind: 'draft' }));
    return true;
  }
  return { complete, isSaving: isRunning, cancel };
}
