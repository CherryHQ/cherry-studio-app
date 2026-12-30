import { and, eq, ne, sql, type SQL } from 'drizzle-orm';
import type { SQLiteDatabase } from 'expo-sqlite';

import type { Database } from '@/backend/data/db/DbService';
import { readSqliteRows } from '@/backend/data/db/readSqliteRows';
import {
  agentSessionMessagePartTable,
  agentSessionMessageTable,
  agentSessionTable,
  agentSessionToolOutputTable,
  createOrderedUuid,
  type InsertAgentSessionMessagePartRow,
  type InsertAgentSessionToolOutputRow,
} from '@/backend/data/db/schemas';
import {
  AgentMessagePartSchema,
  isDeferredToolOutput,
  type AgentMessagePart,
  type AgentReadToolOutputInput,
  type DeferredToolOutput,
  type DeferredToolResultRef,
} from '@/shared/contracts/agent';

import type { AgentMessageViewRow, StoredAgentMessageViewRow } from './agentSessionRows';
import {
  AgentSessionPartInvariantError,
  extractToolOutputForStorage,
  MessagePartBody,
  needsInlineToolOutput,
} from './MessagePartBody';
import { toSearchableText } from './searchSnippet';

// Leave space for SQLite CursorWindow overhead and yield between async reads.
const RUNTIME_HISTORY_BATCH_MAX_ROWS = 64;
const RUNTIME_HISTORY_BATCH_MAX_BYTES = 1_536 * 1024;
export const RUNTIME_HISTORY_ROW_OVERHEAD_BYTES = 512;
const WRITE_BATCH_SIZE = 50;

type SqliteReader = Pick<SQLiteDatabase, 'getAllAsync'>;
type ReasoningPart = Extract<AgentMessagePart, { type: 'reasoning' }>;
type PartOptions = { deferToolOutputs: boolean; omitReasoningText: boolean };

export const FULL_MESSAGE_PARTS: PartOptions = {
  deferToolOutputs: false,
  omitReasoningText: false,
};

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function projectToolOutputForRead(
  sessionId: string,
  messageId: string,
  partId: string,
  part: AgentMessagePart,
): AgentMessagePart {
  return extractToolOutputForStorage(sessionId, messageId, partId, part).storedPart;
}

type WritePartsInput = {
  sessionId: string;
  messageId: string;
  parts: readonly AgentMessagePart[];
  timestampMs: number;
  updateSearchableText?: boolean;
};

type MessagePartInsert = Omit<InsertAgentSessionMessagePartRow, 'payload'> & {
  payload: InsertAgentSessionMessagePartRow['payload'] | SQL;
};

async function insertPartsTx(tx: Database, parts: MessagePartInsert[]) {
  for (let index = 0; index < parts.length; index += WRITE_BATCH_SIZE) {
    await tx
      .insert(agentSessionMessagePartTable)
      .values(parts.slice(index, index + WRITE_BATCH_SIZE));
  }
}

type WritePartsByIdInput = WritePartsInput & {
  replace?: boolean;
  partIds?: readonly string[];
  seqs?: readonly number[];
  matchLogicalIds?: boolean;
};
type PartIdentityRow = {
  id: string;
  seq: number;
  logicalId: string | null;
  toolCallId: string | null;
  artifactFileEntryId: string | null;
};
type ToolOutputInsert = Omit<InsertAgentSessionToolOutputRow, 'output'> & { output: SQL };
type PartWriteTarget = Pick<WritePartsInput, 'sessionId' | 'messageId' | 'timestampMs'>;

function partInsert(target: PartWriteTarget, body: MessagePartBody): MessagePartInsert {
  return {
    id: body.id,
    seq: body.seq,
    type: body.type,
    sessionId: target.sessionId,
    messageId: target.messageId,
    payload: sql`${body.storedPayload}`,
    createdAt: target.timestampMs,
    updatedAt: target.timestampMs,
  };
}

function toolOutputInsert(target: PartWriteTarget, body: MessagePartBody): ToolOutputInsert[] {
  if (body.offloadedOutputPayload === null || body.toolCallId === null) return [];
  return [
    {
      sessionId: target.sessionId,
      messageId: target.messageId,
      partId: body.id,
      toolCallId: body.toolCallId,
      output: sql`${body.offloadedOutputPayload}`,
      createdAt: target.timestampMs,
      updatedAt: target.timestampMs,
    },
  ];
}

async function upsertToolOutputsTx(tx: Database, outputs: ToolOutputInsert[]) {
  const table = agentSessionToolOutputTable;
  for (let index = 0; index < outputs.length; index += WRITE_BATCH_SIZE) {
    await tx
      .insert(table)
      .values(outputs.slice(index, index + WRITE_BATCH_SIZE))
      .onConflictDoUpdate({
        target: [table.messageId, table.toolCallId, table.partId],
        set: { output: sql`excluded.output`, updatedAt: sql`excluded.updated_at` },
        setWhere: sql`${table.output} IS NOT excluded.output`,
      });
  }
}

