import * as z from 'zod';

import { record as asRecord, timestamp as parseTimestampValue } from './conversation';

const timestamp = z.unknown().transform(parseTimestampValue).optional();
const idText = z.union([z.string().min(1), z.number()]).transform(String);
const nonNegativeInt = z
  .union([z.number().int().nonnegative(), z.string().regex(/^\d+$/).transform(Number)])
  .pipe(z.number().int().nonnegative());
const optionalText = z.string().nullable().optional().catch(null);
const file = z.object({
  id: idText.catch(''),
  file_name: z.string().catch(''),
  is_image: z.boolean().catch(false),
  export_path: optionalText,
});
const source = z.object({ url: optionalText, title: optionalText });
function validItems<T extends z.ZodType>(items: unknown[], item: T): z.output<T>[] {
  return items.flatMap((value) => {
    const parsed = item.safeParse(value);
    return parsed.success ? [parsed.data as z.output<T>] : [];
  });
}

const list = <T extends z.ZodType>(item: T) =>
  z
    .array(z.unknown())
    .catch([])
    .transform((items) => validItems(items, item));

const fragment = z.discriminatedUnion('type', [
  z.object({ type: z.literal('REQUEST'), content: z.string().catch('') }),
  z.object({ type: z.literal('RESPONSE'), content: z.string().catch('') }),
  z.object({ type: z.literal('THINK'), content: z.string().catch('') }),
  z.object({ type: z.literal('TEMPLATE_RESPONSE'), content: z.string().catch('') }),
  z.object({ type: z.literal('FILE'), files: list(file) }),
  z.object({ type: z.literal('TOOL_SEARCH'), results: list(source) }),
  z.object({ type: z.literal('TOOL_OPEN'), url: optionalText, title: optionalText }),
  z.object({ type: z.literal('READ_LINK'), results: list(source) }),
]);

const message = z.object({
  id: nonNegativeInt,
  parent_id: nonNegativeInt.nullable().catch(null),
  role: z
    .string()
    .transform((value) => value.toUpperCase())
    .pipe(z.enum(['USER', 'ASSISTANT'])),
  status: z.string().catch('FINISHED'),
  inserted_at: timestamp,
  fragments: list(fragment),
});

/** Unreadable index rows are dropped; conversation files found in the archive are imported too. */
export const deepseekIndexSchema = list(
  z.object({ id: idText, inserted_at: timestamp, updated_at: timestamp }),
);

/** Lenient: malformed messages and fragments are dropped instead of rejecting the conversation. */
export const deepseekConversationSchema = z.object({
  title: optionalText,
  inserted_at: timestamp,
  current_message_id: nonNegativeInt.nullable().optional().catch(null),
  messages: z.array(z.unknown()).transform((items, context) => {
    const parsed = validItems(items, message);
    if (items.length > 0 && parsed.length === 0) {
      context.addIssue({ code: 'custom', message: 'No readable messages' });
      return z.NEVER;
    }
    return parsed;
  }),
});

export type DeepseekConversation = z.infer<typeof deepseekConversationSchema>;
export type DeepseekMessage = DeepseekConversation['messages'][number];

function parseLegacyFragments(
  role: 'USER' | 'ASSISTANT',
  rawMessage: Record<string, unknown>,
): DeepseekMessage['fragments'] {
  if (Array.isArray(rawMessage.fragments)) {
    return validItems(rawMessage.fragments, fragment);
  }
  const fragments: DeepseekMessage['fragments'] = [];
  if (typeof rawMessage.reasoning_content === 'string' && rawMessage.reasoning_content) {
    fragments.push({ type: 'THINK', content: rawMessage.reasoning_content });
  }
  const content =
    typeof rawMessage.content === 'string'
      ? rawMessage.content
      : typeof rawMessage.text === 'string'
        ? rawMessage.text
        : '';
  if (content) {
    fragments.push({
      type: role === 'USER' ? 'REQUEST' : 'RESPONSE',
      content,
    });
  }
  return fragments;
}

