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

const TIMESTAMPED_PHASE_RE =
  /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\s+\[([A-Z0-9_]+)\]/;
const PLAIN_PHASE_RE = /^\[([A-Z0-9_]+)\](?:\s|$)/;
const PHASE_DURATION_RE =
  /^\[([A-Z0-9_]+)\].*?(?:\bDone in\s+|\btook\s+|\(|\bduration[=:]\s*)(\d+(?:\.\d+)?h|\d+(?:\.\d+)?m(?:\s*\d+(?:\.\d+)?s)?|\d+(?:\.\d+)?s|\d+(?:\.\d+)?ms)\b/i;
const XCODE_TIMING_LINE_RE =
  /^\s*([A-Za-z][A-Za-z0-9_.-]*(?:\s+[A-Za-z][A-Za-z0-9_.-]*){0,4})\s*\(\d+\s+tasks?\)\s*(?:\|\s*)?(\d+(?:\.\d+)?)\s*seconds?\s*$/i;
const IOS_SYMBOL_TIMINGS_RE = /(?:^|\s)\[uploadIosSymbols\]\s+timings:\s+(.+)$/;

function parseDurationMs(raw: string): number | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed.endsWith('ms')) {
    const val = Number.parseFloat(trimmed.slice(0, -2));
    return Number.isFinite(val) && val >= 0 ? Math.round(val) : null;
  }
  let totalMs = 0;
  let matched = false;
  const hMatch = /(\d+(?:\.\d+)?)h/.exec(trimmed);
  if (hMatch) {
    totalMs += Number.parseFloat(hMatch[1]!) * 3_600_000;
    matched = true;
  }
  const mMatch = /(\d+(?:\.\d+)?)m(?!s)/.exec(trimmed);
  if (mMatch) {
    totalMs += Number.parseFloat(mMatch[1]!) * 60_000;
    matched = true;
  }
  const sMatch = /(\d+(?:\.\d+)?)s/.exec(trimmed);
  if (sMatch) {
    totalMs += Number.parseFloat(sMatch[1]!) * 1_000;
    matched = true;
  }
  return matched && Number.isFinite(totalMs) && totalMs >= 0 ? Math.round(totalMs) : null;
}

export interface EasStageTimingTracker {
  observeLine: (rawLine: string, timestampMs?: number) => void;
  finish: (endTimestampMs?: number) => Record<string, number>;
}

/**
 * Tracks wall-clock stage durations (ms) incrementally as EAS local build lines stream in,
 * so early phases survive output tail truncation and plain `[PHASE]` lines without timestamps
 * are measured accurately.
 */
export function createEasStageTimingTracker(): EasStageTimingTracker {
  const livePhaseDurations: Record<string, number> = {};
  const explicitTimings: Record<string, number> = {};
  let activePhase: string | null = null;
  let activeStartMs: number | null = null;
  let inXcodeTimingSummary = false;
  let closed = false;

  const transitionPhase = (phase: string, ts: number) => {
    if (!Number.isFinite(ts) || !EAS_KNOWN_PHASES.has(phase)) return;
    if (activePhase !== null && activeStartMs !== null && phase !== activePhase) {
      const elapsed = Math.max(0, ts - activeStartMs);
      const key = `eas.${activePhase}`;
      livePhaseDurations[key] = (livePhaseDurations[key] ?? 0) + elapsed;
      activePhase = phase;
      activeStartMs = ts;
    } else if (activePhase === null) {
      activePhase = phase;
      activeStartMs = ts;
    }
  };

  return {
    observeLine(rawLine: string, timestampMs?: number) {
      const line = rawLine.trim();
      if (!line) {
        if (inXcodeTimingSummary) inXcodeTimingSummary = false;
        return;
      }

      if (line.includes('Build Timing Summary')) {
        inXcodeTimingSummary = true;
        return;
      }

      const tsMatch = TIMESTAMPED_PHASE_RE.exec(line);
      if (tsMatch) {
        transitionPhase(tsMatch[2]!, Date.parse(tsMatch[1]!));
      } else if (timestampMs !== undefined) {
        const plainMatch = PLAIN_PHASE_RE.exec(line);
        if (plainMatch) {
          transitionPhase(plainMatch[1]!, timestampMs);
        }
      }

      const phaseDurationMatch = PHASE_DURATION_RE.exec(line);
      if (phaseDurationMatch) {
        const phase = phaseDurationMatch[1]!;
        const ms = parseDurationMs(phaseDurationMatch[2]!);
        if (EAS_KNOWN_PHASES.has(phase) && ms !== null) {
          explicitTimings[`eas.${phase}`] = ms;
        }
      }

      if (inXcodeTimingSummary) {
        const xcodeMatch = XCODE_TIMING_LINE_RE.exec(line);
        if (xcodeMatch) {
          const taskName = xcodeMatch[1]!.trim().replace(/\s+/g, '_');
          const seconds = Number.parseFloat(xcodeMatch[2]!);
          if (Number.isFinite(seconds) && seconds >= 0) {
            explicitTimings[`xcode.${taskName}`] = Math.round(seconds * 1_000);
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
            explicitTimings[`iosSymbols.${key}`] = ms;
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
      return { ...livePhaseDurations, ...explicitTimings };
    },
  };
}

/**
 * Extracts wall-clock stage durations (ms) from EAS local build, Xcode Build Timing Summary,
 * and `uploadIosSymbols` log output. Never throws; returns `{}` when no markers exist.
 */
export function parseEasStageTimings(output: string): Record<string, number> {
  if (!output) return {};

  const tracker = createEasStageTimingTracker();
  for (const rawLine of output.split(/\r?\n/)) {
    tracker.observeLine(rawLine);
  }
  return tracker.finish();
}
