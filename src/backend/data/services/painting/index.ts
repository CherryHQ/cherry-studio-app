import { and, eq, getTableColumns, inArray, isNull, lt, or, sql } from 'drizzle-orm';

import { application } from '@/backend/core/application/Application';
import type { Database } from '@/backend/data/db/DbService';
import { readSqliteRows, sqliteSelection } from '@/backend/data/db/readSqliteRows';
import {
  type CreationBoardRow,
  creationBoardTable,
  type CreationRow,
  creationTable,
  fileEntryTable,
  monotonicUpdateTimestamp,
} from '@/backend/data/db/schemas';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import type { CursorPaginationResponse } from '@/shared/data/api/types';
import type { FileEntryId } from '@/shared/data/types/file';
import { createUniqueModelId, isUniqueModelId } from '@/shared/data/types/model';
import {
  type CreationAnnotationSnapshot,
  CreationAnnotationSnapshotSchema,
  type CreationKind,
  type CreationMediaSlots,
  PAINTING_BOARD_RECENT_LIMIT,
  type Painting,
  type PaintingBoard,
  type PaintingBoardSummary,
  type PaintingFiles,
  type UpdatePaintingBoardDto,
} from '@/shared/data/types/painting';

import { computeNewOrderKey, insertWithOrderKey } from '../utils/orderKey';
import { timestampToISO } from '../utils/rowMappers';

const defaultLimit = 20;
const maxLimit = 100;
const boardTitleLength = 40;

type BoardCursor = { id: string; updatedAt: number };
type RawCreationRow = Omit<CreationRow, 'annotations' | 'files' | 'params'> & {
  annotations: CreationAnnotationSnapshot | string | null;
  files: PaintingFiles | string | null;
  params: Record<string, unknown> | string | null;
};

const boardSelection = sqliteSelection(getTableColumns(creationBoardTable));
const creationSelection = sqliteSelection(getTableColumns(creationTable));
const creationColumns = sql.join(
  Object.keys(getTableColumns(creationTable)).map((key) => sql.identifier(key)),
  sql`, `,
);
const validCreationOutputsSql = sql`json_valid(${creationTable.files}) AND json_type(${creationTable.files}, '$.output') = 'array'`;

export interface CreatePaintingInput {
  annotations?: CreationAnnotationSnapshot | null;
  /** Grows this board; a new board titled after the request is created when omitted. */
  boardId?: string;
  brief?: string | null;
  canvasW?: number | null;
  canvasX?: number | null;
  canvasY?: number | null;
  groupId?: string | null;
  inputFileIds?: readonly FileEntryId[];
  kind?: CreationKind;
  mode?: string | null;
  modelId?: string | null;
  params?: Record<string, unknown>;
  prompt: string;
  providerId: string;
  slots?: CreationMediaSlots;
}

export class PaintingService {
  /**
   * Resolved per call rather than injected once, so the instance holds no
   * reference to a particular host generation and a replaced host cannot leave
   * this singleton writing to a closed connection.
   */
  private get dbService() {
    return application.get('DbService');
  }

