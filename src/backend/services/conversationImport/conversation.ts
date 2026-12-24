import type {
  InsertAgentSessionMessageRow,
  InsertAgentSessionRow,
} from '@/backend/data/db/schemas';
import { toSearchableText } from '@/backend/data/services/utils/searchSnippet';
import { AgentMessagePartSchema, type AgentMessagePart } from '@/shared/contracts/agent';
import type { FileEntry } from '@/shared/data/types/file';

export const MAX_MESSAGE_PARTS = 4096;

export type ImportPart =
  | { type: 'text' | 'reasoning'; text: string }
  | { type: 'source'; url: string; title?: string }
  | { type: 'attachment'; name: string; imagePath?: string }
  | { type: 'error'; message: string };

export type ImportMessage = {
  id: string;
  parentId: string | null;
  role: 'user' | 'assistant';
  createdAt?: number;
  status: 'success' | 'interrupted' | 'error';
  parts: ImportPart[];
};

/** Parents precede their children. Source IDs have meaning only inside this tree. */
export type ImportConversation = {
  title: string;
  createdAt?: number;
  updatedAt?: number;
  selectedId?: string;
  messages: ImportMessage[];
  omittedParts: number;
};

export const record = (value: unknown) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

export function timestamp(value: unknown): number | undefined {
  const time =
    typeof value === 'number'
      ? value < 1e12
        ? value * 1000
        : value
      : typeof value === 'string'
        ? Date.parse(value)
        : NaN;
  return time >= 0 && time <= 8.64e15 ? Math.round(time) : undefined;
}

/** The writer, never an export, owns local IDs, turn relationships and searchable text. */
export function convertConversation(
  conversation: ImportConversation,
  input: {
    agentId: string;
    now: number;
    image(path: string): FileEntry | undefined;
    createId(): string;
  },
) {
  const { createId } = input;
  const sessionId = createId();
  const { messages: ordered, selectedId } = conversation;
  let earliest: number | undefined;
  let latest: number | undefined;
  for (const { createdAt: time } of ordered) {
    if (time === undefined) continue;
    earliest = Math.min(earliest ?? time, time);
    latest = Math.max(latest ?? time, time);
  }
  const createdAt = conversation.createdAt ?? earliest ?? input.now;
  const lastActivityAt = Math.max(createdAt, latest ?? createdAt);
  const ids = new Map(ordered.map(({ id }) => [id, createId()] as const));
  // Generate part IDs and searchable text only for the next write. A long conversation
  // must not retain a second full set of converted rows while SQLite drains the batch.
  function* batches() {
    const turns = new Map<string, { turnId: string; replyId: string }>();
    let missingAttachments = 0;
    let rows: (InsertAgentSessionMessageRow & {
      id: string;
      createdAt: number;
      parts: AgentMessagePart[];
    })[] = [];
    for (const [index, message] of ordered.entries()) {
      const parts: AgentMessagePart[] = [];
      const isUser = message.role === 'user';
      for (const part of message.parts) {
        const id = createId();
        switch (part.type) {
          case 'text':
          case 'reasoning':
            parts.push({ id, type: part.type, text: part.text, state: 'done' });
            break;
          case 'error':
            parts.push({
              id,
              type: 'data-error',
              data: { code: 'EXECUTION_FAILED', message: part.message, retryable: false },
            });
            break;
          case 'attachment': {
            const entry = part.imagePath ? input.image(part.imagePath) : undefined;
            if (entry) {
              parts.push({
                id,
                type: 'file',
                fileEntryId: entry.id,
                filename: entry.filename,
                mediaType: entry.mediaType,
                purpose: isUser ? 'input-attachment' : 'artifact',
              });
            } else {
              missingAttachments++;
              parts.push({ id, type: 'text', text: `📎 ${part.name}`, state: 'done' });
            }
            break;
          }
          case 'source': {
            const source = AgentMessagePartSchema.safeParse({
              id,
              type: 'source-url',
              sourceId: id,
              url: part.url,
              ...(part.title ? { title: part.title } : {}),
            });
            if (source.success) parts.push(source.data);
            break;
          }
        }
      }
      const messageId = ids.get(message.id)!;
      const parentId = message.parentId === null ? null : (ids.get(message.parentId) ?? null);
      const turn = isUser
        ? { turnId: createId(), replyId: messageId }
        : parentId
          ? turns.get(parentId)
          : undefined;
      if (turn) turns.set(messageId, turn);
      rows.push({
        id: messageId,
        sessionId,
        parentId,
        siblingsGroupId: 0,
        pos: index + 1,
        replyId: isUser ? null : (turn?.replyId ?? null),
        turnId: turn?.turnId ?? messageId,
        role: message.role,
        status: message.status,
        data: {},
        parts,
        modelId: null,
        searchableText: toSearchableText(parts),
        createdAt: message.createdAt ?? createdAt,
        updatedAt: message.createdAt ?? createdAt,
      });
      if (rows.length === 40 || index + 1 === ordered.length) {
        yield { messages: rows, missingAttachments };
        rows = [];
        missingAttachments = 0;
      }
    }
  }
  const session: InsertAgentSessionRow = {
    id: sessionId,
    agentId: input.agentId,
    name: conversation.title,
    isNameManuallyEdited: true,
    activeNodeId: (selectedId && ids.get(selectedId)) || ids.get(ordered.at(-1)?.id ?? '') || null,
    lastActivityAt,
    lastPos: ordered.length,
    createdAt,
    updatedAt: conversation.updatedAt ?? lastActivityAt,
  };
  return { session, batches: batches() };
}
