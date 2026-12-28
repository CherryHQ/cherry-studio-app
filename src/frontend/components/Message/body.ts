import type { Translate } from '@/frontend/i18n';
import type { CherryMessagePart } from '@/shared/data/types/message';
import type { CompactionAnchorData, ScheduledRunReportData } from '@/shared/data/types/uiParts';

import { omitGeneratedImageReferences } from './parts/omitGeneratedImageReferences';
import { partitionMessageParts, type MessageProcessItem } from './parts/partitionMessageParts';
import type { MessageListItem } from './types';

/** Use the same normalized answer body as the message renderer, retaining part indices. */
export function selectAssistantBodyTextParts(parts: readonly CherryMessagePart[]) {
  const normalizedParts = omitGeneratedImageReferences(parts);
  const { body } = partitionMessageParts(normalizedParts);
  const bodyTextParts = body.flatMap(({ index, part }) =>
    part.type === 'text' ? [{ index, part }] : [],
  );
  return { parts: normalizedParts, bodyTextParts };
}

export { omitGeneratedImageReferences, partitionMessageParts };
export { attachmentNotices } from './rows/attachmentNotices';
export { partitionUserMessageParts } from './rows/partitionUserMessageParts';
export { isToolMessagePart } from './parts/tools/toolPartState';

export function getMessagePartKey(
  message: MessageListItem,
  part: NonNullable<MessageListItem['data']['parts']>[number],
  index: number,
) {
  return message.data.partKeys?.[index] ?? `${message.id}-${part.type}-${index}`;
}

export function messageProcessItems(
  message: MessageListItem,
  items: readonly MessageProcessItem[],
) {
  return items.map(({ index, part }) => ({
    index,
    key: getMessagePartKey(message, part, index),
    part,
  }));
}

export function compactionMarker(data: CompactionAnchorData, t: Translate) {
  const isCompacting = data.status === 'compacting';

  const isInLoop = data.phase === 'in-loop';
  const saved =
    data.preTokens !== undefined &&
    data.postTokens !== undefined &&
    data.preTokens > data.postTokens
      ? data.preTokens - data.postTokens
      : undefined;
  const label = isCompacting
    ? t('chat.compaction.compacting')
    : saved === undefined
      ? t('chat.compaction.compacted_plain')
      : t('chat.compaction.compacted', { count: saved });
  const showLabel = isCompacting || isInLoop || saved !== undefined;

  return { label, showLabel, isCompacting, isInLoop };
}

export function scheduledRunReportLabel(data: ScheduledRunReportData, t: Translate) {
  return data.taskName
    ? t('chat.scheduledTaskMarker.named', { task: data.taskName })
    : t('chat.scheduledTaskMarker.unnamed');
}

export function messagePartVisibility(
  message: MessageListItem,
  parts: readonly CherryMessagePart[],
  { boundaries, body, dispatches, files, process }: ReturnType<typeof partitionMessageParts>,
) {
  const isSettled = message.status !== 'pending';
  const isStreaming = !isSettled;
  const hasContent =
    boundaries.length > 0 || body.length > 0 || dispatches.length > 0 || process.length > 0;
  // Initial connection feedback ends when the reply has visible content, including process.
  const isWaitingForResponse = message.role === 'assistant' && isStreaming && !hasContent;
  const isStoppedWithoutAnswer =
    message.role === 'assistant' &&
    message.status === 'paused' &&
    body.length === 0 &&
    dispatches.length === 0 &&
    files.length === 0;
  const showSources =
    isSettled &&
    (parts.some((part) => part.type === 'source-url') ||
      message.data.citationSources?.some((source) => source.url));
  return { hasContent, isWaitingForResponse, isStoppedWithoutAnswer, showSources };
}