  /**
   * The gallery lists boards, most recently touched first. Each summary carries
   * the board's newest receipts — output-less ones included, since a running
   * generation is what the cover should show — so one request draws a page.
   */
  async listBoardsByCursor(
    params: { cursor?: string; limit?: number } = {},
  ): Promise<CursorPaginationResponse<PaintingBoardSummary>> {
    const requestedLimit =
      typeof params.limit === 'number' && Number.isFinite(params.limit)
        ? Math.trunc(params.limit)
        : defaultLimit;
    const limit = Math.min(Math.max(requestedLimit, 1), maxLimit);
    const cursor = params.cursor ? decodeBoardCursor(params.cursor) : undefined;
    const afterCursor = cursor
      ? or(
          lt(creationBoardTable.updatedAt, cursor.updatedAt),
          and(
            eq(creationBoardTable.updatedAt, cursor.updatedAt),
            lt(creationBoardTable.id, cursor.id),
          ),
        )
      : undefined;

    return this.dbService.withRead(async (sqlite) => {
      const rows = await readSqliteRows<CreationBoardRow>(
        sqlite,
        sql`SELECT ${boardSelection} FROM ${creationBoardTable}
            ${afterCursor ? sql`WHERE ${afterCursor}` : sql.empty()}
            ORDER BY ${creationBoardTable.updatedAt} DESC, ${creationBoardTable.id} DESC
            LIMIT ${limit + 1}`,
      );
      const pageRows = rows.slice(0, limit);
      const last = pageRows.at(-1);
      const boardIds = pageRows.map((row) => row.id);
      const counts = new Map<string, { images: number; paintings: number }>();
      const recent = new Map<string, Painting[]>();

      if (boardIds.length > 0) {
        const [countRows, recentRows] = await Promise.all([
          readSqliteRows<{ boardId: string; images: number; paintings: number }>(
            sqlite,
            sql`SELECT
                  ${creationTable.boardId} AS boardId,
                  coalesce(sum(
                    CASE
                      WHEN ${validCreationOutputsSql}
                      THEN json_array_length(${creationTable.files}, '$.output')
                      ELSE 0
                    END
                  ), 0) AS images,
                  count(*) AS paintings
                FROM ${creationTable}
                WHERE ${inArray(creationTable.boardId, boardIds)}
                GROUP BY ${creationTable.boardId}`,
          ),
          readSqliteRows<RawCreationRow>(
            sqlite,
            sql`SELECT ${creationColumns}
                FROM (
                  SELECT
                    ${creationSelection},
                    row_number() OVER (
                      PARTITION BY ${creationTable.boardId}
                      ORDER BY ${creationTable.createdAt} DESC, ${creationTable.id} DESC
                    ) AS rank
                  FROM ${creationTable}
                  WHERE ${inArray(creationTable.boardId, boardIds)}
                )
                WHERE rank <= ${PAINTING_BOARD_RECENT_LIMIT}
                ORDER BY boardId ASC, rank ASC`,
          ),
        ]);

        for (const row of countRows) {
          counts.set(row.boardId, {
            images: Number(row.images) || 0,
            paintings: Number(row.paintings) || 0,
          });
        }

        for (const row of recentRows) {
          const paintings = recent.get(row.boardId) ?? [];
          paintings.push(rowToPainting(row));
          recent.set(row.boardId, paintings);
        }
      }

      return {
        items: pageRows.map((row) => ({
          board: rowToBoard(row),
          imageCount: counts.get(row.id)?.images ?? 0,
          paintingCount: counts.get(row.id)?.paintings ?? 0,
          recentPaintings: recent.get(row.id) ?? [],
        })),
        ...(rows.length > limit && last
          ? { nextCursor: encodeBoardCursor({ id: last.id, updatedAt: last.updatedAt }) }
          : {}),
      };
    });
  }

  async getById(id: string): Promise<Painting> {
    const [row] = await this.dbService.withRead((sqlite) =>
      readSqliteRows<RawCreationRow>(
        sqlite,
        sql`SELECT ${creationSelection} FROM ${creationTable}
            WHERE ${eq(creationTable.id, id)}
            LIMIT 1`,
      ),
    );
    if (!row) {
      throw DataApiErrorFactory.notFound('Painting', id);
    }

    return rowToPainting(row);
  }

  async create(input: CreatePaintingInput): Promise<Painting> {
    return this.dbService.withWriteTx((tx) => this.createTx(tx, input));
  }

