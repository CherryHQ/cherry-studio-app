import { useToast } from '@cherrystudio/ui/components';
import { useFocusEffect, useRouter } from 'expo-router';
import { useIsFocused } from 'expo-router/react-navigation';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useMultiplePreferences } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { PreferenceSchema } from '@/shared/data/preference/preferenceSchema';

export type OnboardingStatus = PreferenceSchema['app.onboarding.status'];
const PREFERENCES = {
  status: 'app.onboarding.status',
  guidanceSeen: 'app.background_run_guidance.seen',
} as const;

export function useOnboardingProgress() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const router = useRouter();
  const [{ status }, save] = useMultiplePreferences(PREFERENCES);
  const [saveFailed, setSaveFailed] = useState(false);
  const { isRunning: isSaving, isActive, run } = useAsyncAction();
  const isFocused = useIsFocused();
  const focused = useRef(isFocused);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      return () => {
        focused.current = false;
      };
    }, []),
  );
  const advance = useCallback(
    async (next: OnboardingStatus) => {
      const outcome = await run(async ({ isCurrent }) => {
        setSaveFailed(false);
        try {
          await save(
            { status: next, ...(next === 'login' ? { guidanceSeen: true } : {}) },
            { optimistic: false },
          );
          return true;
        } catch {
          if (isCurrent()) {
            setSaveFailed(true);
            toast.show({ label: t('onboarding.saveFailed'), variant: 'danger' });
          }
          return false;
        }
      });
      return outcome.status === 'completed' && outcome.value;
    },
    [run, save, t, toast],
  );
  const skip = async () => {
    if ((await advance('skipped')) && isActive() && focused.current) router.replace('/');
  };
  return { advance, skip, isFocused, isSaving, saveFailed, status };
}

export type OnboardingProgress = ReturnType<typeof useOnboardingProgress>;