function parseLegacyMapping(
  mapping: Record<string, unknown>,
  selected: unknown,
): {
  messages: DeepseekMessage[];
  currentMessageId: number | null;
} {
  const idMap = new Map<string, number>();
  let nextId = 1;
  const rawNodes: {
    nodeKey: string;
    parentKey: string | null;
    message: Record<string, unknown>;
  }[] = [];
  for (const [nodeKey, value] of Object.entries(mapping)) {
    const node = asRecord(value);
    if (!node) continue;
    const msg = asRecord(node.message);
    if (!msg) continue;
    const key = typeof node.id === 'string' && node.id ? node.id : nodeKey;
    const parentKey =
      typeof node.parent === 'string' && node.parent
        ? node.parent
        : typeof node.parent_id === 'string' && node.parent_id
          ? node.parent_id
          : null;
    rawNodes.push({ nodeKey: key, parentKey, message: msg });
  }

  // Assign numeric IDs in topological (parent-before-child) order so repairDeepseekTree keeps branches intact.
  const nodeByKey = new Map(rawNodes.map((entry) => [entry.nodeKey, entry]));
  // Avoid exhausting the JS stack on a deep, reverse-ordered parent chain.
  for (const entry of rawNodes) {
    const path = new Set<string>();
    let key: string | null = entry.nodeKey;
    while (key && nodeByKey.has(key) && !idMap.has(key) && !path.has(key)) {
      path.add(key);
      key = nodeByKey.get(key)!.parentKey;
    }
    for (const id of [...path].toReversed()) idMap.set(id, nextId++);
  }

  const messages: DeepseekMessage[] = [];
  for (const entry of rawNodes) {
    const rawRole = typeof entry.message.role === 'string' ? entry.message.role.toUpperCase() : '';
    if (rawRole !== 'USER' && rawRole !== 'ASSISTANT') continue;
    const numericId = idMap.get(entry.nodeKey);
    if (numericId === undefined) continue;
    const parentId =
      entry.parentKey !== null && idMap.has(entry.parentKey)
        ? (idMap.get(entry.parentKey) ?? null)
        : null;
    const status = typeof entry.message.status === 'string' ? entry.message.status : 'FINISHED';
    messages.push({
      id: numericId,
      parent_id: parentId === numericId ? null : parentId,
      role: rawRole,
      status,
      inserted_at: parseTimestampValue(entry.message.inserted_at ?? entry.message.create_time),
      fragments: parseLegacyFragments(rawRole, entry.message),
    });
  }
  const currentMessageId =
    (typeof selected === 'string' ? idMap.get(selected) : undefined) ??
    messages.reduce<number | null>((max, item) => Math.max(max ?? 0, item.id), null);
  return { messages, currentMessageId };
}

/** Convert one indexed legacy record. Its array position is never a source identity. */
export function parseLegacyDeepseekConversation(record: Record<string, unknown>) {
  const title = typeof record.title === 'string' ? record.title : null;
  const insertedAt = parseTimestampValue(record.inserted_at ?? record.create_time);
  const updatedAt = parseTimestampValue(record.updated_at ?? record.update_time);
  if (Array.isArray(record.messages)) {
    const parsed = deepseekConversationSchema.safeParse({
      title,
      inserted_at: insertedAt,
      current_message_id: record.current_message_id,
      messages: record.messages,
    });
    return parsed.success ? { conversation: parsed.data, updatedAt } : undefined;
  }
  const mapping = asRecord(record.mapping);
  if (!mapping) return undefined;
  const { messages, currentMessageId } = parseLegacyMapping(mapping, record.current_node);
  return {
    conversation: {
      title,
      inserted_at: insertedAt,
      current_message_id: currentMessageId,
      messages,
    },
    updatedAt,
  };
}

/**
 * Repairs the tree into the alternating question/answer shape the transcript requires. Parents
 * that are missing or appear later become roots, a same-role parent is replaced by its nearest
 * opposite-role ancestor, and duplicate IDs keep their first message. An answer with no question
 * above it has nowhere to attach and is dropped; its children re-attach to the nearest kept
 * ancestor. Returns messages in ID order and the selected message after repair.
 */
export function repairDeepseekTree(conversation: DeepseekConversation): {
  messages: DeepseekMessage[];
  selectedId: number | undefined;
} {
  const kept = new Map<number, DeepseekMessage>();
  // Every seen ID resolves to itself or, when dropped, to the kept ancestor that replaces it.
  const resolved = new Map<number, number | null>();
  for (const original of [...conversation.messages].sort((a, b) => a.id - b.id)) {
    if (resolved.has(original.id)) continue;
    let parent = original.parent_id === null ? null : (resolved.get(original.parent_id) ?? null);
    while (parent !== null && kept.get(parent)!.role === original.role)
      parent = kept.get(parent)!.parent_id;
    if (original.role === 'ASSISTANT' && parent === null) {
      resolved.set(original.id, null);
      continue;
    }
    resolved.set(original.id, original.id);
    kept.set(original.id, { ...original, parent_id: parent });
  }
  const messages = [...kept.values()];
  const selected =
    conversation.current_message_id == null
      ? undefined
      : resolved.get(conversation.current_message_id);
  return { messages, selectedId: selected ?? messages.at(-1)?.id };
}
