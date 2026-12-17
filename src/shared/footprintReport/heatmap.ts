import {
  addCalendarDays,
  diffCalendarDays,
  normalizeLocalDate,
  parseLocalDateKey,
  toLocalDateKey,
} from './calendar';
import type {
  ActivityHeatmapCell,
  ActivityHeatmapModel,
  ActivityHeatmapWeek,
  BuildActivityHeatmapInput,
  HeatmapIntensity,
} from './types';

const DEFAULT_SPAN_DAYS = 365;
const MIN_SPAN_DAYS = 7;
const MAX_SPAN_DAYS = 366;

/**
 * Adaptive intensity bucketing (`0..4`) so sparse and high-volume users both see
 * clear tonal separation across `usage-level-1..4`.
 */
export function computeIntensityLevel(count: number, maxCount: number): HeatmapIntensity {
  if (!Number.isFinite(count) || count <= 0 || maxCount <= 0) return 0;
  if (maxCount <= 4) {
    return Math.min(4, Math.max(1, Math.ceil(count))) as HeatmapIntensity;
  }
  const ratio = count / maxCount;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

export function buildActivityHeatmap(input: BuildActivityHeatmapInput): ActivityHeatmapModel {
  const reference = normalizeLocalDate(input.referenceDate ?? new Date());
  const todayKey = toLocalDateKey(reference);
  const spanDays = Math.min(
    MAX_SPAN_DAYS,
    Math.max(MIN_SPAN_DAYS, Math.round(input.spanDays ?? DEFAULT_SPAN_DAYS)),
  );

  const rangeStart = addCalendarDays(reference, -(spanDays - 1));
  const startDate = toLocalDateKey(rangeStart);
  const endDate = todayKey;

  // Merge duplicate date keys cleanly into one map.
  const dayTotals = new Map<string, { requests: number; tokens: number }>();
  let earliestActiveDate: Date | null = null;

  for (const record of input.dailyRecords) {
    const parsed = parseLocalDateKey(record.date);
    if (!parsed) continue;
    const requests = Number.isFinite(record.requests)
      ? Math.max(0, Math.round(record.requests))
      : 0;
    const tokens =
      record.tokens !== undefined && Number.isFinite(record.tokens)
        ? Math.max(0, Math.round(record.tokens))
        : 0;
    const existing = dayTotals.get(record.date);
    if (existing) {
      existing.requests += requests;
      existing.tokens += tokens;
    } else {
      dayTotals.set(record.date, { requests, tokens });
    }
    if (requests > 0 && (!earliestActiveDate || parsed.getTime() < earliestActiveDate.getTime())) {
      earliestActiveDate = parsed;
    }
  }

  // Compute trailing-window counts, max, peak day, and streaks across the exact span.
  let activeDays = 0;
  let totalCollaborations = 0;
  let maxDailyCount = 0;
  let peakDay: { date: string; count: number } | null = null;
  let longestStreak = 0;
  let runningStreak = 0;

  const spanCounts: { key: string; count: number; tokens: number }[] = [];
  for (let offset = 0; offset < spanDays; offset += 1) {
    const day = addCalendarDays(rangeStart, offset);
    const key = toLocalDateKey(day);
    const entry = dayTotals.get(key);
    const count = entry?.requests ?? 0;
    const tokens = entry?.tokens ?? 0;
    spanCounts.push({ key, count, tokens });
    totalCollaborations += count;
    if (count > 0) {
      activeDays += 1;
      runningStreak += 1;
      if (runningStreak > longestStreak) longestStreak = runningStreak;
      if (count > maxDailyCount || (count === maxDailyCount && peakDay && key > peakDay.date)) {
        maxDailyCount = count;
        peakDay = { date: key, count };
      }
    } else {
      runningStreak = 0;
    }
  }

  // Current streak counts consecutive active days ending today, or ending yesterday if today is still quiet.
  let currentStreak = 0;
  const lastIndex = spanCounts.length - 1;
  if (lastIndex >= 0) {
    const anchorIndex =
      spanCounts[lastIndex]!.count > 0
        ? lastIndex
        : lastIndex > 0 && spanCounts[lastIndex - 1]!.count > 0
          ? lastIndex - 1
          : -1;
    for (let index = anchorIndex; index >= 0; index -= 1) {
      if (spanCounts[index]!.count > 0) {
        currentStreak += 1;
      } else {
        break;
      }
    }
  }

  // Days together uses the earliest recorded usage timestamp when available, falling back to earliest active day.
  let originDate: Date | null = null;
  if (
    input.firstRecordAt !== null &&
    input.firstRecordAt !== undefined &&
    Number.isFinite(input.firstRecordAt) &&
    input.firstRecordAt > 0
  ) {
    const first = normalizeLocalDate(new Date(input.firstRecordAt));
    if (first.getTime() <= reference.getTime()) {
      originDate = first;
    }
  }
  if (!originDate && earliestActiveDate && earliestActiveDate.getTime() <= reference.getTime()) {
    originDate = earliestActiveDate;
  }
  const daysTogether = originDate ? Math.max(1, diffCalendarDays(originDate, reference) + 1) : 0;

  // Align the heatmap grid to whole Sunday..Saturday week columns.
  const leadingPad = rangeStart.getDay();
  const gridStart = addCalendarDays(rangeStart, -leadingPad);
  const trailingPad = 6 - reference.getDay();
  const totalGridDays = leadingPad + spanDays + trailingPad;
  const weekCount = Math.ceil(totalGridDays / 7);

  const weeks: ActivityHeatmapWeek[] = [];
  let previousLabeledMonth: number | null = null;

  for (let weekIndex = 0; weekIndex < weekCount; weekIndex += 1) {
    const cells: ActivityHeatmapCell[] = [];
    let monthLabelIndex: number | null = null;
    const weekStartDate = addCalendarDays(gridStart, weekIndex * 7);

    for (let dayOfWeek = 0; dayOfWeek < 7; dayOfWeek += 1) {
      const cellDate = addCalendarDays(weekStartDate, dayOfWeek);
      const dateKey = toLocalDateKey(cellDate);
      const isInRange = dateKey >= startDate && dateKey <= endDate;
      const entry = isInRange ? dayTotals.get(dateKey) : undefined;
      const count = entry?.requests ?? 0;
      const tokens = entry?.tokens ?? 0;

      if (
        isInRange &&
        monthLabelIndex === null &&
        (cellDate.getDate() === 1 || (weekIndex === 0 && dayOfWeek === leadingPad))
      ) {
        const month = cellDate.getMonth();
        if (month !== previousLabeledMonth) {
          monthLabelIndex = month;
          previousLabeledMonth = month;
        }
      }

      cells.push({
        date: dateKey,
        count,
        tokens,
        level: isInRange ? computeIntensityLevel(count, maxDailyCount) : 0,
        weekIndex,
        dayOfWeek,
        isInRange,
        isToday: dateKey === todayKey,
      });
    }

    weeks.push({
      weekIndex,
      startDate: toLocalDateKey(weekStartDate),
      monthLabelIndex,
      cells,
    });
  }

  return {
    weeks,
    totalDays: spanDays,
    activeDays,
    totalCollaborations,
    daysTogether,
    currentStreak,
    longestStreak,
    maxDailyCount,
    peakDay,
    startDate,
    endDate,
  };
}