function piArtifactFileEntryId(logicalId: string | null | undefined): string | null {
  if (typeof logicalId !== 'string') return null;
  const match = /^pi:\d+:artifact:(.+)$/.exec(logicalId);
  return match?.[1] ?? null;
}

function matchStoredPartIds(
  parts: readonly AgentMessagePart[],
  existing: readonly PartIdentityRow[],
) {
  const byId = new Set(existing.map(({ id }) => id));
  const byLogicalId = new Map<string, string[]>();
  for (const { id, logicalId } of existing) {
    if (logicalId === null) continue;
    const matches = byLogicalId.get(logicalId) ?? [];
    matches.push(id);
    byLogicalId.set(logicalId, matches);
  }
  const reused = new Set<string>();
  const resolved: (string | undefined)[] = parts.map((part) => {
    // Runtime IDs are message-local and legacy messages can repeat one logical ID.
    const id =
      byId.has(part.id) && !reused.has(part.id)
        ? part.id
        : byLogicalId.get(part.id)?.find((candidate) => !reused.has(candidate));
    if (id !== undefined) reused.add(id);
    return id;
  });

  // Cross-version upgrade compatibility: older builds projected Code Mode artifacts under the
  // parent tool result entry ID (`pi:<result>:artifact:<fileEntryId>`) instead of the receipt
  // entry ID. Reuse the stored row when an unmatched Pi artifact part uniquely identifies one
  // untouched legacy Pi artifact row for the same managed file.
  const unmatchedArtifactCounts = new Map<string, number>();
  for (const [index, part] of parts.entries()) {
    if (resolved[index] !== undefined) continue;
    if (
      part.type === 'file' &&
      part.purpose === 'artifact' &&
      piArtifactFileEntryId(part.id) === part.fileEntryId
    ) {
      unmatchedArtifactCounts.set(
        part.fileEntryId,
        (unmatchedArtifactCounts.get(part.fileEntryId) ?? 0) + 1,
      );
    }
  }
  if (unmatchedArtifactCounts.size > 0) {
    const legacyArtifactsByFile = new Map<string, string[]>();
    for (const row of existing) {
      if (reused.has(row.id) || row.artifactFileEntryId === null) continue;
      if (piArtifactFileEntryId(row.logicalId) !== row.artifactFileEntryId) continue;
      const matches = legacyArtifactsByFile.get(row.artifactFileEntryId) ?? [];
      matches.push(row.id);
      legacyArtifactsByFile.set(row.artifactFileEntryId, matches);
    }
    for (const [index, part] of parts.entries()) {
      if (resolved[index] !== undefined) continue;
      if (
        part.type === 'file' &&
        part.purpose === 'artifact' &&
        piArtifactFileEntryId(part.id) === part.fileEntryId &&
        unmatchedArtifactCounts.get(part.fileEntryId) === 1
      ) {
        const candidates = legacyArtifactsByFile
          .get(part.fileEntryId)
          ?.filter((candidate) => !reused.has(candidate));
        if (candidates?.length === 1) {
          resolved[index] = candidates[0]!;
          reused.add(candidates[0]!);
        }
      }
    }
  }

  return resolved.map((id) => id ?? createOrderedUuid());
}

function jsonList(values: readonly string[]) {
  return sql`SELECT value FROM json_each(${JSON.stringify(values)})`;
}

export function writeAgentSessionMessagePartsTx(
  tx: Database,
  input: WritePartsInput,
): Promise<void> {
  return writePartsTx(tx, { ...input, matchLogicalIds: true });
}

/** Non-replacing writes keep omitted parts and reject writes that would occupy their slots. */
export function writeAgentSessionMessagePartsByIdTx(
  tx: Database,
  input: WritePartsByIdInput,
): Promise<void> {
  return writePartsTx(tx, input);
}

