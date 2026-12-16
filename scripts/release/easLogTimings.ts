import { closeSync, fstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';

const EAS_KNOWN_PHASES = new Set([
  'READ_APP_CONFIG',
  'READ_EAS_JSON',
  'READ_PACKAGE_JSON',
  'RUN_EXPO_DOCTOR',
  'SET_UP_BUILD_ENVIRONMENT',
  'START_BUILD',
  'INSTALL_CUSTOM_TOOLS',
  'PREPARE_PROJECT',
  'RESTORE_CACHE',
  'INSTALL_DEPENDENCIES',
  'EAS_BUILD_INTERNAL',
  'PREBUILD',
  'PREPARE_CREDENTIALS',
  'CONFIGURE_ANDROID_VERSION',
  'CALCULATE_EXPO_UPDATES_RUNTIME_VERSION',
  'CONFIGURE_EXPO_UPDATES',
  'EAGER_BUNDLE',
  'SAVE_CACHE',
  'CACHE_STATS',
  'UPLOAD_ARTIFACTS',
  'UPLOAD_APPLICATION_ARCHIVE',
  'UPLOAD_EMBEDDED_BUNDLE',
  'UPLOAD_BUILD_ARTIFACTS',
  'PREPARE_ARTIFACTS',
  'CLEAN_UP_CREDENTIALS',
  'COMPLETE_BUILD',
  'FAIL_BUILD',
  'FIX_GRADLEW',
  'RUN_GRADLEW',
  'GRADLE_BUILD_PROFILE',
  'INSTALL_PODS',
  'CONFIGURE_PROJECT',
  'CONFIGURE_XCODE_PROJECT',
  'RUN_FASTLANE',
  'PARSE_XCACTIVITYLOG',
  'PRE_INSTALL_HOOK',
  'POST_INSTALL_HOOK',
  'PRE_UPLOAD_ARTIFACTS_HOOK',
  'ON_BUILD_SUCCESS_HOOK',
  'ON_BUILD_ERROR_HOOK',
  'ON_BUILD_COMPLETE_HOOK',
  'ON_BUILD_CANCEL_HOOK',
  'FIND_ARTIFACTS',
  'COMPLETE_JOB',
]);

const PLAIN_PHASE_RE = /^\[([A-Z0-9_]+)\](?:\s|$)/;
const IOS_SYMBOL_TIMINGS_RE = /(?:^|\s)\[uploadIosSymbols\]\s+timings:\s+(.+)$/;

function parseDurationMs(raw: string): number | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed.endsWith('ms')) {
    const val = Number.parseFloat(trimmed.slice(0, -2));
    return Number.isFinite(val) && val >= 0 ? Math.round(val) : null;
  }
  if (trimmed.endsWith('s')) {
    const val = Number.parseFloat(trimmed.slice(0, -1));
    return Number.isFinite(val) && val >= 0 ? Math.round(val * 1_000) : null;
  }
  return null;
}

export interface EasStageTimingTracker {
  observeLine: (rawLine: string, timestampMs?: number) => void;
  finish: (endTimestampMs?: number) => Record<string, number>;
}

/**
 * Tracks approximate EAS stage durations (ms) from streamed `[PHASE]` lines and
 * exact phase timings emitted by `[uploadIosSymbols] timings:`.
 */
