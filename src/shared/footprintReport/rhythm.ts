import type { HourlyRhythmSummary, PeakRhythmPersonaId } from './types';

function formatTwoDigits(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

export function formatHourWindow(startHour: number, spanHours = 2): string {
  const start = ((startHour % 24) + 24) % 24;
  const end = (start + spanHours) % 24;
  return `${formatTwoDigits(start)}–${end === 0 ? '24:00' : formatTwoDigits(end)}`;
}

/** Maps a local hour (`0..23`) to its editorial rhythm persona. */
export function personaForHour(hour: number): PeakRhythmPersonaId {
  if (hour >= 5 && hour <= 8) return 'early_bird';
  if (hour >= 9 && hour <= 11) return 'morning_maker';
  if (hour >= 12 && hour <= 17) return 'afternoon_builder';
  if (hour >= 18 && hour <= 21) return 'evening_thinker';
  return 'night_owl';
}

function extractHour(timestamp: string | number, fixedUtcOffsetMinutes?: number): number | null {
  const ms = typeof timestamp === 'number' ? timestamp : Date.parse(timestamp);
  if (!Number.isFinite(ms)) return null;
  if (fixedUtcOffsetMinutes !== undefined) {
    const shifted = new Date(ms + fixedUtcOffsetMinutes * 60_000);
    return shifted.getUTCHours();
  }
  return new Date(ms).getHours();
}

/**
 * Classifies active rhythm from local invocation timestamps into 24 hourly buckets,
 * a peak 2-hour creative window, and a persona badge.
 */
export function classifyPeakRhythm(
  timestamps: readonly (string | number)[],
  options?: { fixedUtcOffsetMinutes?: number },
): HourlyRhythmSummary {
  const buckets = Array.from({ length: 24 }, () => 0);
  let sampleCount = 0;

  for (const timestamp of timestamps) {
    const hour = extractHour(timestamp, options?.fixedUtcOffsetMinutes);
    if (hour === null || hour < 0 || hour > 23) continue;
    buckets[hour] = (buckets[hour] ?? 0) + 1;
    sampleCount += 1;
  }

  if (sampleCount === 0) {
    return {
      persona: 'balanced',
      peakHour: null,
      peakWindowStart: null,
      peakWindowEnd: null,
      peakWindowLabel: null,
      sampleCount: 0,
      bucketCounts: buckets,
    };
  }

  // Find peak single hour and peak contiguous 2-hour window.
  let peakHour = 0;
  let peakHourCount = -1;
  let bestWindowStart = 0;
  let bestWindowCount = -1;
  let activeHours = 0;

  for (let hour = 0; hour < 24; hour += 1) {
    const count = buckets[hour] ?? 0;
    if (count > 0) activeHours += 1;
    if (count > peakHourCount) {
      peakHourCount = count;
      peakHour = hour;
    }
    const pairCount = count + (buckets[(hour + 1) % 24] ?? 0);
    if (pairCount > bestWindowCount) {
      bestWindowCount = pairCount;
      bestWindowStart = hour;
    }
  }

  // If activity is spread evenly across many hours without a clear peak, classify as balanced.
  const peakShare = peakHourCount / sampleCount;
  const isFlatDistribution = activeHours >= 8 && peakShare < 0.12;
  const persona: PeakRhythmPersonaId = isFlatDistribution ? 'balanced' : personaForHour(peakHour);

  return {
    persona,
    peakHour,
    peakWindowStart: bestWindowStart,
    peakWindowEnd: (bestWindowStart + 2) % 24,
    peakWindowLabel: formatHourWindow(bestWindowStart, 2),
    sampleCount,
    bucketCounts: buckets,
  };
}