async function writePartsTx(tx: Database, input: WritePartsByIdInput): Promise<void> {
  const {
    sessionId,
    messageId,
    parts,
    seqs,
    replace = true,
    matchLogicalIds = false,
    updateSearchableText = true,
  } = input;
  const seqSet = new Set(seqs ?? parts.keys());
  if (
    seqs &&
    (seqs.length !== parts.length ||
      seqSet.size !== seqs.length ||
      [...seqSet].some((seq) => !Number.isInteger(seq) || seq < 0))
  )
    throw new AgentSessionPartInvariantError(
      `Expected one distinct non-negative integer sequence per part of message ${messageId}.`,
      'invalid_part_sequence',
    );

  const message = agentSessionMessageTable;
  const [owner] = await tx
    .select({ sessionId: message.sessionId })
    .from(message)
    .where(eq(message.id, messageId));
  if (owner?.sessionId !== sessionId)
    throw new AgentSessionPartInvariantError(
      `Message ${messageId} does not belong to session ${sessionId}.`,
      'message_session_mismatch',
    );

  const table = agentSessionMessagePartTable;
  const payload = sql`CASE WHEN json_valid(${table.payload}) THEN ${table.payload} ELSE 'null' END`;
  const forMessage = and(eq(table.messageId, messageId), eq(table.sessionId, sessionId));
  const existing = await tx
    .select({
      id: table.id,
      seq: table.seq,
      logicalId: sql<string | null>`json_extract(${payload}, '$.id')`,
      toolCallId: sql<string | null>`CASE WHEN ${table.type} = 'dynamic-tool'
      THEN json_extract(${payload}, '$.toolCallId') END`,
      artifactFileEntryId: sql<string | null>`CASE WHEN ${table.type} = 'file'
      AND json_extract(${payload}, '$.purpose') = 'artifact'
      THEN json_extract(${payload}, '$.fileEntryId') END`,
    })
    .from(table)
    .where(forMessage)
    .orderBy(table.seq);
  const ids =
    input.partIds ??
    (matchLogicalIds ? matchStoredPartIds(parts, existing) : parts.map(({ id }) => id));
  const kept = new Set(ids);
  if (ids.length !== parts.length || kept.size !== ids.length)
    throw new AgentSessionPartInvariantError(
      `Expected one distinct storage ID per part of message ${messageId}.`,
      'invalid_storage_ids',
    );
  const bodies = parts.map((part, index) =>
    MessagePartBody.fromPart(
      { sessionId, messageId, id: ids[index]!, seq: seqs ? seqs[index]! : index },
      part,
    ),
  );
  const [collision] = await tx
    .select({ id: table.id })
    .from(table)
    .where(sql`
    ${table.id} IN (${jsonList(ids)}) AND (${table.messageId} <> ${messageId} OR ${table.sessionId} <> ${sessionId})
  `)
    .limit(1);
  if (collision)
    throw new AgentSessionPartInvariantError(
      `Part ${collision.id} belongs to another message or session.`,
      'part_id_collision',
    );

  const output = agentSessionToolOutputTable;
  for (const [index, part] of parts.entries()) {
    if (
      part.type !== 'dynamic-tool' ||
      bodies[index]!.offloadedOutputPayload !== null ||
      !isDeferredToolOutput(part.output)
    )
      continue;
    const ref = part.output.$deferredToolResult;
    const [stored] = await tx
      .select({ partId: output.partId })
      .from(output)
      .where(toolOutputFilter(ref))
      .limit(1);
    if (!stored)
      throw new AgentSessionPartInvariantError(
        `Deferred output is missing for part ${ref.partId}.`,
        'missing_deferred_output',
      );
  }
  if (replace) {
    const removed = existing.filter(({ id }) => !kept.has(id));
    if (removed.length)
      await tx
        .delete(table)
        .where(and(forMessage, sql`${table.id} IN (${jsonList(removed.map(({ id }) => id))})`));
  } else if (existing.some(({ id, seq }) => !kept.has(id) && seqSet.has(seq))) {
    throw new AgentSessionPartInvariantError(
      `Incremental write overlaps an untouched part of message ${messageId}.`,
      'incremental_seq_overlap',
    );
  }

  // The unique (message_id, seq) index requires staging moves before swaps or insertions.
  // Keep untouched rows in place so their no-op upserts retain the original timestamp.
  const incomingSeq = new Map(bodies.map(({ id, seq }) => [id, seq]));
  const moved = existing.filter(({ id, seq }) => kept.has(id) && incomingSeq.get(id) !== seq);
  if (moved.length)
    await tx
      .update(table)
      .set({ seq: sql`-1 - ${table.seq}`, updatedAt: sql`${table.updatedAt}` })
      .where(and(forMessage, sql`${table.id} IN (${jsonList(moved.map(({ id }) => id))})`));

  const rows = bodies.map((body) => partInsert(input, body));
  for (let index = 0; index < rows.length; index += WRITE_BATCH_SIZE) {
    await tx
      .insert(table)
      .values(rows.slice(index, index + WRITE_BATCH_SIZE))
      .onConflictDoUpdate({
        target: table.id,
        set: {
          seq: sql`excluded.seq`,
          type: sql`excluded.type`,
          payload: sql`excluded.payload`,
          updatedAt: sql`excluded.updated_at`,
        },
        setWhere: sql`${table.seq} IS NOT excluded.seq OR ${table.type} IS NOT excluded.type OR ${table.payload} IS NOT excluded.payload`,
      });
  }
  await upsertToolOutputsTx(
    tx,
    bodies.flatMap((body) => toolOutputInsert(input, body)),
  );

  const legacyCallIds = replace
    ? []
    : existing.flatMap(({ id, toolCallId }) =>
        kept.has(id) && toolCallId !== null ? [toolCallId] : [],
      );
  await tx.delete(output).where(
    and(
      eq(output.messageId, messageId),
      eq(output.sessionId, sessionId),
      replace
        ? undefined
        : sql`(${output.partId} IN (${jsonList(ids)})
         OR (${output.partId} = '' AND ${output.toolCallId} IN (${jsonList(legacyCallIds)})))`,
      sql`NOT EXISTS (
        SELECT 1 FROM agent_session_message_part AS part
        WHERE part.message_id = ${output.messageId}
          AND part.session_id = ${output.sessionId}
          AND part.type = 'dynamic-tool'
          AND json_extract(${validMessagePartPayload}, '$.output.$deferredToolResult.sessionId') = ${output.sessionId}
          AND json_extract(${validMessagePartPayload}, '$.output.$deferredToolResult.messageId') = ${output.messageId}
          AND json_extract(${validMessagePartPayload}, '$.output.$deferredToolResult.toolCallId') = ${output.toolCallId}
          AND json_extract(${validMessagePartPayload}, '$.output.$deferredToolResult.partId') = part.id
          AND (part.id = ${output.partId} OR (${output.partId} = '' AND NOT EXISTS (
            SELECT 1 FROM agent_session_tool_output AS exact_output
            WHERE exact_output.message_id = ${output.messageId}
              AND exact_output.tool_call_id = ${output.toolCallId} AND exact_output.part_id = part.id
          )))
      )`,
    ),
  );

  if (updateSearchableText) {
    const replacesInOrder = replace && !seqs;
    const textParts = replacesInOrder
      ? parts
      : await tx
          .select({
            type: sql<'text'>`'text'`,
            text: sql<string>`json_extract(${payload}, '$.text')`,
          })
          .from(table)
          .where(
            and(forMessage, eq(table.type, 'text'), sql`json_type(${payload}, '$.text') = 'text'`),
          )
          .orderBy(table.seq);
    const searchableText = toSearchableText(textParts);
    await tx
      .update(message)
      .set({ searchableText, updatedAt: sql`${message.updatedAt}` })
      .where(and(eq(message.id, messageId), ne(message.searchableText, searchableText)));
  }
}

