import type { MessageListItem } from '@/frontend/components/Message';
import type { MessageTranslations } from '@/shared/data/types/messageTranslation';
import {
  hasMessageTranslationText,
  messageTranslationText,
} from '@/shared/utils/messageTranslation';
import { sha256HexOfText } from '@/shared/utils/sha256';

export type MessageTranslationSource = {
  messageId: string;
  revision?: string;
  contentHash: string;
  text: string;
  translations?: MessageTranslations;
};

const sourceCache = new WeakMap<MessageListItem, MessageTranslationSource | null>();

/** Only the finished answer is translated, never reasoning, tool output or existing translations. */
export function messageTranslationSource(
  message: MessageListItem,
): MessageTranslationSource | undefined {
  const cached = sourceCache.get(message);
  if (cached !== undefined) return cached ?? undefined;
  const { parts } = message.data;
  if (
    message.role !== 'assistant' ||
    message.status !== 'success' ||
    !parts ||
    !hasMessageTranslationText(parts)
  ) {
    sourceCache.set(message, null);
    return undefined;
  }
  let cachedHash: string | undefined;
  const source: MessageTranslationSource = {
    messageId: message.id,
    revision: message.revision,
    get contentHash() {
      return (cachedHash ??= sha256HexOfText(messageTranslationText(parts) ?? ''));
    },
    get text() {
      return messageTranslationText(parts) ?? '';
    },
    translations: message.data.translations,
  };
  sourceCache.set(message, source);
  return source;
}
