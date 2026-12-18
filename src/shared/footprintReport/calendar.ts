import type { FootprintPeriod, PeriodWindow } from './types';

const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

/** Noon normalization keeps local calendar math stable across DST transitions. */
export function normalizeLocalDate(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0, 0);
}

export function toLocalDateKey(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseLocalDateKey(dateKey: string): Date | null {
  const match = DATE_KEY_PATTERN.exec(dateKey);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const candidate = new Date(year, month - 1, day, 12, 0, 0, 0);
  if (
    candidate.getFullYear() !== year ||
    candidate.getMonth() !== month - 1 ||
    candidate.getDate() !== day
  ) {
    return null;
  }
  return candidate;
}

export function addCalendarDays(date: Date, days: number): Date {
  const result = normalizeLocalDate(date);
  result.setDate(result.getDate() + days);
  return result;
}

/** Whole calendar days from `earlier` to `later` (local date math, DST-safe). */
export function diffCalendarDays(earlier: Date, later: Date): number {
  const utcA = Date.UTC(earlier.getFullYear(), earlier.getMonth(), earlier.getDate());
  const utcB = Date.UTC(later.getFullYear(), later.getMonth(), later.getDate());
  return Math.round((utcB - utcA) / MS_PER_DAY);
}

/** Local start/end boundaries for a Footprint report period ending on `referenceDate`. */
export function resolvePeriodWindow(
  period: FootprintPeriod,
  referenceDate: Date = new Date(),
): PeriodWindow {
  const endNoon = normalizeLocalDate(referenceDate);
  const lookbackDays =
    period === 'daily' ? 0 : period === 'weekly' ? 6 : period === 'monthly' ? 29 : 364;
  const startNoon = addCalendarDays(endNoon, -lookbackDays);

  const startBoundary = new Date(
    startNoon.getFullYear(),
    startNoon.getMonth(),
    startNoon.getDate(),
    0,
    0,
    0,
    0,
  );
  const nextDayBoundary = new Date(
    endNoon.getFullYear(),
    endNoon.getMonth(),
    endNoon.getDate() + 1,
    0,
    0,
    0,
    0,
  );

  return {
    period,
    startDate: toLocalDateKey(startNoon),
    endDate: toLocalDateKey(endNoon),
    fromMs: startBoundary.getTime(),
    toMs: nextDayBoundary.getTime() - 1,
  };
}

/** Trailing 365-day local window strictly within `AI_USAGE_RECORD_MAX_RANGE_DAYS` (366). */
export function resolveTrailingYearWindow(referenceDate: Date = new Date()): {
  from: number;
  to: number;
} {
  const window = resolvePeriodWindow('yearly', referenceDate);
  return { from: window.fromMs, to: window.toMs };
}

/** ISO-8601 week number (`1..53`) for a local calendar date. */
export function getIsoWeekNumber(date: Date): number {
  const utc = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  return Math.ceil(((utc.getTime() - yearStart.getTime()) / MS_PER_DAY + 1) / 7);
}
