import { formatStorageSize } from '@/frontend/appShell/backup';
import type { Translate } from '@/frontend/i18n';

const KIBIBYTE = 1024;
const MEBIBYTE = KIBIBYTE * 1024;
const GIBIBYTE = MEBIBYTE * 1024;

/** Formats byte counts using localized B / KB / MB / GB units, reporting `0 B` for empty or invalid values. */
export function formatLocalStorageSize(bytes: number, t: Translate, language: string): string {
  const safeBytes = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;

  if (safeBytes < KIBIBYTE) {
    return t('settings.data.localStorage.sizeBytes', {
      size: Math.round(safeBytes).toLocaleString(language),
    });
  }

  if (safeBytes < GIBIBYTE) return formatStorageSize(safeBytes, t, language);

  return t('settings.data.localStorage.sizeGb', {
    size: (safeBytes / GIBIBYTE).toLocaleString(language, { maximumFractionDigits: 2 }),
  });
}
