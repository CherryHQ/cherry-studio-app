const EAS_KNOWN_PHASES = new Set([
  'START_BUILD',
  'PREPARE_PROJECT',
  'INSTALL_DEPENDENCIES',
  'PREBUILD',
  'PREPARE_CREDENTIALS',
  'CONFIGURE_PROJECT',
  'INSTALL_PODS',
  'RUN_GRADLEW',
  'RUN_FASTLANE',
  'FIND_ARTIFACTS',
  'UPLOAD_APPLICATION_ARCHIVE',
  'ON_BUILD_SUCCESS_HOOK',
  'COMPLETE_BUILD',
]);

const TIMESTAMPED_PHASE_RE =
  /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\s+\[([A-Z0-9_]+)\]/;
const PHASE_DURATION_RE =
  /^\[([A-Z0-9_]+)\].*?(?:\bDone in\s+|\btook\s+|\(|\bduration[=:]\s*)(\d+(?:\.\d+)?h|\d+(?:\.\d+)?m(?:\s*\d+(?:\.\d+)?s)?|\d+(?:\.\d+)?s|\d+(?:\.\d+)?ms)\b/i;
const XCODE_TIMING_LINE_RE =
  /^\s*([A-Za-z][A-Za-z0-9_.-]*(?:\s+[A-Za-z][A-Za-z0-9_.-]*){0,4})\s*\(\d+\s+tasks?\)\s*(?:\|\s*)?(\d+(?:\.\d+)?)\s*seconds?\s*$/i;
const IOS_SYMBOL_TIMINGS_RE = /^\[uploadIosSymbols\]\s+timings:\s+(.+)$/;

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

/**
 * Extracts wall-clock stage durations (ms) from EAS local build, Xcode Build Timing Summary,
 * and `uploadIosSymbols` log output. Never throws; returns `{}` when no markers exist.
 */
export function parseEasStageTimings(output: string): Record<string, number> {
  if (!output) return {};

  const result: Record<string, number> = {};
  let activePhase: string | null = null;
  let activeStartMs: number | null = null;
  let inXcodeTimingSummary = false;

  const lines = output.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (inXcodeTimingSummary) inXcodeTimingSummary = false;
      continue;
    }

    if (line.includes('Build Timing Summary')) {
      inXcodeTimingSummary = true;
      continue;
    }

    const tsMatch = TIMESTAMPED_PHASE_RE.exec(line);
    if (tsMatch) {
      const ts = Date.parse(tsMatch[1]!);
      const phase = tsMatch[2]!;
      if (Number.isFinite(ts) && EAS_KNOWN_PHASES.has(phase)) {
        if (activePhase !== null && activeStartMs !== null && phase !== activePhase) {
          const elapsed = Math.max(0, ts - activeStartMs);
          result[`eas.${activePhase}`] = (result[`eas.${activePhase}`] ?? 0) + elapsed;
          activePhase = phase;
          activeStartMs = ts;
        } else if (activePhase === null) {
          activePhase = phase;
          activeStartMs = ts;
        }
      }
    }

    const phaseDurationMatch = PHASE_DURATION_RE.exec(line);
    if (phaseDurationMatch) {
      const phase = phaseDurationMatch[1]!;
      const ms = parseDurationMs(phaseDurationMatch[2]!);
      if (EAS_KNOWN_PHASES.has(phase) && ms !== null) {
        result[`eas.${phase}`] = ms;
      }
    }

    if (inXcodeTimingSummary) {
      const xcodeMatch = XCODE_TIMING_LINE_RE.exec(line);
      if (xcodeMatch) {
        const taskName = xcodeMatch[1]!.trim().replace(/\s+/g, '_');
        const seconds = Number.parseFloat(xcodeMatch[2]!);
        if (Number.isFinite(seconds) && seconds >= 0) {
          result[`xcode.${taskName}`] = Math.round(seconds * 1_000);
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
          result[`iosSymbols.${key}`] = ms;
        }
      }
    }
  }

  return result;
}
