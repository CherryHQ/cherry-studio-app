import type { MenuItem } from '@cherrystudio/ui/components';
import { useMemo } from 'react';

import { useI18n } from '@/frontend/i18n';
import { APP_LANGUAGES, type AppLanguage } from '@/shared/utils/languages';

/** Shared tap-menu choices for message and Skill translation. Opening the menu makes no request. */
export function useTranslationLanguageMenu({
  onSelect,
  selectedLanguage,
}: {
  onSelect: (language: AppLanguage) => void;
  /** Undefined follows the app language; null leaves every choice unchecked. */
  selectedLanguage?: AppLanguage | null;
}): readonly MenuItem[] {
  const { locale } = useI18n();
  const highlightedLanguage = selectedLanguage === undefined ? locale : selectedLanguage;

  return useMemo(
    () =>
      APP_LANGUAGES.map(({ label, value }) => ({
        checked: value === highlightedLanguage,
        id: `translation-language-${value}`,
        label,
        // Selecting the checked language also starts or retries translation.
        onPress: () => onSelect(value),
      })),
    [highlightedLanguage, onSelect],
  );
}
