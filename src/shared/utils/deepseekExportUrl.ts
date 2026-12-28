import { ConversationImportError } from '@/shared/contracts/conversationImport';

const URL_TOKEN_RE = /https?:\/\/[^\s<>'"`（）【】《》「」『』，。；！？、]+/i;
const TRAILING_PUNCTUATION_RE = /[.,;!?）)】》」』"'<>]+$/;
const SIGV4_DATE_RE = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/;
const EXPORT_QUERY_KEYS = new Set([
  'signature',
  'x-amz-signature',
  'expires',
  'x-amz-expires',
  'response-content-disposition',
]);

/**
 * Extracts the first HTTP(S) URL from pasted text such as email prose or `<https://...>`,
 * preserving signed query ordering, percent encoding, and trailing `=` / `%3D` padding.
 */
export function extractDeepseekExportUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed) && !/\s/.test(trimmed)) return trimmed;
  const match = URL_TOKEN_RE.exec(trimmed);
  if (!match) return trimmed;
  let candidate = match[0];
  while (TRAILING_PUNCTUATION_RE.test(candidate)) {
    candidate = candidate.replace(TRAILING_PUNCTUATION_RE, '');
  }
  // Balance unmatched trailing parentheses that often wrap URLs in prose.
  while (candidate.endsWith(')')) {
    const opens = (candidate.match(/\(/g) ?? []).length;
    const closes = (candidate.match(/\)/g) ?? []).length;
    if (closes <= opens) break;
    candidate = candidate.slice(0, -1);
  }
  return candidate;
}

function isSigV4Expired(url: URL, now: number): boolean {
  let amzDate: string | null = null;
  let amzExpires: string | null = null;
  for (const [key, value] of url.searchParams) {
    const lower = key.toLowerCase();
    if (lower === 'x-amz-date') amzDate = value;
    else if (lower === 'x-amz-expires') amzExpires = value;
  }
  if (!amzDate || !amzExpires || !/^\d{1,7}$/.test(amzExpires)) return false;
  const match = SIGV4_DATE_RE.exec(amzDate);
  if (!match) return false;
  const [, year, month, day, hour, minute, second] = match;
  const signedAt = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
  );
  if (!Number.isFinite(signedAt)) return false;
  return signedAt + Number(amzExpires) * 1000 <= now;
}

/**
 * Admits HTTPS download links without embedded credentials so export storage can move between
 * buckets, regions, CDNs, or providers. Downloaded bytes are validated separately as untrusted
 * input. Rejects DeepSeek web chat and share routes before making any network request.
 */
export function parseDeepseekExportUrl(input: string, now = Date.now()): string {
  const original = extractDeepseekExportUrl(input);
  let url: URL;
  try {
    url = new URL(original);
  } catch {
    throw new ConversationImportError('invalid-link');
  }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname)
    throw new ConversationImportError('invalid-link');
  if (/^chat\.deepseek\.com\.?$/i.test(url.hostname)) {
    if (
      url.pathname === '/share' ||
      url.pathname.startsWith('/share/') ||
      url.pathname === '/a/chat' ||
      url.pathname.startsWith('/a/chat/')
    )
      throw new ConversationImportError('share-link');
    if (url.pathname === '' || url.pathname === '/')
      throw new ConversationImportError('invalid-link');
  }
  // Signed object-storage links carry their expiry in SigV2 `Expires` or SigV4 `X-Amz-*` params.
  const expires = url.searchParams.get('Expires');
  if (expires && /^\d{1,12}$/.test(expires) && Number(expires) * 1000 <= now)
    throw new ConversationImportError('expired-link');
  if (isSigV4Expired(url, now)) throw new ConversationImportError('expired-link');
  // Do not reserialize a signed query: keep its original ordering and percent encoding.
  return original;
}

/**
 * Detects a plausible DeepSeek export link in clipboard text without surfacing unrelated URLs.
 */
export function detectDeepseekExportUrlCandidate(
  text: string | null | undefined,
  now = Date.now(),
): string | null {
  if (!text) return null;
  let extracted: string;
  try {
    extracted = parseDeepseekExportUrl(text, now);
  } catch {
    return null;
  }
  const url = new URL(extracted);
  if (url.hostname.toLowerCase().includes('deepseek')) return extracted;
  if (url.pathname.toLowerCase().endsWith('.zip')) return extracted;
  for (const key of url.searchParams.keys()) {
    if (EXPORT_QUERY_KEYS.has(key.toLowerCase())) return extracted;
  }
  return null;
}
