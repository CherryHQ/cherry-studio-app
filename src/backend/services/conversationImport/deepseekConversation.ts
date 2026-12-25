import type { ImportConversation, ImportMessage, ImportPart } from './conversation';
import {
  type DeepseekConversation,
  type DeepseekMessage,
  repairDeepseekTree,
} from './deepseekFormat';

function convertMessage(message: DeepseekMessage): ImportMessage {
  const role = message.role === 'USER' ? 'user' : 'assistant';
  const failed =
    role === 'assistant' &&
    (!['FINISHED', 'INCOMPLETE'].includes(message.status) ||
      message.fragments.some((part) => part.type === 'TEMPLATE_RESPONSE'));
  const parts: ImportPart[] = [];
  if (failed) {
    parts.push({
      type: 'error',
      message: JSON.stringify({ status: message.status, fragments: message.fragments }),
    });
  } else {
    for (const fragment of message.fragments) {
      switch (fragment.type) {
        case 'REQUEST':
        case 'RESPONSE':
          parts.push({ type: 'text', text: fragment.content });
          break;
        case 'THINK':
          if (role === 'assistant') parts.push({ type: 'reasoning', text: fragment.content });
          break;
        case 'FILE':
          for (const file of fragment.files) {
            parts.push({
              type: 'attachment',
              name: file.file_name || file.export_path?.split('/').at(-1) || '?',
              imagePath: file.is_image && file.export_path ? file.export_path : undefined,
            });
          }
          break;
        case 'TOOL_SEARCH':
        case 'READ_LINK':
        case 'TOOL_OPEN':
          for (const source of fragment.type === 'TOOL_OPEN' ? [fragment] : fragment.results) {
            if (source.url)
              parts.push({ type: 'source', url: source.url, title: source.title ?? undefined });
          }
          break;
      }
    }
  }
  return {
    id: String(message.id),
    parentId: message.parent_id === null ? null : String(message.parent_id),
    role,
    createdAt: message.inserted_at,
    parts,
    status: failed
      ? 'error'
      : role === 'assistant' && message.status === 'INCOMPLETE'
        ? 'interrupted'
        : 'success',
  };
}

export function deepseekConversation(
  conversation: DeepseekConversation,
  index: { insertedAt?: number; updatedAt?: number } = {},
): ImportConversation {
  const { messages, selectedId } = repairDeepseekTree(conversation);
  return {
    title: conversation.title ?? '',
    createdAt: conversation.inserted_at ?? index.insertedAt,
    updatedAt: index.updatedAt,
    selectedId: selectedId?.toString(),
    messages: messages.map(convertMessage),
    omittedParts: 0,
  };
}
