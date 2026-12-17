import type { RedactedFootprintSummary, RedactedOmittedField } from './types';

export const REDACTED_OMITTED_FIELDS: readonly RedactedOmittedField[] = Object.freeze([
  'transcripts',
  'prompts',
  'apiKeys',
  'filePaths',
  'urls',
  'personalIdentifiers',
]);

const MAX_DISPLAY_LABEL_CHARS = 48;

const SECRET_LIKE_PATTERNS: readonly RegExp[] = [
  /\b(?:sk|pk|rk|ak|ghp|gho|xoxb|xoxp|AIza)[-_a-zA-Z0-9]{10,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/gi,
  /\b[0-9a-f]{32,}\b/gi,
];

const URL_PATTERN = /\bhttps?:\/\/\S+/gi;
const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const UNIX_PATH_PATTERN = /(?:^|\s)\/(?:Users|home|var|tmp|private|etc|opt)\/[^\s]+/g;
const WINDOWS_PATH_PATTERN = /\b[A-Za-z]:\\[^\s]+/g;
const HTML_TAG_PATTERN = /<[^>]*>/g;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/g;

/** Truncates cleanly on Unicode code points without splitting surrogate pairs. */
export function truncateCodePoints(value: string, maxChars: number): string {
  const chars = [...value];
  if (chars.length <= maxChars) return value;
  if (maxChars <= 1) return chars.slice(0, Math.max(0, maxChars)).join('');
  return `${chars
    .slice(0, maxChars - 1)
    .join('')
    .trimEnd()}…`;
}

/**
 * Strips emails, URLs, local paths, secret tokens, HTML tags, and control chars from
 * user/provider labels before they can ever enter a report payload or Skill prompt.
 */
export function sanitizeDisplayLabel(
  raw: string | null | undefined,
  maxChars = MAX_DISPLAY_LABEL_CHARS,
): string | null {
  if (!raw) return null;
  let cleaned = raw
    .replace(HTML_TAG_PATTERN, ' ')
    .replace(URL_PATTERN, ' ')
    .replace(EMAIL_PATTERN, ' ')
    .replace(UNIX_PATH_PATTERN, ' ')
    .replace(WINDOWS_PATH_PATTERN, ' ')
    .replace(CONTROL_CHAR_PATTERN, ' ');

  for (const pattern of SECRET_LIKE_PATTERNS) {
    cleaned = cleaned.replace(pattern, ' ');
  }

  cleaned = cleaned.replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  return truncateCodePoints(cleaned, maxChars);
}

/** Sanitizes free-form editorial text returned by a Skill while keeping readable prose. */
export function sanitizeEditorialText(
  raw: string | null | undefined,
  maxChars: number,
): string | null {
  return sanitizeDisplayLabel(raw, maxChars);
}

function clampNonNegativeInt(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.round(value);
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

/** Returns a deeply cloned, privacy-redacted summary with guaranteed safe fields. */
export function redactSummaryPayload(summary: RedactedFootprintSummary): RedactedFootprintSummary {
  const safeAgentName = sanitizeDisplayLabel(summary.favoriteAgent?.name);
  const safeModelName = sanitizeDisplayLabel(summary.favoriteModel?.name);

  return {
    schemaVersion: 1,
    period: summary.period,
    periodStart: summary.periodStart,
    periodEnd: summary.periodEnd,
    locale: sanitizeDisplayLabel(summary.locale, 16) ?? 'en-US',
    daysTogether: clampNonNegativeInt(summary.daysTogether),
    activeDays: clampNonNegativeInt(summary.activeDays),
    totalCollaborations: clampNonNegativeInt(summary.totalCollaborations),
    currentStreak: clampNonNegativeInt(summary.currentStreak),
    longestStreak: clampNonNegativeInt(summary.longestStreak),
    peakDay: summary.peakDay
      ? {
          date: summary.peakDay.date,
          count: clampNonNegativeInt(summary.peakDay.count),
        }
      : null,
    favoriteAgent:
      summary.favoriteAgent && safeAgentName
        ? {
            name: safeAgentName,
            sharePercent: clampPercent(summary.favoriteAgent.sharePercent),
            collaborations: clampNonNegativeInt(summary.favoriteAgent.collaborations),
          }
        : null,
    favoriteModel:
      summary.favoriteModel && safeModelName
        ? {
            name: safeModelName,
            sharePercent: clampPercent(summary.favoriteModel.sharePercent),
            collaborations: clampNonNegativeInt(summary.favoriteModel.collaborations),
          }
        : null,
    rhythm: {
      persona: summary.rhythm.persona,
      peakHour:
        summary.rhythm.peakHour !== null &&
        Number.isInteger(summary.rhythm.peakHour) &&
        summary.rhythm.peakHour >= 0 &&
        summary.rhythm.peakHour <= 23
          ? summary.rhythm.peakHour
          : null,
      peakWindowLabel: sanitizeDisplayLabel(summary.rhythm.peakWindowLabel, 24),
    },
    creations: {
      totalCreations: clampNonNegativeInt(summary.creations.totalCreations),
      documents: clampNonNegativeInt(summary.creations.documents),
      images: clampNonNegativeInt(summary.creations.images),
      miniApps: clampNonNegativeInt(summary.creations.miniApps),
      codeTurns: clampNonNegativeInt(summary.creations.codeTurns),
    },
    privacy: {
      redacted: true,
      omittedFields: REDACTED_OMITTED_FIELDS,
    },
  };
}

const FORBIDDEN_SUMMARY_KEYS = new Set([
  'messages',
  'transcript',
  'transcripts',
  'prompt',
  'prompts',
  'content',
  'apiKey',
  'apiKeys',
  'apiKeyMasked',
  'authorization',
  'token',
  'email',
  'filePath',
  'filePaths',
]);

const SENSITIVE_VALUE_CHECKS: readonly RegExp[] = [
  /\bhttps?:\/\/\S+/i,
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
  /(?:^|\s)\/(?:Users|home|var|tmp|private|etc|opt)\/[^\s]+/,
  /\b[A-Za-z]:\\[^\s]+/,
  /\b(?:sk|pk|rk|ak|ghp|gho|xoxb|xoxp|AIza)[-_a-zA-Z0-9]{10,}\b/,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/i,
  /\b[0-9a-f]{32,}\b/i,
];

/** Defensive runtime validator ensuring no raw private keys or secret patterns leak out. */
export function assertPrivacySafeSummary(payload: unknown): void {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Footprint summary must be an object.');
  }

  const stack: unknown[] = [payload];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || typeof current !== 'object') continue;
    if (Array.isArray(current)) {
      for (const item of current) stack.push(item);
      continue;
    }
    for (const [key, value] of Object.entries(current as Record<string, unknown>)) {
      if (FORBIDDEN_SUMMARY_KEYS.has(key)) {
        throw new Error(`Forbidden private field "${key}" in footprint summary.`);
      }
      if (typeof value === 'string') {
        if (SENSITIVE_VALUE_CHECKS.some((pattern) => pattern.test(value))) {
          throw new Error(`Unredacted sensitive value detected in field "${key}".`);
        }
      } else if (value && typeof value === 'object') {
        stack.push(value);
      }
    }
  }
}
