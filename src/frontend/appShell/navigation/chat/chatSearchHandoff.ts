import { randomUUID } from 'expo-crypto';

import { getSearchHighlightSegments } from '@/frontend/utils/searchHighlight';

type SearchResult = { sessionId: string; messageId: string; snippet: string };

// Only the request ID travels through navigation and the history query cache.
let current:
  | {
      requestId: string;
      sessionId: string;
      messageId: string;
      match: { text: string; start: number; length: number };
    }
  | undefined;

export function createChatSearchHandoff(
  { sessionId, messageId, snippet }: SearchResult,
  query: string,
) {
  const requestId = randomUUID();
  const segments = getSearchHighlightSegments(snippet, query);
  const index = segments.findIndex((segment) => segment.highlighted);
  const hit = segments[index];
  current = undefined;
  if (hit) {
    // Keep the original spelling and enough of the sentence to distinguish repeated terms.
    // Search snippets can span multiple paragraphs and carry synthetic ellipses at either end.
    const boundary = /[。！？…!?;；.]/u;
    const before = segments[index - 1]?.text.split(boundary).at(-1)?.trimStart() ?? '';
    const after =
      segments
        .slice(index + 1)
        .map((part) => part.text)
        .join('')
        .split(boundary)[0]
        ?.trimEnd() ?? '';
    current = {
      requestId,
      sessionId,
      messageId,
      match: { text: before + hit.text + after, start: before.length, length: hit.text.length },
    };
  }
  return requestId;
}

export function getChatSearchMatch(
  requestId: string | undefined,
  sessionId: string | undefined,
  messageId: string,
) {
  if (
    current &&
    current.requestId === requestId &&
    current.sessionId === sessionId &&
    current.messageId === messageId
  )
    return current.match;
}
