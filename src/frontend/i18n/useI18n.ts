import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { resolveAppLanguage } from '@/shared/utils/languages';

import { formatForLocale } from './format';
import { loadLocaleCatalog } from './resources';
import type { Translate } from './translation';

export function useI18n() {
  // The recovery screen can mount before bootstrap has initialized the catalog.
  const { i18n, ready, t } = useTranslation(undefined, { useSuspense: false });
  const locale = resolveAppLanguage(i18n?.resolvedLanguage ?? i18n?.language);
  const translate: Translate = useCallback(
    (key: string, values?: Record<string, string | number>) => {
      // A voice preview needs a plain sample in the voice's language without
      // changing the app language or loading other catalogs at startup.
      if (typeof values?.locale === 'string') {
        const language = resolveAppLanguage(null, [values.locale, locale]);
        return loadLocaleCatalog(language)[key];
      }
      return values ? t(key, values) : t(key);
    },
    [locale, t],
  );
  return { t: translate, locale, ready, format: formatForLocale(locale) };
}
