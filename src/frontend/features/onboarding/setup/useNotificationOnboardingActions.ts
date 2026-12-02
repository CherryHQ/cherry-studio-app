import { useToast } from '@cherrystudio/ui/components';
import { getPermissionsAsync, requestPermissionsAsync } from 'expo-notifications';
import { useTranslation } from 'react-i18next';

import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { NotificationPermissionStatusLike } from '@/shared/notifications/notificationPermission';

import type { OnboardingProgress } from './useOnboardingProgress';

type NotificationAction = 'settings' | 'permission';

export function useNotificationOnboardingActions({
  progress,
  notifications,
  setPermission,
}: {
  progress: OnboardingProgress;
  notifications: boolean;
  setPermission: (permission: NotificationPermissionStatusLike) => void;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const {
    cancel,
    getState,
    isActive,
    isRunning: isActing,
    run,
  } = useAsyncAction<NotificationAction>();

  const perform = async (
    kind: NotificationAction,
    work: (isCurrent: () => boolean) => Promise<unknown>,
  ) => {
    if (progress.isSaving) return;
    await run(
      async ({ isCurrent }) => {
        try {
          await work(isCurrent);
        } catch {
          if (isCurrent()) toast.show({ label: t('onboarding.saveFailed'), variant: 'danger' });
        }
      },
      { kind },
    );
  };

  const act = (work: () => Promise<unknown>) => perform('settings', work);
  const continueOnboarding = () =>
    perform('permission', async (isCurrent) => {
      if (notifications) {
        let next = await getPermissionsAsync();
        if (!isCurrent()) return;
        if (next.status === 'undetermined') {
          next = await requestPermissionsAsync();
          if (!isCurrent()) return;
        }
        setPermission(next);
      }
      await progress.advance('login');
    });

  const skip = async () => {
    if (!isActive() || progress.isSaving) return;
    const action = getState();
    if (action.status === 'running' && action.kind === 'permission') cancel();
    await progress.advance('login');
  };

  return { act, continue: continueOnboarding, skip, isActing };
}
