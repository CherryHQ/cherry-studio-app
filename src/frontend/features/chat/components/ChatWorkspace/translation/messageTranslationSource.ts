import type { MessageListItem } from '@/frontend/components/Message';
import { resolveMessageCitations } from '@/frontend/utils/messageCitations';
import type { CherryMessagePart } from '@/shared/data/types/message';
import type { MessageTranslations } from '@/shared/data/types/messageTranslation';
import {
  hasMessageTranslationText,
  messageTranslationText,
} from '@/shared/utils/messageTranslation';
import { sha256HexOfText } from '@/shared/utils/sha256';

import type { MessageTranslationState } from './MessageTranslationStore';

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

/** Keep citation numbers assigned to the original answer even when a translation reorders them. */
export function resolveTranslatedText(
  data: MessageListItem['data'],
  content: string,
  originalNumbers: ReadonlyMap<string, number>,
  format: 'display' | 'reference',
) {
  const parts: CherryMessagePart[] = [
    ...(data.parts ?? []).filter((part) => part.type !== 'text'),
    { type: 'text', text: content },
  ];
  return resolveMessageCitations(
    parts,
    data.citationSources,
    format,
    originalNumbers,
  ).textByPartIndex.get(parts.length - 1);
}

export function translationFeedbackKey(state: MessageTranslationState) {
  if (state.status === 'cancelled') return 'chat.translation.cancelled';
  if (state.status !== 'error') return;
  if (state.error === 'model-unavailable') return 'translation.error.modelUnavailable';
  if (state.error === 'non_streaming_mode_unsupported')
    return 'chat.errorPart.message.streamingRequired';
  return 'translation.error.failed';
}