export async function advanceAgentSessionPositionTx(
  tx: Database,
  sessionId: string,
  count: number,
): Promise<number[]> {
  if (count <= 0) return [];
  if (!Number.isSafeInteger(count)) throw new RangeError('Position count must be an integer.');
  const [session] = await tx
    .update(agentSessionTable)
    .set({
      lastPos: sql`${agentSessionTable.lastPos} + ${count}`,
      updatedAt: sql`${agentSessionTable.updatedAt}`,
    })
    .where(eq(agentSessionTable.id, sessionId))
    .returning({ lastPos: agentSessionTable.lastPos });
  if (!session) throw new Error(`Cannot allocate positions for an unknown session: ${sessionId}`);
  return Array.from({ length: count }, (_, index) => session.lastPos - count + index + 1);
}

export async function copyAgentSessionMessagePartsTx(
  tx: Database,
  sourceMessageId: string,
  target: { sessionId: string; messageId: string; timestampMs: number },
  copiedIds: ReadonlyMap<string, string>,
): Promise<void> {
  const rows = await tx.all<PartSqlRow & { type: string }>(sql`
    SELECT id, message_id AS "messageId", session_id AS "sessionId", seq, type, payload
    FROM agent_session_message_part WHERE message_id = ${sourceMessageId} ORDER BY seq
  `);
  const copies: MessagePartInsert[] = [];
  const inlineOutputs: ToolOutputInsert[] = [];
  for (const row of rows) {
    const id = createOrderedUuid();
    const source = parseJson(row.payload);
    const fields = record(source);
    if (typeof fields.id !== 'string' || !fields.id) {
      copies.push({
        sessionId: target.sessionId,
        messageId: target.messageId,
        id,
        seq: row.seq,
        type: row.type,
        payload: sql`${row.payload}`,
        createdAt: target.timestampMs,
        updatedAt: target.timestampMs,
      });
      continue;
    }
    let part = { ...fields, id } as AgentMessagePart;
    if (part.type === 'text' && Array.isArray(part.quotes)) {
      part = {
        ...part,
        quotes: part.quotes.map((quote) => ({
          ...quote,
          sourceMessageId: copiedIds.get(quote?.sourceMessageId) ?? quote?.sourceMessageId,
        })),
      };
    }
    const ref = deferredRef(row, source);
    if (part.type === 'dynamic-tool' && ref) {
      part = {
        ...part,
        output: {
          ...(part.output as DeferredToolOutput),
          $deferredToolResult: {
            ...ref,
            sessionId: target.sessionId,
            messageId: target.messageId,
            partId: id,
          },
        },
      };
      // Keep large raw outputs inside SQLite while remapping the compact reference.
      await tx.run(sql`
        INSERT INTO agent_session_tool_output
          (message_id, tool_call_id, part_id, session_id, output, created_at, updated_at)
        SELECT ${target.messageId}, tool_call_id, ${id}, ${target.sessionId},
          output, ${target.timestampMs}, ${target.timestampMs}
        FROM agent_session_tool_output
        WHERE ${toolOutputFilter(ref)}
        ORDER BY part_id = ${ref.partId} DESC LIMIT 1
      `);
    }
    const parsed = AgentMessagePartSchema.safeParse(part);
    if (
      parsed.success &&
      (parsed.data.type !== 'dynamic-tool' || !isDeferredToolOutput(parsed.data.output) || ref)
    ) {
      const body = MessagePartBody.fromPart({ ...target, id, seq: row.seq }, part);
      copies.push(partInsert(target, body));
      inlineOutputs.push(...toolOutputInsert(target, body));
      continue;
    }
    // Preserve unreadable source parts for the existing corrupt-message display path.
    copies.push({
      id,
      messageId: target.messageId,
      sessionId: target.sessionId,
      seq: row.seq,
      type: typeof part.type === 'string' ? part.type : '',
      payload: part,
      createdAt: target.timestampMs,
      updatedAt: target.timestampMs,
    });
  }
  await insertPartsTx(tx, copies);
  await upsertToolOutputsTx(tx, inlineOutputs);
}

