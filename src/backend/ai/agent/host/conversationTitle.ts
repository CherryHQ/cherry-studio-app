const FIRST_USER_MESSAGE_TITLE_MAX_LENGTH = 50;

/** Keep a UTF-16 slice boundary outside a surrogate pair. */
function clampSurrogateBoundary(text: string, index: number): number {
  if (index <= 0 || index >= text.length) return index;
  const high = text.charCodeAt(index - 1);
  const low = text.charCodeAt(index);
  return high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff ? index - 1 : index;
}

export function sanitizeConversationTitle(title: string): string {
  return title.replace(/["'\r\n]+/g, ' ').trim();
}

function truncateFirstUserMessageTitleSource(text: string): string {
  const normalized = text.trim().replace(/\s+/g, ' ');
  if (normalized.length <= FIRST_USER_MESSAGE_TITLE_MAX_LENGTH) return normalized;
  return normalized
    .slice(0, clampSurrogateBoundary(normalized, FIRST_USER_MESSAGE_TITLE_MAX_LENGTH))
    .trim();
}

export function buildFirstUserMessageTitle(userText: string): string {
  return sanitizeConversationTitle(truncateFirstUserMessageTitleSource(userText));
}

export function normalizeConversationTitle(title: string | null | undefined): string {
  return (title ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}