  /**
   * Writes the receipt onto its board (creating the board for a first
   * generation) and makes it the board's focus, since the screen follows the
   * new node. Rides the caller's write transaction (`withWriteTx` is not reentrant).
   */
  async createTx(tx: Database, input: CreatePaintingInput): Promise<Painting> {
    const { inputFileIds, slots } = await validateFilesAndSlotsTx(
      tx,
      input.inputFileIds ?? [],
      input.slots,
    );
    let boardId: string;
    if (input.boardId) {
      const [existingBoard] = await tx
        .select({ id: creationBoardTable.id })
        .from(creationBoardTable)
        .where(eq(creationBoardTable.id, input.boardId))
        .limit(1);
      if (!existingBoard) {
        throw DataApiErrorFactory.notFound('PaintingBoard', input.boardId);
      }
      boardId = existingBoard.id;
    } else {
      boardId = (await createBoardTx(tx, input.brief || input.prompt)).id;
    }
    const inserted = (await insertWithOrderKey(
      tx,
      creationTable,
      {
        annotations: input.annotations ?? null,
        boardId,
        brief: normalizeBrief(input.brief, input.prompt),
        canvasW: input.canvasW ?? null,
        canvasX: input.canvasX ?? null,
        canvasY: input.canvasY ?? null,
        files: { input: inputFileIds, output: [], ...(slots ? { slots } : {}) },
        groupId: input.groupId ?? null,
        kind: input.kind ?? 'image',
        mode: input.mode ?? null,
        modelId: normalizeModelId(input.providerId, input.modelId),
        params: input.params ?? {},
        prompt: input.prompt,
        providerId: input.providerId,
        status: null,
      },
      { pkColumn: creationTable.id, position: 'first' },
    )) as CreationRow;
    await tx
      .update(creationBoardTable)
      .set({ focusCreationId: inserted.id, updatedAt: Date.now() })
      .where(eq(creationBoardTable.id, boardId));

    return rowToPainting(inserted);
  }

  /**
   * Re-points an interrupted receipt at a fresh attempt: new prompt/model/params,
   * new input refs, back to the head of the list. A retry is another attempt at
   * the same creation rather than a new one, so reusing the row keeps its
   * gallery tile in place instead of stranding the interrupted one beside it.
   *
   * Rides the caller's write transaction (`withWriteTx` is not reentrant).
   */
  async resetForRetryTx(tx: Database, id: string, input: CreatePaintingInput): Promise<Painting> {
    const [row] = await tx
      .select({
        boardId: creationTable.boardId,
        files: creationTable.files,
        id: creationTable.id,
      })
      .from(creationTable)
      .where(eq(creationTable.id, id))
      .limit(1);
    if (!row) {
      throw DataApiErrorFactory.notFound('Painting', id);
    }

    if (parsePaintingFiles(row.files).output.length > 0) {
      // Reuse would drop finished images on the floor. Callers are meant to
      // gate on the interrupted state (zero outputs); getting here means the
      // caller mistook a finished painting for one worth retrying.
      throw DataApiErrorFactory.validation(
        { paintingId: ['Painting already has outputs'] },
        `Painting ${id} already has outputs and cannot be reused for a retry`,
      );
    }

    const { inputFileIds, slots } = await validateFilesAndSlotsTx(
      tx,
      input.inputFileIds ?? [],
      input.slots,
    );
    const orderKey = await computeNewOrderKey(
      tx,
      creationTable,
      { position: 'first' },
      { excludePkValue: id, pkColumn: creationTable.id },
    );
    const now = Date.now();
    const [updated] = await tx
      .update(creationTable)
      .set({
        annotations: input.annotations ?? null,
        brief: normalizeBrief(input.brief, input.prompt),
        files: { input: inputFileIds, output: [], ...(slots ? { slots } : {}) },
        ...(input.kind !== undefined ? { kind: input.kind } : {}),
        mode: input.mode ?? null,
        modelId: normalizeModelId(input.providerId, input.modelId),
        orderKey,
        params: input.params ?? {},
        prompt: input.prompt,
        providerId: input.providerId,
        status: null,
        updatedAt: monotonicUpdateTimestamp(creationTable.updatedAt),
      })
      .where(eq(creationTable.id, id))
      .returning();
    await tx
      .update(creationBoardTable)
      .set({ updatedAt: now })
      .where(eq(creationBoardTable.id, row.boardId));

    return rowToPainting(updated as CreationRow);
  }