export function* messageHistoryBatches<T extends { rowBytes: number }>(rows: readonly T[]) {
  let batch: T[] = [];
  let bytes = 0;
  for (const row of rows) {
    const rowBytes = Math.max(0, Number(row.rowBytes) || 0);
    if (
      batch.length >= RUNTIME_HISTORY_BATCH_MAX_ROWS ||
      (batch.length > 0 && bytes + rowBytes > RUNTIME_HISTORY_BATCH_MAX_BYTES)
    ) {
      yield batch;
      batch = [];
      bytes = 0;
    }
    batch.push(row);
    bytes += rowBytes;
  }
  if (batch.length) yield batch;
}

function bindList(values: readonly string[]) {
  return sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  );
}

// Keep JSON operations total for unreadable rows, then let the view reader decide how to surface them.
export const validMessagePartPayload = sql`CASE WHEN json_valid(part.payload) THEN part.payload ELSE 'null' END`;
// Match String.trim() when checking stored reply or reasoning text in SQLite.
export const hasNonBlankPartText = sql`trim(json_extract(${validMessagePartPayload}, '$.text'), ${' \t\r\n\v\f\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff'}) <> ''`;
function partPayload(omitReasoningText: boolean) {
  if (!omitReasoningText) return sql`part.payload`;
  const payload = validMessagePartPayload;
  return sql`CASE WHEN part.type = 'reasoning' AND json_type(${payload}, '$.text') = 'text'
    THEN json_set(${payload}, '$.text', '', '$.hasText',
      CASE WHEN json_extract(${payload}, '$.hasText') = 1 OR ${hasNonBlankPartText}
      THEN json('true') ELSE json('false') END)
    ELSE part.payload END`;
}

type PartSqlRow = {
  id: string;
  messageId: string;
  sessionId: string;
  seq: number;
  payload: string;
};
type ToolOutputSqlRow = {
  messageId: string;
  toolCallId: string;
  partId: string;
  sessionId: string;
  payload: string;
};
const partColumns = sql`part.id, part.message_id AS "messageId", part.session_id AS "sessionId", part.seq`;
const outputColumns = sql`message_id AS "messageId", tool_call_id AS "toolCallId",
  part_id AS "partId", session_id AS "sessionId"`;

function deferredRef(row: PartSqlRow, part: unknown): DeferredToolResultRef | undefined {
  const value = record(part);
  if (value.type !== 'dynamic-tool' || !isDeferredToolOutput(value.output)) return;
  const ref = value.output.$deferredToolResult;
  if (
    ref.sessionId === row.sessionId &&
    ref.messageId === row.messageId &&
    ref.partId === row.id &&
    ref.toolCallId === value.toolCallId
  )
    return ref;
}

function outputKey(row: {
  messageId: string;
  toolCallId: string;
  partId: string;
  sessionId: string;
}) {
  return JSON.stringify([row.sessionId, row.messageId, row.toolCallId, row.partId]);
}

function toolOutputFilter({ sessionId, messageId, toolCallId, partId }: AgentReadToolOutputInput) {
  return sql`message_id = ${messageId} AND tool_call_id = ${toolCallId} AND session_id = ${sessionId}
    ${partId === undefined ? sql`` : sql`AND part_id IN (${partId}, '')`}`;
}

