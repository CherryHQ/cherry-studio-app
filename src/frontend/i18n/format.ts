import type { AppLanguage } from '@/shared/utils/languages';

// Reuse the quota display's bound on formatter caches across features.
// A device time zone change must not leave local dates in the previous zone.
const MAX_FORMATTERS = 32;
const numbers = new Map<string, Intl.NumberFormat>();
const dates = new Map<string, Intl.DateTimeFormat>();

function cached<T>(cache: Map<string, T>, key: string, create: () => T): T {
  const existing = cache.get(key);
  if (existing) return existing;
  const value = create();
  if (cache.size === MAX_FORMATTERS) cache.clear();
  cache.set(key, value);
  return value;
}

function createLocaleFormat(locale: AppLanguage) {
  function numberFormatter(options?: Intl.NumberFormatOptions) {
    const key = options ? JSON.stringify([locale, options]) : locale;
    return cached(numbers, key, () => new Intl.NumberFormat(locale, options));
  }

  function dateFormatter(options: Intl.DateTimeFormatOptions) {
    const timeZone = options.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    const key = JSON.stringify([locale, timeZone, options]);
    return cached(dates, key, () => new Intl.DateTimeFormat(locale, options));
  }

  return {
    numberFormatter,
    dateFormatter,
    number: (value: number, options?: Intl.NumberFormatOptions) =>
      numberFormatter(options).format(value),
    percent: (ratio: number, options?: Intl.NumberFormatOptions) =>
      numberFormatter({ ...options, style: 'percent' }).format(ratio),
    date: (value: Date | number, options: Intl.DateTimeFormatOptions) =>
      dateFormatter(options).format(value),
    dateTime: (value: Date) => value.toLocaleString(locale),
  };
}

export type LocaleFormat = ReturnType<typeof createLocaleFormat>;

// Only resolved, supported app languages arrive here. Keep one stable object per language.
const formats = new Map<AppLanguage, LocaleFormat>();

export function formatForLocale(locale: AppLanguage): LocaleFormat {
  let format = formats.get(locale);
  if (!format) {
    format = createLocaleFormat(locale);
    formats.set(locale, format);
  }
  return format;
}