  async replaceOutputs(
    id: string,
    outputFileIds: readonly FileEntryId[],
    signal?: AbortSignal,
    expectedUpdatedAt?: string,
  ): Promise<Painting> {
    return this.dbService.withWriteTx(async (tx) => {
      signal?.throwIfAborted();
      const [painting] = await tx
        .select({
          files: creationTable.files,
          id: creationTable.id,
          updatedAt: creationTable.updatedAt,
        })
        .from(creationTable)
        .where(eq(creationTable.id, id))
        .limit(1);
      if (!painting) {
        throw DataApiErrorFactory.notFound('Painting', id);
      }
      if (expectedUpdatedAt !== undefined) {
        const expectedUpdatedAtMs = Date.parse(expectedUpdatedAt);
        if (!Number.isFinite(expectedUpdatedAtMs) || painting.updatedAt !== expectedUpdatedAtMs) {
          throw DataApiErrorFactory.conflict(
            'Painting receipt was superseded by a newer attempt',
            'Painting',
          );
        }
      }

      const outputs = await assertFileEntriesExistTx(tx, outputFileIds);
      if (outputs.length === 0) {
        throw DataApiErrorFactory.validation(
          { outputFileIds: ['At least one output file is required'] },
          `Painting ${id} requires at least one output file`,
        );
      }
      signal?.throwIfAborted();
      const [updated] = await tx
        .update(creationTable)
        .set({
          files: { ...parsePaintingFiles(painting.files), output: outputs },
          status: 'succeeded',
          updatedAt: monotonicUpdateTimestamp(creationTable.updatedAt),
        })
        .where(eq(creationTable.id, id))
        .returning();
      // Roll back if cancellation arrived while SQLite was writing the references.
      signal?.throwIfAborted();
      return rowToPainting(updated as CreationRow);
    });
  }

  /**
   * Records a terminal outcome (`failed` or `canceled`) when an attempt ends
   * without outputs. Leaves already-succeeded, superseded, or missing rows untouched.
   */
  async markTerminalStatus(
    id: string,
    status: 'failed' | 'canceled',
    expectedUpdatedAt?: string,
  ): Promise<void> {
    const expectedUpdatedAtMs =
      expectedUpdatedAt !== undefined ? Date.parse(expectedUpdatedAt) : undefined;
    if (expectedUpdatedAt !== undefined && !Number.isFinite(expectedUpdatedAtMs)) {
      return;
    }
    await this.dbService.withWriteTx(async (tx) => {
      await tx
        .update(creationTable)
        .set({ status, updatedAt: monotonicUpdateTimestamp(creationTable.updatedAt) })
        .where(
          and(
            eq(creationTable.id, id),
            sql`CASE WHEN ${validCreationOutputsSql} THEN json_array_length(${creationTable.files}, '$.output') ELSE 0 END = 0`,
            ...(expectedUpdatedAtMs !== undefined
              ? [eq(creationTable.updatedAt, expectedUpdatedAtMs)]
              : []),
          ),
        );
    });
  }

  async delete(id: string): Promise<void> {
    await this.deleteMany([id]);
  }

  async deleteMany(ids: readonly string[]): Promise<void> {
    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.length === 0) {
      return;
    }

