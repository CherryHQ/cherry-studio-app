import {
  ConversationImportError,
  type ConversationSource,
} from '@/shared/contracts/conversationImport';

import {
  MAX_MESSAGE_PARTS,
  type ImportConversation,
  type ImportMessage,
  type ImportPart,
  record,
  timestamp,
} from './conversation';
import { deepseekConversation } from './deepseekConversation';
import { parseLegacyDeepseekConversation } from './deepseekFormat';

type ObjectValue = Record<string, unknown>;
type Node = {
  id: string;
  parentId: string | null;
  message?: ImportMessage;
};
export type ParsedHistory = {
  source: ConversationSource;
  id?: string;
  conversation: ImportConversation;
};

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const identifier = (value: unknown) => text(value) || undefined;
const malformed = () => new ConversationImportError('invalid', { reasonCode: 'schema-invalid' });

// The storage API serializes all parts of one message together. Bound that unit too,
// including adjacent same-role nodes that collapse into one visible message.
function checkPartCount(count: number) {
  if (count > MAX_MESSAGE_PARTS)
    throw new ConversationImportError('too-large', { reasonCode: 'too-large' });
}

function sourceOf(value: ObjectValue): ConversationSource | undefined {
  if (
    Array.isArray(value.chat_messages) &&
    text(value.uuid) &&
    value.chat_messages.some((item) => {
      const message = record(item);
      return (
        message &&
        text(message.uuid) &&
        (message.sender === 'human' || message.sender === 'assistant')
      );
    })
  )
    return 'claude';
  const mapping = record(value.mapping);
  if (mapping) {
    let deepseek = false;
    for (const node of Object.values(mapping)) {
      const message = record(record(node)?.message);
      if (!message) continue;
      if (text(record(message.author)?.role) && record(message.content)) return 'chatgpt';
      if (text(message.role)) deepseek = true;
    }
    if (deepseek) return 'deepseek';
  }
  if (
    Array.isArray(value.messages) &&
    value.messages.some((item) => {
      const message = record(item);
      return message && Array.isArray(message.fragments) && text(message.role);
    })
  )
    return 'deepseek';
  return undefined;
}

/** Preserve the selected path across filtered root, tool and empty nodes without recursing.
 * Flat Claude exports are linked before this step, never by sorting historical dates. */
function resolveTree(nodes: Node[], selected?: string) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  if (byId.size !== nodes.length) throw malformed();
  const resolved = new Map<string, ImportMessage | null>();
  const messages: ImportMessage[] = [];
  const children = new Map<string, number>();
  for (const node of nodes) {
    if (node.parentId) children.set(node.parentId, (children.get(node.parentId) ?? 0) + 1);
  }
  // A collapsed chain may pass through a hidden tool or system node. A fork anywhere
  // between two visible messages makes it unsafe to append text to the earlier one.
  const linear = new Set<string>();
  for (const node of nodes) {
    if (resolved.has(node.id)) continue;
    const stack: Node[] = [];
    const seen = new Set<string>();
    let current: Node | undefined = node;
    while (current && !resolved.has(current.id)) {
      if (seen.has(current.id)) throw malformed();
      seen.add(current.id);
      stack.push(current);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    while (stack.length) {
      const { id, parentId, message } = stack.pop()!;
      const parent = parentId ? resolved.get(parentId) : undefined;
      const single = parentId && children.get(parentId) === 1 && linear.has(parentId);
      if (!message || (!parent && message.role === 'assistant')) {
        if (single && id !== selected) linear.add(id);
        resolved.set(id, parent ?? null);
        continue;
      }
      if (parent?.role === message.role && single) {
        // Only concatenate along a single unbranched edge. Never join alternative replies.
        checkPartCount(parent.parts.length + message.parts.length);
        for (const part of message.parts) parent.parts.push(part);
        if (id !== selected) linear.add(id);
        resolved.set(id, parent);
        continue;
      }
      if (id !== selected) linear.add(id);
      message.parentId = parent?.id ?? null;
      messages.push(message);
      resolved.set(id, message);
    }
  }
  return { messages, selectedId: (selected && resolved.get(selected)?.id) || messages.at(-1)?.id };
}