function assembleParts(
  rows: readonly PartSqlRow[],
  outputs: readonly ToolOutputSqlRow[],
  { deferToolOutputs }: PartOptions,
  legacySummaries?: ReadonlyMap<string, DeferredToolOutput['summary']>,
) {
  const parts = new Map<string, unknown[]>();
  const byKey = new Map(outputs.map((row) => [outputKey(row), row.payload]));
  for (const row of rows) {
    let part = parseJson(row.payload);
    const output = record(part).output;
    if (isDeferredToolOutput(output)) {
      const ref = deferredRef(row, part);
      if (!ref) part = undefined;
      else if (!deferToolOutputs || needsInlineToolOutput(part)) {
        const payload = byKey.get(outputKey(ref)) ?? byKey.get(outputKey({ ...ref, partId: '' }));
        const hydrated = payload === undefined ? undefined : parseJson(payload);
        part = hydrated === undefined ? undefined : { ...record(part), output: hydrated };
      } else {
        const summary =
          legacySummaries?.get(outputKey(ref)) ??
          legacySummaries?.get(outputKey({ ...ref, partId: '' }));
        if (summary)
          part = {
            ...record(part),
            output: { ...output, summary: { ...output.summary, ...summary } },
          };
      }
    } else if (deferToolOutputs && record(part).type === 'dynamic-tool') {
      const parsed = AgentMessagePartSchema.safeParse(part);
      if (parsed.success)
        part = projectToolOutputForRead(row.sessionId, row.messageId, row.id, parsed.data);
    }
    const list = parts.get(row.messageId) ?? [];
    list.push(part);
    parts.set(row.messageId, list);
  }
  return parts;
}

function outputLookups(parts: readonly PartSqlRow[], deferToolOutputs = false) {
  return parts.flatMap((row) => {
    // A small substring check avoids decoding text, reasoning and ordinary receipts twice.
    if (!row.payload.includes('$deferredToolResult')) return [];
    const part = parseJson(row.payload);
    if (deferToolOutputs && !needsInlineToolOutput(part)) return [];
    const ref = deferredRef(row, part);
    return ref ? [ref] : [];
  });
}

export async function attachAgentSessionMessagePartsTx(
  db: Database,
  rows: readonly StoredAgentMessageViewRow[],
  options: PartOptions,
): Promise<AgentMessageViewRow[]> {
  const messages: AgentMessageViewRow[] = [];
  for (let index = 0; index < rows.length; index += RUNTIME_HISTORY_BATCH_MAX_ROWS) {
    const batch = rows.slice(index, index + RUNTIME_HISTORY_BATCH_MAX_ROWS);
    const partRows = await db.all<PartSqlRow>(sql`
      SELECT ${partColumns}, ${partPayload(options.omitReasoningText)} AS payload
      FROM agent_session_message_part AS part
      WHERE part.message_id IN (${bindList(batch.map((row) => row.id))}) ORDER BY part.message_id, part.seq
    `);
    const outputs: ToolOutputSqlRow[] = [];
    const lookups = outputLookups(partRows, options.deferToolOutputs);
    for (let start = 0; start < lookups.length; start += RUNTIME_HISTORY_BATCH_MAX_ROWS) {
      outputs.push(
        ...(await db.all<ToolOutputSqlRow>(sql`
        SELECT ${outputColumns}, output AS payload FROM agent_session_tool_output
        WHERE ${sql.join(
          lookups
            .slice(start, start + RUNTIME_HISTORY_BATCH_MAX_ROWS)
            .map((ref) => sql`(${toolOutputFilter(ref)})`),
          sql` OR `,
        )}
      `)),
      );
    }
    const byMessage = assembleParts(partRows, outputs, options);
    messages.push(...batch.map((row) => ({ ...row, parts: byMessage.get(row.id) ?? [] })));
  }
  return messages;
}

type JsonRowSize = { rowBytes: number; rowKey: number };
async function readSizedJsonRows<TRow extends { rowKey: number; payload: string }>(
  sqlite: SqliteReader,
  sizes: readonly JsonRowSize[],
  query: (keys: readonly number[], payloadSlice?: { start: number; count: number }) => SQL,
  signal?: AbortSignal,
): Promise<TRow[]> {
  const rows: TRow[] = [];
  for (const batch of messageHistoryBatches(sizes)) {
    const first = batch[0]!;
    if (first.rowBytes <= RUNTIME_HISTORY_BATCH_MAX_BYTES) {
      rows.push(
        ...(await readSqliteRows<TRow>(sqlite, query(batch.map((row) => row.rowKey)), signal)),
      );
      continue;
    }
    // Even a single row can exceed the window. SQLite substr counts Unicode characters,
    // so a 256 Ki-character slice occupies at most 1 MiB without splitting UTF-8 characters.
    const count = 256 * 1024;
    let largeRow: TRow | undefined;
    const chunks: string[] = [];
    for (let start = 1; start <= first.rowBytes; start += count) {
      const [chunk] = await readSqliteRows<TRow>(
        sqlite,
        query([first.rowKey], { start, count }),
        signal,
      );
      if (!chunk) break;
      largeRow ??= chunk;
      chunks.push(chunk.payload);
      if (chunk.payload.length < count) break;
    }
    if (largeRow) rows.push({ ...largeRow, payload: chunks.join('') });
  }
  return rows;
}

function rowKeys(keys: readonly number[]) {
  return sql.join(
    keys.map((key) => sql`${key}`),
    sql`, `,
  );
}

