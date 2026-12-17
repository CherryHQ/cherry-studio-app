import {
  DEFAULT_MINI_APP_ICON,
  DEFAULT_MINI_APP_TONE,
  MINI_APP_BADGE_TONES,
  MINI_APP_ICON_IDS,
  MINI_APP_MAX_DESCRIPTION_LENGTH,
  MINI_APP_MAX_HTML_BYTES,
  MINI_APP_MAX_KEY_LENGTH,
  MINI_APP_MAX_NAME_LENGTH,
  MINI_APP_MAX_ROW_ID_LENGTH,
  MINI_APP_MAX_SUMMARY_LENGTH,
  MINI_APP_MAX_TABLE_NAME_LENGTH,
  MINI_APP_MAX_VALUE_BYTES,
  MiniAppProtocolError,
  type MiniAppBadgeTone,
  type MiniAppIconId,
  type MiniAppJsonObject,
  type MiniAppJsonValue,
} from './types';

const ICON_SET = new Set<string>(MINI_APP_ICON_IDS);
const TONE_SET = new Set<string>(MINI_APP_BADGE_TONES);
const TABLE_NAME_RE = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
const APP_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_JSON_DEPTH = 16;

/** Exact UTF-8 byte length without relying on Buffer or TextEncoder globals. */
export function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/** Deterministic dual-lane FNV-1a hex fingerprint (16 lowercase hex chars), zero crypto deps. */
export function computeContentHash(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code ^ (index & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${part1}${part2}`;
}

export function normalizeMiniAppIcon(icon: unknown): MiniAppIconId {
  if (typeof icon === 'string' && ICON_SET.has(icon)) {
    return icon as MiniAppIconId;
  }
  return DEFAULT_MINI_APP_ICON;
}

export function normalizeMiniAppTone(tone: unknown): MiniAppBadgeTone {
  if (typeof tone === 'string' && TONE_SET.has(tone)) {
    return tone as MiniAppBadgeTone;
  }
  return DEFAULT_MINI_APP_TONE;
}

export function validateMiniAppId(appId: unknown): string {
  if (typeof appId !== 'string' || !APP_ID_RE.test(appId)) {
    throw new MiniAppProtocolError('invalid_input', 'Mini App id must be a valid identifier.');
  }
  return appId;
}

export function validateMiniAppName(name: unknown): string {
  if (typeof name !== 'string') {
    throw new MiniAppProtocolError('invalid_input', 'Mini App name must be a string.');
  }
  const trimmed = name.trim();
  if (!trimmed) {
    throw new MiniAppProtocolError('invalid_input', 'Mini App name cannot be empty.');
  }
  if (trimmed.length > MINI_APP_MAX_NAME_LENGTH) {
    throw new MiniAppProtocolError(
      'invalid_input',
      `Mini App name exceeds ${MINI_APP_MAX_NAME_LENGTH} characters.`,
    );
  }
  return trimmed;
}

export function validateMiniAppDescription(description: unknown): string {
  if (description === undefined || description === null) return '';
  if (typeof description !== 'string') {
    throw new MiniAppProtocolError('invalid_input', 'Mini App description must be a string.');
  }
  const trimmed = description.trim();
  if (trimmed.length > MINI_APP_MAX_DESCRIPTION_LENGTH) {
    throw new MiniAppProtocolError(
      'invalid_input',
      `Mini App description exceeds ${MINI_APP_MAX_DESCRIPTION_LENGTH} characters.`,
    );
  }
  return trimmed;
}

export function validateMiniAppSummary(summary: unknown, fallback = ''): string {
  if (summary === undefined || summary === null) return fallback;
  if (typeof summary !== 'string') {
    throw new MiniAppProtocolError('invalid_input', 'Summary must be a string.');
  }
  const trimmed = summary.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, MINI_APP_MAX_SUMMARY_LENGTH);
}

export function validateMiniAppHtml(html: unknown): string {
  if (typeof html !== 'string') {
    throw new MiniAppProtocolError('invalid_input', 'Mini App HTML must be a string.');
  }
  if (!html.trim()) {
    throw new MiniAppProtocolError('invalid_input', 'Mini App HTML cannot be empty.');
  }
  if (html.includes('\u0000')) {
    throw new MiniAppProtocolError('invalid_input', 'Mini App HTML cannot contain NUL bytes.');
  }
  const bytes = utf8ByteLength(html);
  if (bytes > MINI_APP_MAX_HTML_BYTES) {
    throw new MiniAppProtocolError(
      'quota_exceeded',
      `Mini App HTML exceeds the ${MINI_APP_MAX_HTML_BYTES}-byte limit.`,
    );
  }
  return html;
}

export function validateKvKey(key: unknown): string {
  if (typeof key !== 'string') {
    throw new MiniAppProtocolError('invalid_input', 'KV key must be a string.');
  }
  const trimmed = key.trim();
  if (!trimmed || trimmed.length > MINI_APP_MAX_KEY_LENGTH || trimmed.includes('\u0000')) {
    throw new MiniAppProtocolError(
      'invalid_input',
      `KV key must be 1–${MINI_APP_MAX_KEY_LENGTH} characters without NUL bytes.`,
    );
  }
  if (FORBIDDEN_OBJECT_KEYS.has(trimmed)) {
    throw new MiniAppProtocolError('invalid_input', `KV key "${trimmed}" is reserved.`);
  }
  return trimmed;
}

export function validateTableName(table: unknown): string {
  if (
    typeof table !== 'string' ||
    table.length > MINI_APP_MAX_TABLE_NAME_LENGTH ||
    !TABLE_NAME_RE.test(table)
  ) {
    throw new MiniAppProtocolError(
      'invalid_input',
      'Table name must start with a letter and contain only letters, digits, underscores, or hyphens.',
    );
  }
  if (FORBIDDEN_OBJECT_KEYS.has(table)) {
    throw new MiniAppProtocolError('invalid_input', `Table name "${table}" is reserved.`);
  }
  return table;
}

export function validateRowId(id: unknown): string {
  if (typeof id !== 'string') {
    throw new MiniAppProtocolError('invalid_input', 'Row id must be a string.');
  }
  const trimmed = id.trim();
  if (!trimmed || trimmed.length > MINI_APP_MAX_ROW_ID_LENGTH || trimmed.includes('\u0000')) {
    throw new MiniAppProtocolError(
      'invalid_input',
      `Row id must be 1–${MINI_APP_MAX_ROW_ID_LENGTH} characters without NUL bytes.`,
    );
  }
  return trimmed;
}

function sanitizeJsonValueInternal(value: unknown, depth: number): MiniAppJsonValue {
  if (depth > MAX_JSON_DEPTH) {
    throw new MiniAppProtocolError('invalid_input', 'JSON value exceeds maximum nesting depth.');
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new MiniAppProtocolError('invalid_input', 'JSON numbers must be finite.');
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeJsonValueInternal(item, depth + 1));
  }
  if (typeof value === 'object') {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new MiniAppProtocolError('invalid_input', 'JSON values must be plain objects.');
    }
    const clean: MiniAppJsonObject = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_OBJECT_KEYS.has(key)) {
        throw new MiniAppProtocolError('invalid_input', `Forbidden property key "${key}".`);
      }
      if (child === undefined) continue;
      clean[key] = sanitizeJsonValueInternal(child, depth + 1);
    }
    return clean;
  }
  throw new MiniAppProtocolError('invalid_input', 'Value is not JSON-serializable.');
}

export function validateJsonValue(
  value: unknown,
  maxBytes = MINI_APP_MAX_VALUE_BYTES,
): MiniAppJsonValue {
  const sanitized = sanitizeJsonValueInternal(value, 0);
  const serialized = JSON.stringify(sanitized);
  if (utf8ByteLength(serialized) > maxBytes) {
    throw new MiniAppProtocolError(
      'quota_exceeded',
      `Payload exceeds the ${maxBytes}-byte size limit.`,
    );
  }
  return sanitized;
}

export function validateJsonObject(
  value: unknown,
  maxBytes = MINI_APP_MAX_VALUE_BYTES,
): MiniAppJsonObject {
  const sanitized = validateJsonValue(value, maxBytes);
  if (sanitized === null || typeof sanitized !== 'object' || Array.isArray(sanitized)) {
    throw new MiniAppProtocolError('invalid_input', 'Expected a JSON object.');
  }
  return sanitized;
}

/** Extracts a concise human title from an HTML document's `<title>` tag, if present. */
export function extractHtmlTitle(html: string): string | null {
  const match = /<title[^>]*>([\s\S]{1,200}?)<\/title>/i.exec(html);
  if (!match?.[1]) return null;
  const decoded = match[1]
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll(/\s+/g, ' ')
    .trim();
  if (!decoded) return null;
  return decoded.slice(0, MINI_APP_MAX_NAME_LENGTH);
}

/** Derives a safe export filename ending in `.cherryapp`. */
export function createArchiveFilename(name: string): string {
  const sanitized = name
    .trim()
    .replaceAll(/[\\/:*?"<>|\u0000-\u001f]+/g, '-')
    .replaceAll(/\s+/g, '-')
    .replaceAll(/-+/g, '-')
    .replaceAll(/^-|-$/g, '')
    .slice(0, 60);
  return `${sanitized || 'mini-app'}.cherryapp`;
}