function chatgptText(input: string) {
  return input
    .replace(/\uE200entity\uE202([^\uE201]*)\uE201/g, (_, payload: string) => {
      try {
        if (payload.length > 4096) return '';
        const entity: unknown = JSON.parse(payload);
        return text(list(entity)[1]);
      } catch {
        return payload;
      }
    })
    .replace(
      /\uE200url\uE202([^\uE202]*)\uE202([^\uE201]*)\uE201/g,
      (_, label: string, url: string) => (/^https?:\/\//i.test(url) ? `[${label}](${url})` : label),
    )
    .replace(/\uE200(?:cite|filecite|genui|image_group)\uE202[^\uE201]*\uE201/g, '');
}

function chatgpt(value: ObjectValue): ImportConversation {
  const nodes: Node[] = [];
  let omittedParts = 0;
  for (const [id, raw] of Object.entries(record(value.mapping) ?? {})) {
    const node = record(raw);
    const entry: Node = { id, parentId: identifier(node?.parent) ?? null };
    nodes.push(entry);
    const message = record(node?.message);
    if (!message) continue;
    const role = record(message.author)?.role;
    const metadata = record(message.metadata);
    if (metadata?.is_visually_hidden_from_conversation === true || role === 'system') continue;
    if (
      (role !== 'user' && role !== 'assistant') ||
      (message.recipient && message.recipient !== 'all')
    ) {
      omittedParts++;
      continue;
    }
    const content = record(message.content);
    if (
      content?.content_type === 'user_editable_context' ||
      content?.content_type === 'model_editable_context'
    )
      continue;
    const parts: ImportPart[] = [];
    const attachments = list(metadata?.attachments);
    checkPartCount(attachments.length + list(content?.parts).length);
    const referenced = new Set(attachments.map((item) => text(record(item)?.id)).filter(Boolean));
    for (const part of list(content?.parts)) {
      if (typeof part === 'string') {
        const body = chatgptText(part);
        if (body.trim()) parts.push({ type: 'text', text: body });
      } else {
        const path = text(record(part)?.asset_pointer);
        if (path && !referenced.has(path.replace(/^file-service:\/\//, ''))) {
          parts.push({
            type: 'attachment',
            name: text(record(part)?.name) || path.split('/').at(-1) || '?',
          });
        } else if (!path) omittedParts++;
      }
    }
    for (const attachment of attachments) {
      const file = record(attachment);
      parts.push({ type: 'attachment', name: text(file?.name) || text(file?.filename) || '?' });
    }
    if (!parts.length) {
      if (content && !Array.isArray(content.parts)) omittedParts++;
      continue;
    }
    entry.message = {
      id,
      parentId: entry.parentId,
      role,
      createdAt: timestamp(message.create_time),
      parts,
      status: message.status === 'finished_partial_success' ? 'interrupted' : 'success',
    };
  }
  return {
    title: text(value.title),
    createdAt: timestamp(value.create_time),
    updatedAt: timestamp(value.update_time),
    ...resolveTree(nodes, identifier(value.current_node)),
    omittedParts,
  };
}

function claude(value: ObjectValue): ImportConversation {
  const messages = list(value.chat_messages);
  const linked = messages.some((item) => Object.hasOwn(record(item) ?? {}, 'parent_message_uuid'));
  const nodes: Node[] = [];
  let omittedParts = 0;
  for (const raw of messages) {
    const message = record(raw);
    const id = identifier(message?.uuid);
    if (!id || !message) {
      omittedParts++;
      continue;
    }
    const parentId = linked
      ? (identifier(message.parent_message_uuid) ?? null)
      : (nodes.at(-1)?.id ?? null);
    const entry: Node = { id, parentId };
    nodes.push(entry);
    if (message.sender !== 'human' && message.sender !== 'assistant') {
      omittedParts++;
      continue;
    }
    const role = message.sender === 'human' ? 'user' : 'assistant';
    const parts: ImportPart[] = [];
    checkPartCount(
      list(message.attachments).length + list(message.files).length + list(message.content).length,
    );
    let hasText = false;
    for (const rawBlock of list(message.content)) {
      const block = record(rawBlock);
      if (block?.type === 'text') {
        const body = text(block.text);
        if (body.trim()) {
          hasText = true;
          parts.push({ type: 'text', text: body });
        }
      } else if (block?.type === 'thinking' && role === 'assistant' && text(block.thinking)) {
        parts.push({ type: 'reasoning', text: text(block.thinking) });
      } else if (block?.type !== 'token_budget') {
        // Tool payloads are untrusted export data, not calls or approvals for the local runtime.
        omittedParts++;
      }
    }
    if (!hasText && text(message.text).trim())
      parts.push({ type: 'text', text: text(message.text) });
    for (const item of [...list(message.attachments), ...list(message.files)]) {
      const file = record(item);
      parts.push({
        type: 'attachment',
        name: text(file?.file_name) || text(file?.filename) || text(file?.name) || '?',
      });
    }
    if (parts.length)
      entry.message = {
        id,
        parentId,
        role,
        createdAt: timestamp(message.created_at),
        parts,
        status: 'success',
      };
  }
  return {
    title: text(value.name).trim() || text(value.summary).trim(),
    createdAt: timestamp(value.created_at),
    updatedAt: timestamp(value.updated_at),
    ...resolveTree(nodes, identifier(value.current_leaf_message_uuid)),
    omittedParts,
  };
}

export function parseHistory(raw: unknown): ParsedHistory {
  const value = record(raw);
  if (!value) throw malformed();
  const source = sourceOf(value);
  switch (source) {
    case 'chatgpt':
      return {
        source,
        id: identifier(value.conversation_id) ?? identifier(value.id),
        conversation: chatgpt(value),
      };
    case 'claude':
      return { source, id: identifier(value.uuid), conversation: claude(value) };
    case 'deepseek': {
      const result = parseLegacyDeepseekConversation(value);
      if (!result || !result.conversation.messages.length) throw malformed();
      return {
        source,
        id: identifier(value.id) ?? identifier(value.conversation_id),
        conversation: deepseekConversation(result.conversation, result),
      };
    }
    default:
      throw malformed();
  }
}