function slicePayload(payload: SQL, slice?: { start: number; count: number }) {
  return slice ? sql`substr(${payload}, ${slice.start}, ${slice.count})` : payload;
}

async function readPartRowsAsync(
  sqlite: SqliteReader,
  where: SQL,
  omitReasoningText: boolean,
  signal?: AbortSignal,
) {
  const payload = partPayload(omitReasoningText);
  const sizes = await readSqliteRows<JsonRowSize>(
    sqlite,
    sql`SELECT part.rowid AS "rowKey",
      octet_length(${payload}) + ${RUNTIME_HISTORY_ROW_OVERHEAD_BYTES} AS "rowBytes"
      FROM agent_session_message_part AS part WHERE ${where} ORDER BY part.message_id, part.seq`,
    signal,
  );
  const rows = await readSizedJsonRows<PartSqlRow & { rowKey: number }>(
    sqlite,
    sizes,
    (
      keys,
      slice,
    ) => sql`SELECT part.rowid AS "rowKey", ${partColumns}, ${slicePayload(payload, slice)} AS payload
      FROM agent_session_message_part AS part WHERE part.rowid IN (${rowKeys(keys)}) AND (${where})`,
    signal,
  );
  return rows.sort((a, b) => a.seq - b.seq);
}

async function readToolOutputsAsync(
  sqlite: SqliteReader,
  where: SQL,
  signal?: AbortSignal,
  orderAndLimit = sql``,
) {
  const sizes = await readSqliteRows<JsonRowSize>(
    sqlite,
    sql`SELECT rowid AS "rowKey", octet_length(output) + ${RUNTIME_HISTORY_ROW_OVERHEAD_BYTES} AS "rowBytes"
      FROM agent_session_tool_output WHERE ${where} ${orderAndLimit}`,
    signal,
  );
  return readSizedJsonRows<ToolOutputSqlRow & { rowKey: number }>(
    sqlite,
    sizes,
    (
      keys,
      slice,
    ) => sql`SELECT rowid AS "rowKey", ${outputColumns}, ${slicePayload(sql`output`, slice)} AS payload
      FROM agent_session_tool_output WHERE rowid IN (${rowKeys(keys)}) AND (${where})`,
    signal,
  );
}

/** Migration 0018 stored summaries before these tool-specific header fields were added. */
async function readLegacyToolSummaries(
  sqlite: SqliteReader,
  rows: readonly PartSqlRow[],
  signal?: AbortSignal,
) {
  const refs = rows.flatMap((row) => {
    if (!row.payload.includes('$deferredToolResult')) return [];
    const part = record(parseJson(row.payload));
    const output = part.output;
    if (!isDeferredToolOutput(output)) return [];
    const { summary } = output;
    const name = part.toolName;
    const needsFields =
      (name === 'tool_search' && summary?.toolSearchResultCount === undefined) ||
      (name === 'codemode' && summary?.hasScriptOutput === undefined) ||
      ((name === 'read_file' || name === 'run_js' || name === 'run_office_script') &&
        summary?.status === 'error' &&
        summary.hasErrorMessage === undefined);
    const ref = needsFields ? deferredRef(row, part) : undefined;
    return ref ? [ref] : [];
  });
  const summaries = new Map<string, DeferredToolOutput['summary']>();
  // Match the tool search view's JavaScript trim for both historical result shapes.
  const whitespace =
    '\u0009\u000a\u000b\u000c\u000d\u0020\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';
  for (let start = 0; start < refs.length; start += RUNTIME_HISTORY_BATCH_MAX_ROWS) {
    const where = sql.join(
      refs
        .slice(start, start + RUNTIME_HISTORY_BATCH_MAX_ROWS)
        .map((ref) => sql`(${toolOutputFilter(ref)})`),
      sql` OR `,
    );
    const fields = await readSqliteRows<
      Omit<ToolOutputSqlRow, 'payload'> & {
        hasErrorMessage: number;
        hasScriptOutput: number;
        toolSearchResultCount: number;
        catalogTotal: unknown;
      }
    >(
      sqlite,
      sql`
      SELECT ${outputColumns},
        coalesce(json_type(output, '$.value.message') = 'text', 0) AS "hasErrorMessage",
        coalesce(json_type(output, '$.value.output') = 'text', 0) AS "hasScriptOutput",
        CASE WHEN json_type(output, '$.value.loaded') = 'array' THEN (
          SELECT count(*) FROM json_each(output, '$.value.loaded')
          WHERE type = 'text' AND trim(value, ${whitespace}) <> ''
        ) WHEN json_type(output, '$.value.matchedNamespaces') = 'array' THEN (
          SELECT count(*)
          FROM json_each(output, '$.value.matchedNamespaces') AS group_item
          CROSS JOIN json_each(CASE WHEN group_item.type = 'object' THEN group_item.value END, '$.tools') AS tool
          WHERE json_type(CASE WHEN group_item.type = 'object' THEN group_item.value END, '$.namespace') = 'text'
            AND json_type(CASE WHEN group_item.type = 'object' THEN group_item.value END, '$.tools') = 'array'
            AND json_type(CASE WHEN tool.type = 'object' THEN tool.value END, '$.name') = 'text'
            AND trim(CASE WHEN tool.type = 'object' THEN tool.value ->> '$.name' END, ${whitespace}) <> ''
        ) ELSE 0 END AS "toolSearchResultCount",
        CASE WHEN json_type(output, '$.value.catalogTotal') IN ('integer', 'real')
          THEN output ->> '$.value.catalogTotal' END AS "catalogTotal"
      FROM agent_session_tool_output WHERE (${where}) AND json_valid(output)
    `,
      signal,
    );
    for (const row of fields) {
      summaries.set(outputKey(row), {
        hasScriptOutput: Boolean(row.hasScriptOutput),
        toolSearchResultCount: row.toolSearchResultCount,
        hasErrorMessage: Boolean(row.hasErrorMessage),
        ...(typeof row.catalogTotal === 'number' ? { catalogTotal: row.catalogTotal } : {}),
      });
    }
  }
  return summaries;
}