export function createEasStageTimingTracker(): EasStageTimingTracker {
  const livePhaseDurations: Record<string, number> = {};
  const symbolTimings: Record<string, number> = {};
  let activePhase: string | null = null;
  let activeStartMs: number | null = null;
  let closed = false;

  return {
    observeLine(rawLine: string, timestampMs?: number) {
      const line = rawLine.trim();
      if (!line) return;

      if (timestampMs !== undefined && Number.isFinite(timestampMs)) {
        const plainMatch = PLAIN_PHASE_RE.exec(line);
        const phase = plainMatch?.[1];
        if (phase && EAS_KNOWN_PHASES.has(phase)) {
          if (activePhase !== null && activeStartMs !== null && phase !== activePhase) {
            const elapsed = Math.max(0, timestampMs - activeStartMs);
            const key = `eas.${activePhase}`;
            livePhaseDurations[key] = (livePhaseDurations[key] ?? 0) + elapsed;
            activePhase = phase;
            activeStartMs = timestampMs;
          } else if (activePhase === null) {
            activePhase = phase;
            activeStartMs = timestampMs;
          }
        }
      }

      const symMatch = IOS_SYMBOL_TIMINGS_RE.exec(line);
      if (symMatch) {
        for (const token of symMatch[1]!.split(/\s+/)) {
          const eqIdx = token.indexOf('=');
          if (eqIdx <= 0) continue;
          const key = token.slice(0, eqIdx);
          const ms = parseDurationMs(token.slice(eqIdx + 1));
          if (key && ms !== null) {
            symbolTimings[`iosSymbols.${key}`] = ms;
          }
        }
      }
    },

    finish(endTimestampMs?: number): Record<string, number> {
      if (
        !closed &&
        endTimestampMs !== undefined &&
        Number.isFinite(endTimestampMs) &&
        activePhase !== null &&
        activeStartMs !== null
      ) {
        const elapsed = Math.max(0, endTimestampMs - activeStartMs);
        const key = `eas.${activePhase}`;
        livePhaseDurations[key] = (livePhaseDurations[key] ?? 0) + elapsed;
        closed = true;
      }
      return { ...livePhaseDurations, ...symbolTimings };
    },
  };
}

export interface XcodeCompilationCacheMetrics {
  cacheHits?: number;
  cacheableTasks?: number;
  cacheHitRate?: number;
  cacheMetricsAvailable: boolean;
}

// SwiftBuild reports a combined total. Prefer it over per-language summaries and
// keep only the last observation of each kind when a log repeats the diagnostics.
export function parseXcodeCompilationCacheMetrics(logText: string): XcodeCompilationCacheMetrics {
  const summaries = new Map<string, { hits: number; total: number }>();
  for (const line of logText.split(/\r?\n/)) {
    const ratio = /\b(\d+)\s+hits?\s*\/\s*(\d+)\s+(?:cacheable\s+)?tasks?\b/i.exec(line);
    const language = /\b(swift|clang)\b/i.exec(line)?.[1].toLowerCase();
    let hits: number;
    let total: number;
    if (ratio) {
      hits = Number(ratio[1]);
      total = Number(ratio[2]);
    } else {
      if (!/\b(?:compilation|swift|clang)\s+cache\b/i.test(line)) continue;
      const counts =
        /\b(\d+)\s+hits?\s*[,/]\s*(\d+)\s+miss(?:es)?\b/i.exec(line) ??
        /\bhits?\s*[:=]\s*(\d+)\s*,?\s*(?:cache\s+)?miss(?:es)?\s*[:=]\s*(\d+)\b/i.exec(line);
      if (!counts) continue;
      hits = Number(counts[1]);
      total = hits + Number(counts[2]);
    }
    if (Number.isSafeInteger(total) && hits <= total) {
      summaries.set(language ?? 'combined', { hits, total });
    }
  }
  if (!summaries.size) return { cacheMetricsAvailable: false };
  const { hits, total } =
    summaries.get('combined') ??
    [...summaries.values()].reduce((sum, entry) => ({
      hits: sum.hits + entry.hits,
      total: sum.total + entry.total,
    }));
  return {
    cacheMetricsAvailable: true,
    cacheHits: hits,
    cacheableTasks: total,
    ...(total ? { cacheHitRate: hits / total } : {}),
  };
}

export function readXcodeCompilationCacheMetrics(workdir: string): XcodeCompilationCacheMetrics {
  const logsDir = join(workdir, 'logs');
  const tails: string[] = [];
  try {
    const logs = readdirSync(logsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.log'))
      .slice(-8);
    for (const log of logs) {
      try {
        const fd = openSync(join(logsDir, log.name), 'r');
        try {
          const size = fstatSync(fd).size;
          const tail = Buffer.alloc(Math.min(size, 512 * 1024));
          const bytes = readSync(fd, tail, 0, tail.length, size - tail.length);
          const text = tail.toString('utf8', 0, bytes);
          // Never interpret a partial leading count as a smaller hit count.
          tails.push(size > tail.length ? text.slice(text.indexOf('\n') + 1 || text.length) : text);
        } finally {
          closeSync(fd);
        }
      } catch {
        // Missing or rotated logs cannot invalidate a signed artifact.
      }
    }
  } catch {
    return { cacheMetricsAvailable: false };
  }
  return parseXcodeCompilationCacheMetrics(tails.join('\n'));
}
