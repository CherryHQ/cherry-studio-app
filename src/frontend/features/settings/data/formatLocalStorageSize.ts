import type { TFunction } from 'i18next';

const KIBIBYTE = 1024;
const MEBIBYTE = KIBIBYTE * 1024;
const GIBIBYTE = MEBIBYTE * 1024;

/** Formats byte counts using localized B / KB / MB / GB units, reporting `0 B` for empty or invalid values. */
export function formatLocalStorageSize(bytes: number, t: TFunction, language: string): string {
  const safeBytes = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;

  if (safeBytes < KIBIBYTE) {
    return t('settings.data.localStorage.sizeBytes', {
      size: Math.round(safeBytes).toLocaleString(language),
    });
  }

  if (safeBytes < MEBIBYTE) {
    return t('backup.details.sizeValueKb', {
      size: (safeBytes / KIBIBYTE).toLocaleString(language, { maximumFractionDigits: 1 }),
    });
  }

  if (safeBytes < GIBIBYTE) {
    return t('backup.details.sizeValue', {
      size: (safeBytes / MEBIBYTE).toLocaleString(language, { maximumFractionDigits: 1 }),
    });
  }

  return t('settings.data.localStorage.sizeGb', {
    size: (safeBytes / GIBIBYTE).toLocaleString(language, { maximumFractionDigits: 2 }),
  });
}