export async function attachAgentSessionMessagePartsAsync(
  sqlite: SqliteReader,
  rows: readonly StoredAgentMessageViewRow[],
  options: PartOptions,
  signal?: AbortSignal,
): Promise<AgentMessageViewRow[]> {
  signal?.throwIfAborted();
  const messages: AgentMessageViewRow[] = [];
  for (let index = 0; index < rows.length; index += RUNTIME_HISTORY_BATCH_MAX_ROWS) {
    const batch = rows.slice(index, index + RUNTIME_HISTORY_BATCH_MAX_ROWS);
    const partRows = await readPartRowsAsync(
      sqlite,
      sql`part.message_id IN (${bindList(batch.map((row) => row.id))})`,
      options.omitReasoningText,
      signal,
    );
    const outputs: ToolOutputSqlRow[] = [];
    const lookups = outputLookups(partRows, options.deferToolOutputs);
    for (let start = 0; start < lookups.length; start += RUNTIME_HISTORY_BATCH_MAX_ROWS) {
      outputs.push(
        ...(await readToolOutputsAsync(
          sqlite,
          sql.join(
            lookups
              .slice(start, start + RUNTIME_HISTORY_BATCH_MAX_ROWS)
              .map((ref) => sql`(${toolOutputFilter(ref)})`),
            sql` OR `,
          ),
          signal,
        )),
      );
    }
    const summaries = options.deferToolOutputs
      ? await readLegacyToolSummaries(sqlite, partRows, signal)
      : undefined;
    const byMessage = assembleParts(partRows, outputs, options, summaries);
    messages.push(...batch.map((row) => ({ ...row, parts: byMessage.get(row.id) ?? [] })));
  }
  return messages;
}

export async function readReasoningPartsAsync(
  sqlite: SqliteReader,
  sessionId: string,
  messageId: string,
  signal?: AbortSignal,
): Promise<{ storageId: string; seq: number; part: ReasoningPart }[]> {
  const rows = await readPartRowsAsync(
    sqlite,
    sql`
    part.session_id = ${sessionId} AND part.message_id = ${messageId} AND part.type = 'reasoning'
    AND EXISTS (SELECT 1 FROM agent_session_message WHERE id = ${messageId}
      AND session_id = ${sessionId} AND role = 'assistant')
  `,
    false,
    signal,
  );
  return rows.flatMap(({ id, seq, payload }) => {
    const parsed = AgentMessagePartSchema.safeParse(parseJson(payload));
    return parsed.success && parsed.data.type === 'reasoning'
      ? [{ storageId: id, seq, part: parsed.data }]
      : [];
  });
}

export async function readAgentSessionToolOutputAsync(
  sqlite: SqliteReader,
  lookup: AgentReadToolOutputInput,
  signal?: AbortSignal,
): Promise<unknown> {
  const { sessionId, messageId, toolCallId, partId } = lookup;
  const [output] = await readToolOutputsAsync(
    sqlite,
    toolOutputFilter(lookup),
    signal,
    partId === undefined
      ? sql`ORDER BY part_id != '' DESC, part_id LIMIT 1`
      : sql`ORDER BY part_id = ${partId} DESC LIMIT 1`,
  );
  if (output) return parseJson(output.payload);

  const payload = validMessagePartPayload;
  const [part] = await readPartRowsAsync(
    sqlite,
    sql`
    part.session_id = ${sessionId} AND part.message_id = ${messageId} AND part.type = 'dynamic-tool'
    ${partId === undefined ? sql`` : sql`AND (part.id = ${partId} OR json_extract(${payload}, '$.id') = ${partId})`}
    AND coalesce(json_extract(${payload}, '$.toolCallId'), '') = ${toolCallId}
  `,
    false,
    signal,
  );
  const inline = part ? record(parseJson(part.payload)).output : undefined;
  return isDeferredToolOutput(inline) ? undefined : inline;
}
