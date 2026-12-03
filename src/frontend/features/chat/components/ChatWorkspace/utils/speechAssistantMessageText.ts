import { selectAssistantBodyTextParts } from '@/frontend/components/Message/body';
import { stripMessageCitations, type CitationSource } from '@/frontend/utils/messageCitations';
import type { CherryMessagePart } from '@/shared/data/types/message';
import { speakableText } from '@/shared/utils/speechText';

const HAS_WORD_CHAR = /[\p{L}\p{N}]/u;
const HAS_LETTER = /\p{L}/u;
const AMBIGUOUS_BLOCK = /^(?: {4}| {0,3}\t| {0,3}(?:>|[-+*](?=[ \t]|$)|\d{1,9}[.)](?=[ \t]|$)))/;
const UNSAFE_INLINE = /[<$\\~&]|\](?:\[|:)|!\[/;

function hasUnambiguousSpokenProseLine(text: string): boolean | undefined {
  if (UNSAFE_INLINE.test(text)) return;
  const inline =
    /\x60([^\x60\r\n]*)\x60|\[(?:cite:[\w,; \t-]+|\d{1,3})\](?!\()|\[([^[\]\x60!\r\n]+)\]\([^()\s[\]\x60]+\)|([^[\x60]+)/gy;
  let hasProse = false;

  for (const line of text.split(/\r\n?|\n/)) {
    if (AMBIGUOUS_BLOCK.test(line)) return;
    inline.lastIndex = 0;
    let hasCitation = false;
    let hasSlash = false;
    while (inline.lastIndex < line.length) {
      const segment = inline.exec(line);
      if (!segment) return;
      const [, code, label, prose] = segment;
      if (code !== undefined) {
        // Repeated backticks can open a fence or a code span across lines.
        if (!code || line[inline.lastIndex] === '\x60') return;
        hasProse ||= HAS_WORD_CHAR.test(code);
      } else if (label !== undefined) {
        hasProse ||= HAS_WORD_CHAR.test(label);
      } else if (prose !== undefined) {
        if (prose.includes('//')) return;
        hasSlash ||= prose.includes('/');
        // Digits alone can turn into an empty ordered-list marker when a
        // preceding citation is removed.
        hasProse ||= HAS_LETTER.test(prose);
      } else {
        hasCitation = true;
      }
    }
    // Removing a marker may join two otherwise separate URL fragments.
    if (hasCitation && hasSlash) return;
  }
  return hasProse;
}

function extractSpeechAssistantMessageText(
  normalizedParts: readonly CherryMessagePart[],
  bodyTextParts: ReturnType<typeof selectAssistantBodyTextParts>['bodyTextParts'],
  sources?: readonly CitationSource[],
): string {
  if (bodyTextParts.length === 0) return '';
  const textByPartIndex = stripMessageCitations(
    normalizedParts,
    sources,
    new Set(bodyTextParts.map(({ index }) => index)),
  );
  return speakableText(
    bodyTextParts.map(({ index, part }) => textByPartIndex.get(index) ?? part.text).join('\n\n'),
  );
}

/** Lightweight availability check that avoids full Markdown/citation parsing on typical prose. */
export function hasSpeakableAssistantMessageText(
  parts: readonly CherryMessagePart[],
  sources?: readonly CitationSource[],
): boolean {
  const { parts: normalizedParts, bodyTextParts } = selectAssistantBodyTextParts(parts);
  if (bodyTextParts.length === 0) return false;
  // A block or inline construct can span multiple text parts. Only skip the
  // full parser when each part has a shape that cannot hide another part's prose.
  let hasProse = false;
  for (const { part } of bodyTextParts) {
    const result = hasUnambiguousSpokenProseLine(part.text);
    if (result === undefined)
      return Boolean(extractSpeechAssistantMessageText(normalizedParts, bodyTextParts, sources));
    hasProse ||= result;
  }
  if (hasProse) return true;
  return Boolean(extractSpeechAssistantMessageText(normalizedParts, bodyTextParts, sources));
}

export function speechAssistantMessageText(
  parts: readonly CherryMessagePart[],
  sources?: readonly CitationSource[],
): string {
  const { parts: normalizedParts, bodyTextParts } = selectAssistantBodyTextParts(parts);
  return extractSpeechAssistantMessageText(normalizedParts, bodyTextParts, sources);
}
