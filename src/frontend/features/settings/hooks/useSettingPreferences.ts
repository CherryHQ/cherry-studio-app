import { useToast } from '@cherrystudio/ui/components';
import { useThemeTransition } from '@cherrystudio/ui/motion';
import { applyThemeMode } from '@cherrystudio/ui/utils';
import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { useMultiplePreferences } from '@/frontend/data/hooks';
import { resolveLanguage } from '@/frontend/i18n';
import { type LanguageVarious, ThemeMode } from '@/shared/data/preference';
import { APP_LANGUAGES } from '@/shared/utils/languages';

const preferenceMapping = {
  language: 'app.language',
  themeMode: 'ui.theme_mode',
} as const;

export function useSettingPreferences() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [preferences, setPreferences] = useMultiplePreferences(preferenceMapping);
  const persistenceVersionRef = useRef(0);
  const transitionTheme = useThemeTransition();
  const languageValue: LanguageVarious | 'system' =
    preferences.language == null ? 'system' : resolveLanguage(preferences.language);

  const handleThemeModeChange = useCallback(
    (nextThemeMode: ThemeMode) => {
      // `getChangedKeys` drops no-op writes as well, but by the time it runs the
      // snapshot is already up — re-tapping the current swatch would play a fade
      // over nothing.
      if (nextThemeMode === preferences.themeMode) {
        return;
      }

      // Read rather than snapshotted into a ref because `enqueueUpdate` chains
      // `runUpdate` onto `updateTail`: even the optimistic cache write lands a
      // microtask later, so this closure still sees the pre-tap value. It can drift
      // from the service's own `previousValues` only when two writes fail back to
      // back with a tap in between, the same exposure `FontSizeSettingsScreen` has.
      const previousThemeMode = preferences.themeMode;
      const persistenceVersion = ++persistenceVersionRef.current;

      transitionTheme(() => applyThemeMode(nextThemeMode));

      void setPreferences({ themeMode: nextThemeMode }, { optimistic: true }).catch(() => {
        if (persistenceVersion !== persistenceVersionRef.current) {
          return;
        }

        // Deliberately not wrapped in a transition. A failed write should read as a
        // failure, not as another polished crossfade.
        applyThemeMode(previousThemeMode);
        toast.show({ label: t('settings.appearance.saveFailed'), variant: 'danger' });
      });
    },
    [preferences.themeMode, setPreferences, t, toast, transitionTheme],
  );

  const handleLanguageChange = useCallback(
    (nextLanguage: LanguageVarious | 'system') => {
      void setPreferences({ language: nextLanguage === 'system' ? null : nextLanguage }).catch(
        () => {
          toast.show({ label: t('settings.language.saveFailed'), variant: 'danger' });
        },
      );
    },
    [setPreferences, t, toast],
  );

  return {
    language: {
      options: [
        { label: t('settings.language.system'), value: 'system' as const },
        ...APP_LANGUAGES,
      ],
      value: languageValue,
      onValueChange: handleLanguageChange,
    },
    theme: {
      value: preferences.themeMode,
      onValueChange: handleThemeModeChange,
    },
  };
}
