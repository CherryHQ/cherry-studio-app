import type { TFunction } from 'i18next';

import { getProcessDuration } from '@/frontend/utils/messageProcessDuration';
import type { CherryMessagePart } from '@/shared/data/types/message';
import { readCherryMeta } from '@/shared/data/types/uiParts';

import { omitGeneratedImageReferences } from './parts/omitGeneratedImageReferences';
import {
  partitionMessageParts,
  type PartitionedMessageParts,
  type MessageProcessItem,
} from './parts/partitionMessageParts';
import type { MessageListItem } from './types';

export function getMessagePartKey(
  message: MessageListItem,
  part: CherryMessagePart,
  index: number,
) {
  return message.data.partKeys?.[index] ?? `${message.id}-${part.type}-${index}`;
}

/** Use the same normalized answer body as the message renderer, retaining part indices. */
export function selectAssistantBodyTextParts(parts: readonly CherryMessagePart[]) {
  const normalizedParts = omitGeneratedImageReferences(parts);
  const partition = partitionMessageParts(normalizedParts);
  const { body, process } = partition;
  const bodyTextParts = body.flatMap(({ index, part }) =>
    part.type === 'text' ? [{ index, part }] : [],
  );
  return { parts: normalizedParts, bodyTextParts, process, partition };
}

export function messageQuoteFields(message: MessageListItem) {
  const part = message.data.parts?.find(
    (part) => part.type === 'text' && readCherryMeta(part)?.quotes,
  );
  return part?.type === 'text' ? readCherryMeta(part) : undefined;
}

export function messagePartVisibility(
  message: MessageListItem,
  parts: readonly CherryMessagePart[],
  { body, boundaries, dispatches, files, process }: PartitionedMessageParts,
) {
  const hasContent =
    boundaries.length > 0 || body.length > 0 || dispatches.length > 0 || process.length > 0;
  const isSettled = message.status !== 'pending';
  return {
    hasContent,
    isWaitingForResponse: message.role === 'assistant' && !isSettled && !hasContent,
    isStoppedWithoutAnswer:
      message.role === 'assistant' &&
      message.status === 'paused' &&
      body.length === 0 &&
      dispatches.length === 0 &&
      files.length === 0,
    showSources:
      isSettled &&
      (parts.some((part) => part.type === 'source-url') ||
        message.data.citationSources?.some((source) => source.url)),
    showFiles: isSettled && files.length > 0,
  };
}

export function processPresentation(
  message: MessageListItem,
  items: readonly MessageProcessItem[],
  count: number,
  autoCollapse: boolean,
  t: TFunction,
) {
  if (message.status === 'pending') {
    const startedAt =
      message.stats?.runtimeTiming?.startedAt ??
      (message.createdAt ? Date.parse(message.createdAt) : undefined);
    return { title: t('chat.process.processing'), expanded: true, startedAt };
  }
  const durationMs = getProcessDuration(
    message.stats,
    items.map(({ part }) => part),
  );
  return {
    title: count > 0 ? t('chat.process.toolCalls', { count }) : t('chat.process.processed'),
    elapsed:
      durationMs === undefined
        ? undefined
        : t('chat.process.elapsed', { seconds: Math.max(1, Math.round(durationMs / 1000)) }),
    expanded: message.status !== 'success' || !autoCollapse,
  };
}

export { partitionUserMessageParts } from './rows/partitionUserMessageParts';
export { getToolActivityTitle, nestedToolActivity } from './parts/tools/toolActivityTitle';
export { findLatestActivityPart } from './parts/partitionMessageParts';
export {
  getBuiltInToolLookupName,
  getToolActivityStatusKey,
  getToolDisplayState,
  getToolName,
  isToolMessagePart,
} from './parts/tools/toolPartState';
