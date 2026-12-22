import type { CherryMessagePart } from '@/shared/data/types/message';

import { omitGeneratedImageReferences } from './parts/omitGeneratedImageReferences';
import { partitionMessageParts } from './parts/partitionMessageParts';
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
  const { body, process } = partitionMessageParts(normalizedParts);
  const bodyTextParts = body.flatMap(({ index, part }) =>
    part.type === 'text' ? [{ index, part }] : [],
  );
  return { parts: normalizedParts, bodyTextParts, process };
}

export { getToolActivityTitle } from './parts/tools/toolActivityTitle';
export { findLatestActivityPart } from './parts/partitionMessageParts';
export {
  getBuiltInToolLookupName,
  getToolActivityStatusKey,
  getToolDisplayState,
  getToolName,
  isToolMessagePart,
} from './parts/tools/toolPartState';
