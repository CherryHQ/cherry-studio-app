import { sql } from 'drizzle-orm';
import type { SQLiteDatabase } from 'expo-sqlite';

import { readSqliteRows } from '@/backend/data/db/readSqliteRows';
import {
  AgentMessagePartSchema,
  type AgentMessageView,
  type AgentMessagePart,
} from '@/shared/contracts/agent';
import {
  SavedCardRevisionSchema,
  type SavedCardRevision,
  type CardTarget,
} from '@/shared/data/types/cardRevision';
import {
  cardBlocks,
  mergeCard,
  revisionForBlock,
  sameCard,
  type CardBlock,
} from '@/shared/utils/interactive/revision';
import { readValidatedStatic } from '@/shared/utils/interactive/validation';
import { sha256HexOfText } from '@/shared/utils/sha256';

import { messagePathIdsSql } from './agentMessageTree';

async function message(
  db: SQLiteDatabase,
  sessionId: string,
  id: string,
  role: 'assistant' | 'user',
  signal?: AbortSignal,
) {
  const [row] = await readSqliteRows<{ parentId: string | null; data: string }>(
    db,
    sql`SELECT parent_id AS parentId, data FROM agent_session_message
    WHERE id=${id} AND session_id=${sessionId} AND role=${role} AND status='success' LIMIT 1`,
    signal,
  );
  if (!row) return;
  const text = await readSqliteRows<{ payload: string }>(
    db,
    sql`SELECT payload FROM agent_session_message_part
    WHERE message_id=${id} AND session_id=${sessionId} AND type='text' ORDER BY seq`,
    signal,
  );
  const parts = text.map(({ payload }) => AgentMessagePartSchema.parse(JSON.parse(payload)));
  const data: { cardRevision?: unknown } = JSON.parse(row.data);
  return { parentId: row.parentId, data, parts };
}

export async function resolveCardRevision(
  db: SQLiteDatabase,
  sessionId: string,
  parentId: string | null,
  answer: readonly AgentMessagePart[],
  signal?: AbortSignal,
) {
  try {
    return await resolve(db, sessionId, parentId, answer, signal);
  } catch {
    signal?.throwIfAborted();
    // Malformed historical data must never prevent saving the original answer.
    return null;
  }
}

export async function recoverCardRevisions(
  db: SQLiteDatabase,
  items: AgentMessageView[],
  signal?: AbortSignal,
) {
  for (const [i, item] of items.entries()) {
    if (
      item.status !== 'success' ||
      item.role !== 'assistant' ||
      item.cardRevision !== undefined ||
      !item.parts.some((part) => part.type === 'text' && /openui-lang/i.test(part.text))
    )
      continue;
    const revision = await resolveCardRevision(
      db,
      item.sessionId,
      item.parentId ?? null,
      item.parts,
      signal,
    );
    if (revision !== undefined) items[i] = { ...item, cardRevision: revision };
  }
}

// Walk only unmaterialized legacy patches. The first saved revision terminates the walk.
// A null revision records a rejected target, preventing a later list window from guessing another.
async function resolve(
  db: SQLiteDatabase,
  sessionId: string,
  parentId: string | null,
  answer: readonly AgentMessagePart[],
  signal?: AbortSignal,
): Promise<SavedCardRevision | null | undefined> {
  const blocks = cardBlocks(answer);
  if (blocks.length !== 1) return blocks.length > 1 ? null : undefined;
  if (readValidatedStatic(blocks[0].source)) return;
  const pending: { patch: CardBlock; messageId: string; target?: CardTarget }[] = [];
  const seen = new Set<string>();
  let patch = blocks[0];
  let next = parentId;
  let content: string | undefined;
  let block: CardBlock | undefined;
  while (next && !seen.has(next)) {
    seen.add(next);
    const user: Awaited<ReturnType<typeof message>> = await message(
      db,
      sessionId,
      next,
      'user',
      signal,
    );
    if (!user?.parentId) return null;
    const quotes = user.parts.flatMap((part) => (part.type === 'text' ? (part.quotes ?? []) : []));
    if (quotes.length > 1) return null;
    const quote = quotes[0];
    if (quote && !quote.cardTarget && quote.sourceMessageId !== user.parentId) return null;
    const messageId = quote?.sourceMessageId ?? user.parentId;
    if (quote) {
      const [ancestor] = await readSqliteRows(
        db,
        sql`SELECT 1 WHERE ${messageId} IN (${messagePathIdsSql(sessionId, user.parentId)})`,
        signal,
      );
      if (!ancestor) return null;
    }
    const base: Awaited<ReturnType<typeof message>> = await message(
      db,
      sessionId,
      messageId,
      'assistant',
      signal,
    );
    if (!base) return null;
    const cards = cardBlocks(base.parts);
    const target = quote?.cardTarget;
    block = target
      ? cards.find((c) => c.partId === target.partId && c.blockKey === target.blockKey)
      : cards.length === 1
        ? cards[0]
        : undefined;
    if (!block) return null;
    pending.push({ patch, messageId, target });
    if (readValidatedStatic(block.source)) {
      content = block.source;
      break;
    }
    if (base.data.cardRevision !== undefined) {
      const saved = revisionForBlock(
        SavedCardRevisionSchema.safeParse(base.data.cardRevision).data,
        block,
      );
      if (!saved) return null;
      content = saved.content;
      break;
    }
    patch = block;
    next = base.parentId;
  }
  if (!block || !content) return null;
  let revision: SavedCardRevision | undefined;
  for (const edit of pending.toReversed()) {
    const base = {
      messageId: edit.messageId,
      partId: block.partId,
      blockKey: block.blockKey,
      digest: sha256HexOfText(content),
    };
    if (edit.target && !sameCard(edit.target, base)) return null;
    const merged = mergeCard(content, edit.patch.source);
    if (!merged) return null;
    block = edit.patch;
    content = merged.content;
    revision = {
      version: 1,
      patch: { partId: block.partId, blockKey: block.blockKey, digest: block.digest },
      base,
      ...merged,
    };
  }
  return revision;
}