    await this.dbService.withWriteTx(async (tx) => {
      const deleted = await tx
        .delete(creationTable)
        .where(inArray(creationTable.id, uniqueIds))
        .returning({ boardId: creationTable.boardId, id: creationTable.id });
      if (deleted.length !== uniqueIds.length) {
        throw DataApiErrorFactory.notFound(
          'Painting',
          uniqueIds.length === 1 ? uniqueIds[0] : 'one or more selected paintings',
        );
      }
      // A board exists to hold creations; one left without any is unreachable.
      await tx
        .delete(creationBoardTable)
        .where(
          and(
            inArray(creationBoardTable.id, [...new Set(deleted.map((row) => row.boardId))]),
            sql`NOT EXISTS (SELECT 1 FROM ${creationTable} WHERE ${creationTable.boardId} = ${creationBoardTable.id})`,
          ),
        );
    });
  }

  /** The creation whose outputs include this file; null when none produced it. */
  async findByOutputFile(fileEntryId: string): Promise<Painting | null> {
    const [row] = await this.dbService.withRead((sqlite) =>
      readSqliteRows<RawCreationRow>(
        sqlite,
        sql`SELECT ${creationSelection} FROM ${creationTable}
            WHERE ${validCreationOutputsSql}
              AND EXISTS (
                SELECT 1 FROM json_each(${creationTable.files}, '$.output')
                WHERE value = ${fileEntryId}
              )
            LIMIT 1`,
      ),
    );
    return row ? rowToPainting(row) : null;
  }

  async getBoard(id: string): Promise<PaintingBoard> {
    const [row] = await this.dbService.withRead((sqlite) =>
      readSqliteRows<CreationBoardRow>(
        sqlite,
        sql`SELECT ${boardSelection} FROM ${creationBoardTable}
            WHERE ${eq(creationBoardTable.id, id)}
            LIMIT 1`,
      ),
    );
    if (!row) {
      throw DataApiErrorFactory.notFound('PaintingBoard', id);
    }
    return rowToBoard(row);
  }

  /** Oldest first: generation order is the board's reading order. */
  async listByBoard(boardId: string): Promise<Painting[]> {
    const rows = await this.dbService.withRead((sqlite) =>
      readSqliteRows<RawCreationRow>(
        sqlite,
        sql`SELECT ${creationSelection} FROM ${creationTable}
            WHERE ${eq(creationTable.boardId, boardId)}
            ORDER BY ${creationTable.createdAt} ASC, ${creationTable.id} ASC`,
      ),
    );
    return rows.map(rowToPainting);
  }

  async updateBoard(id: string, update: UpdatePaintingBoardDto): Promise<PaintingBoard> {
    const title = update.title?.trim();
    if (update.title !== undefined && !title) {
      throw DataApiErrorFactory.validation({ title: ['Board title is required'] });
    }
    return this.dbService.withWriteTx(async (tx) => {
      // Moving focus alone must not reorder the gallery, so preserve updatedAt
      // unless title is changing (Drizzle's $onUpdateFn would otherwise bump it).
      const [row] = await tx
        .update(creationBoardTable)
        .set({
          ...(title ? { title } : {}),
          ...(update.focusPaintingId !== undefined
            ? { focusCreationId: update.focusPaintingId }
            : {}),
          updatedAt: title ? Date.now() : creationBoardTable.updatedAt,
        })
        .where(eq(creationBoardTable.id, id))
        .returning();
      if (!row) {
        throw DataApiErrorFactory.notFound('PaintingBoard', id);
      }
      return rowToBoard(row);
    });
  }

  /** Deleting the board cascades to its creations; their image files stay in the library. */
  async deleteBoard(id: string): Promise<void> {
    await this.dbService.withWriteTx(async (tx) => {
      const deleted = await tx
        .delete(creationBoardTable)
        .where(eq(creationBoardTable.id, id))
        .returning({ id: creationBoardTable.id });
      if (deleted.length === 0) {
        throw DataApiErrorFactory.notFound('PaintingBoard', id);
      }
    });
  }
}

async function createBoardTx(tx: Database, request: string): Promise<CreationBoardRow> {
  const [board] = await tx
    .insert(creationBoardTable)
    .values({ title: boardTitle(request) })
    .returning();
  return board as CreationBoardRow;
}

/** First line of the request, shortened; the user can rename the board later. */
function boardTitle(request: string): string {
  const firstLine = request.trim().split('\n')[0] ?? '';
  return [...firstLine].slice(0, boardTitleLength).join('').trim();
}

/** Stored only when it says something the model prompt does not. */
function normalizeBrief(brief: string | null | undefined, prompt: string): string | null {
  const trimmed = brief?.trim();
  return trimmed && trimmed !== prompt.trim() ? trimmed : null;
}

function normalizeMediaSlots(slots?: CreationMediaSlots): CreationMediaSlots | undefined {
  if (!slots || typeof slots !== 'object' || Array.isArray(slots)) {
    return undefined;
  }
  const candidate = slots as { firstFrame?: unknown; lastFrame?: unknown };
  const firstFrame =
    typeof candidate.firstFrame === 'string' && candidate.firstFrame.length > 0
      ? candidate.firstFrame
      : undefined;
  const lastFrame =
    typeof candidate.lastFrame === 'string' && candidate.lastFrame.length > 0
      ? candidate.lastFrame
      : undefined;
  if (!firstFrame && !lastFrame) {
    return undefined;
  }
  return {
    ...(firstFrame ? { firstFrame } : {}),
    ...(lastFrame ? { lastFrame } : {}),
  };
}

async function validateFilesAndSlotsTx(
  tx: Database,
  rawInputFileIds: readonly FileEntryId[],
  rawSlots?: CreationMediaSlots,
): Promise<{ inputFileIds: FileEntryId[]; slots?: CreationMediaSlots }> {
  const inputFileIds = [...new Set(rawInputFileIds)];
  const slots = normalizeMediaSlots(rawSlots);
  const slotFileIds = [slots?.firstFrame, slots?.lastFrame].filter(
    (id): id is FileEntryId => id !== undefined,
  );
  await assertFileEntriesExistTx(tx, [...inputFileIds, ...slotFileIds]);
  return { inputFileIds, ...(slots ? { slots } : {}) };
}

