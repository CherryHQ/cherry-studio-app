import { createCodeBlockMarkdown } from '@cherrystudio/ui/markdown';

import { replaceAnswerText } from '@/frontend/components/Message/interactive/text';
import {
  resolveMessageCitations,
  stripInternalCitationTokens,
  type CitationSource,
} from '@/frontend/utils/messageCitations';
import type { CherryMessagePart } from '@/shared/data/types/message';

export function hasCopyableAssistantMessageText(parts: readonly CherryMessagePart[]): boolean {
  return parts.some((part) => {
    switch (part.type) {
      case 'text':
        return /\S/.test(part.text);
      case 'data-code':
        return true;
      case 'data-compact':
      case 'data-translation':
        return /\S/.test(part.data.content);
      case 'data-error':
        return /\S/.test(part.data.message ?? '');
      default:
        return false;
    }
  });
}

export function copyAssistantMessageText(
  parts: readonly CherryMessagePart[],
  sources?: readonly CitationSource[],
  results?: ReadonlyMap<number, string>,
): string {
  parts = replaceAnswerText(parts, results);
  const citations = resolveMessageCitations(parts, sources);
  return parts
    .map((part, index) => {
      switch (part.type) {
        case 'text':
          return stripInternalCitationTokens(
            (citations.textByPartIndex.get(index)?.plainText ?? part.text).trimEnd(),
            'markdown',
          );
        case 'data-code':
          return createCodeBlockMarkdown(part.data.content, part.data.language);
        case 'data-compact':
        case 'data-translation':
          return part.data.content;
        case 'data-error':
          return part.data.message ?? '';
        default:
          return '';
      }
    })
    .map((block) => block.trim())
    .filter(Boolean)
    .join('\n\n');
}
