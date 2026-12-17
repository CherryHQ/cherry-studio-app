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

const SENSITIVE_PATTERNS: readonly RegExp[] = [
  /\b[a-z][a-z\d+.-]*:\/\/\S+/i,
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
  // A path may contain spaces. Drop the rest of the label once a path starts,
  // but retain ordinary provider/model identifiers containing a slash.
  /(?:^|[^\p{L}\p{N}_])(?:~?\/(?=\S)|[a-z]:[\\/]|\\\\)[\s\S]*/iu,
  /\b(?:sk|pk|rk|ak|ghp|gho|xoxb|xoxp|AIza)[-_a-zA-Z0-9]{10,}\b/,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/i,
  /\b[0-9a-f]{32,}\b/i,
];

const SANITIZE_PATTERNS: readonly RegExp[] = [
  /<[^>]*>/g,
  /[\u0000-\u001f\u007f]/g,
  ...SENSITIVE_PATTERNS.map((pattern) => new RegExp(pattern.source, `${pattern.flags}g`)),
];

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
  let cleaned = raw;
  for (const pattern of SANITIZE_PATTERNS) {
    cleaned = cleaned.replace(pattern, ' ');
  }
  cleaned = cleaned.replace(/\s+/g, ' ').trim();
  return cleaned ? truncateCodePoints(cleaned, maxChars) : null;
}

/** Sanitizes free-form editorial text returned by a Skill while keeping readable prose. */
export const sanitizeEditorialText = (
  raw: string | null | undefined,
  maxChars: number,
): string | null => sanitizeDisplayLabel(raw, maxChars);

const clampNonNegativeInt = (value: number): number =>
  Number.isFinite(value) && value > 0 ? Math.round(value) : 0;

const clampPercent = (value: number): number =>
  Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : 0;

function redactRanked(
  ranked: RedactedFootprintSummary['favoriteAgent'],
): RedactedFootprintSummary['favoriteAgent'] {
  const safeName = sanitizeDisplayLabel(ranked?.name);
  if (!ranked || !safeName) return null;
  return {
    name: safeName,
    sharePercent: clampPercent(ranked.sharePercent),
    collaborations: clampNonNegativeInt(ranked.collaborations),
  };
}

/** Returns a deeply cloned, privacy-redacted summary with guaranteed safe fields. */
export function redactSummaryPayload(summary: RedactedFootprintSummary): RedactedFootprintSummary {
  const peakHour =
    summary.rhythm.peakHour !== null &&
    Number.isInteger(summary.rhythm.peakHour) &&
    summary.rhythm.peakHour >= 0 &&
    summary.rhythm.peakHour <= 23
      ? summary.rhythm.peakHour
      : null;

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
      ? { date: summary.peakDay.date, count: clampNonNegativeInt(summary.peakDay.count) }
      : null,
    favoriteAgent: redactRanked(summary.favoriteAgent),
    favoriteModel: redactRanked(summary.favoriteModel),
    rhythm: {
      sampleCount: clampNonNegativeInt(summary.rhythm.sampleCount),
      persona: summary.rhythm.persona,
      peakHour,
      peakWindowLabel: sanitizeDisplayLabel(summary.rhythm.peakWindowLabel, 24),
    },
    creations: {
      totalCreations: clampNonNegativeInt(summary.creations.totalCreations),
      ...(summary.creations.documents
        ? { documents: clampNonNegativeInt(summary.creations.documents) }
        : {}),
      images: clampNonNegativeInt(summary.creations.images),
      miniApps: clampNonNegativeInt(summary.creations.miniApps),
      ...(summary.creations.codeTurns
        ? { codeTurns: clampNonNegativeInt(summary.creations.codeTurns) }
        : {}),
    },
    privacy: {
      redacted: true,
      omittedFields: REDACTED_OMITTED_FIELDS,
    },
  };
}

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
      stack.push(...current);
      continue;
    }
    for (const [key, value] of Object.entries(current as Record<string, unknown>)) {
      if (FORBIDDEN_SUMMARY_KEYS.has(key)) {
        throw new Error(`Forbidden private field "${key}" in footprint summary.`);
      }
      if (typeof value === 'string') {
        if (SENSITIVE_PATTERNS.some((pattern) => pattern.test(value))) {
          throw new Error(`Unredacted sensitive value detected in field "${key}".`);
        }
      } else if (value && typeof value === 'object') {
        stack.push(value);
      }
    }
  }
}