/** Deduplicates the ids and fails the write if any of them has no active `file_entry` row. */
async function assertFileEntriesExistTx(
  tx: Database,
  fileEntryIds: readonly FileEntryId[],
): Promise<FileEntryId[]> {
  const uniqueIds = [...new Set(fileEntryIds)];
  if (uniqueIds.length === 0) {
    return [];
  }

  const existing = await tx
    .select({ id: fileEntryTable.id })
    .from(fileEntryTable)
    .where(and(inArray(fileEntryTable.id, uniqueIds), isNull(fileEntryTable.deletedAt)));
  if (existing.length !== uniqueIds.length) {
    throw DataApiErrorFactory.notFound('FileEntry', 'one or more painting files');
  }

  return uniqueIds;
}

function normalizeModelId(providerId: string, modelId: string | null | undefined): string | null {
  if (!modelId) {
    return null;
  }
  return isUniqueModelId(modelId) ? modelId : createUniqueModelId(providerId, modelId);
}

function parseJsonObject(raw: unknown): Record<string, unknown> | null {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  return parsed as Record<string, unknown>;
}

function parseFileIdList(value: unknown): FileEntryId[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is FileEntryId => typeof item === 'string');
}

function parsePaintingFiles(raw: PaintingFiles | string | null | undefined): PaintingFiles {
  const candidate = parseJsonObject(raw);
  if (!candidate) {
    return { input: [], output: [] };
  }
  const slots = normalizeMediaSlots(candidate.slots as CreationMediaSlots | undefined);
  return {
    input: parseFileIdList(candidate.input),
    output: parseFileIdList(candidate.output),
    ...(slots ? { slots } : {}),
  };
}

function parseCreationParams(
  raw: Record<string, unknown> | string | null | undefined,
): Record<string, unknown> {
  return parseJsonObject(raw) ?? {};
}

function parseCreationAnnotations(
  raw: CreationAnnotationSnapshot | string | null | undefined,
): CreationAnnotationSnapshot | null {
  const candidate = parseJsonObject(raw);
  if (!candidate) {
    return null;
  }
  const parsed = CreationAnnotationSnapshotSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

function rowToBoard(row: CreationBoardRow): PaintingBoard {
  return {
    createdAt: timestampToISO(row.createdAt),
    focusPaintingId: row.focusCreationId,
    id: row.id,
    title: row.title,
    updatedAt: timestampToISO(row.updatedAt),
  };
}

function rowToPainting(row: RawCreationRow): Painting {
  return {
    annotations: parseCreationAnnotations(row.annotations),
    boardId: row.boardId,
    brief: row.brief,
    canvasW: row.canvasW ?? null,
    canvasX: row.canvasX ?? null,
    canvasY: row.canvasY ?? null,
    createdAt: timestampToISO(row.createdAt),
    files: parsePaintingFiles(row.files),
    groupId: row.groupId ?? null,
    id: row.id,
    kind: row.kind,
    mode: row.mode ?? null,
    modelId: row.modelId,
    orderKey: row.orderKey,
    params: parseCreationParams(row.params),
    prompt: row.prompt,
    providerId: row.providerId,
    status: row.status ?? null,
    updatedAt: timestampToISO(row.updatedAt),
  };
}

function encodeBoardCursor(cursor: BoardCursor): string {
  return JSON.stringify(cursor);
}

function decodeBoardCursor(value: string): BoardCursor {
  try {
    const parsed = JSON.parse(value) as Partial<BoardCursor>;
    if (typeof parsed.id !== 'string' || typeof parsed.updatedAt !== 'number') {
      throw new Error('Painting board cursor fields are invalid');
    }
    return { id: parsed.id, updatedAt: parsed.updatedAt };
  } catch (error) {
    throw DataApiErrorFactory.validation(
      { cursor: ['Invalid painting board cursor'] },
      error instanceof Error ? error.message : 'Invalid painting board cursor',
    );
  }
}

export const paintingService = new PaintingService();
