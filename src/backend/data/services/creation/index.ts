import { and, eq, inArray, isNull } from 'drizzle-orm';

import { application } from '@/backend/core/application';
import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import { creationChangePaths } from '@/backend/data/creationChanges';
import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import type { Database } from '@/backend/data/db/DbService';
import {
  creationFileRefTable as refs,
  type CreationRow,
  creationTable,
  fileEntryTable,
  paintingNodeTable,
} from '@/backend/data/db/schemas';
import { videoJobKey } from '@/shared/contracts/videos';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import type { CursorPaginationResponse } from '@/shared/data/api/types';
import type { Creation, CreationFiles, CreationListQuery } from '@/shared/data/types/creation';
import type { FileEntryId } from '@/shared/data/types/file';
import { createUniqueModelId, isUniqueModelId } from '@/shared/data/types/model';

import { jobService } from '../job';
import { decodeListCursor, encodeCursor, keysetOrdering } from '../utils/keysetCursor';
import { computeNewOrderKey } from '../utils/orderKey';
import { timestampToISO } from '../utils/rowMappers';

type CompletedGeneration = Pick<
  Creation,
  'id' | 'kind' | 'providerId' | 'modelId' | 'prompt' | 'files'
>;

export function normalizeCreationModelId(providerId: string, modelId?: string | null) {
  if (!modelId) return null;
  return isUniqueModelId(modelId) ? modelId : createUniqueModelId(providerId, modelId);
}

export async function assertCreationFilesTx(tx: Database, ids: readonly FileEntryId[]) {
  const unique = [...new Set(ids)];
  if (!unique.length) return;
  const existing = await tx
    .select({ id: fileEntryTable.id })
    .from(fileEntryTable)
    .where(and(inArray(fileEntryTable.id, unique), isNull(fileEntryTable.deletedAt)));
  if (existing.length !== unique.length) {
    throw DataApiErrorFactory.notFound('FileEntry', 'one or more creation files');
  }
}

function mapCreation(row: CreationRow, files: CreationFiles): Creation {
  return {
    ...row,
    createdAt: timestampToISO(row.createdAt),
    updatedAt: timestampToISO(row.updatedAt),
    files,
  };
}

async function hydrate(db: Database, rows: CreationRow[]): Promise<Creation[]> {
  if (!rows.length) return [];
  const files = new Map<string, CreationFiles>(
    rows.map((row) => [row.id, { input: [], output: [] }]),
  );
  const members = await db
    .select({ id: refs.sourceId, role: refs.role, file: refs.fileEntryId })
    .from(refs)
    .where(inArray(refs.sourceId, [...files.keys()]));
  for (const member of members) files.get(member.id)![member.role].push(member.file);
  return rows.map((row) => mapCreation(row, files.get(row.id)!));
}

async function readCreation(db: Database, id: string) {
  const rows = await db.select().from(creationTable).where(eq(creationTable.id, id)).limit(1);
  return (await hydrate(db, rows))[0] ?? null;
}

const ordering = keysetOrdering(creationTable.orderKey, creationTable.id, {
  major: 'asc',
  tie: 'asc',
});

export class CreationService {
  getById(id: string) {
    return application.get('DbService').withReadDb((db) => readCreation(db, id));
  }

  /** A filename, canvas edge or nearby job does not establish media authorship. */
  findUniqueVideoByOutput(fileId: FileEntryId) {
    return application.get('DbService').withReadDb(async (db) => {
      const owners = await db
        .select({ id: refs.sourceId })
        .from(refs)
        .innerJoin(creationTable, eq(creationTable.id, refs.sourceId))
        .where(
          and(
            eq(refs.fileEntryId, fileId),
            eq(refs.role, 'output'),
            eq(creationTable.kind, 'video'),
          ),
        )
        .limit(2);
      return owners.length === 1 ? readCreation(db, owners[0].id) : null;
    });
  }

  listByCursor(query: CreationListQuery = {}): Promise<CursorPaginationResponse<Creation>> {
    const cursor = decodeListCursor(query.cursor, (key) => key, 'creation');
    const limit =
      query.limit !== undefined && Number.isFinite(query.limit)
        ? Math.max(1, Math.min(100, Math.trunc(query.limit)))
        : 20;
    return application.get('DbService').withReadDb(async (db) => {
      const rows = await db
        .select()
        .from(creationTable)
        .where(
          and(
            query.kind ? eq(creationTable.kind, query.kind) : undefined,
            query.providerId ? eq(creationTable.providerId, query.providerId) : undefined,
            cursor ? ordering.where(cursor) : undefined,
          ),
        )
        .orderBy(...ordering.orderBy)
        .limit(limit + 1);
      const last = rows[limit - 1];
      return {
        items: await hydrate(db, rows.slice(0, limit)),
        ...(last && rows.length > limit
          ? { nextCursor: encodeCursor(last.orderKey, last.id) }
          : {}),
      };
    });
  }

  /** Remove only a video receipt. The foreign key drops its memberships, leaving files and jobs intact. */
  async deleteVideo(id: string) {
    storageMutationGate.assertWritable();
    await application.get('DbService').withWriteTx(async (tx) => {
      storageMutationGate.assertWritable();
      if (await jobService.findActiveByIdempotencyKeyTx(tx, videoJobKey(id))) {
        throw DataApiErrorFactory.conflict('Video is still being finalized', 'Creation');
      }
      // Pre-migration video nodes can belong to a painting. Only its board may remove that receipt.
      const [owner] = await tx
        .select({ id: paintingNodeTable.id })
        .from(paintingNodeTable)
        .where(eq(paintingNodeTable.id, id))
        .limit(1);
      if (owner) throw DataApiErrorFactory.conflict('Creation belongs to a painting', 'Creation');
      const [removed] = await tx
        .delete(creationTable)
        .where(and(eq(creationTable.id, id), eq(creationTable.kind, 'video')))
        .returning({ id: creationTable.id });
      if (!removed) throw DataApiErrorFactory.notFound('Video', id);
    });
    publishDataApiChanges(creationChangePaths([id]));
    return undefined;
  }

  /** Use the preallocated intent ID to settle a recovered job exactly once. */
  async create(input: CompletedGeneration) {
    const receipt = await application
      .get('DbService')
      .withWriteTx((tx) => this.createTx(tx, input));
    publishDataApiChanges(creationChangePaths([receipt.id]));
    return receipt;
  }

  async createTx(tx: Database, input: CompletedGeneration): Promise<Creation> {
    const { id, kind, providerId, prompt } = input;
    const modelId = normalizeCreationModelId(providerId, input.modelId);
    const files = {
      input: [...new Set(input.files.input)],
      output: [...new Set(input.files.output)],
    };
    if (!files.output.length) {
      throw DataApiErrorFactory.validation({ files: ['A completed generation needs an output'] });
    }
    const existing = await readCreation(tx, id);
    if (existing) {
      const sameFiles = (role: keyof CreationFiles) =>
        files[role].length === existing.files[role].length &&
        files[role].every((file) => existing.files[role].includes(file));
      if (
        existing.kind !== kind ||
        existing.providerId !== providerId ||
        existing.modelId !== modelId ||
        existing.prompt !== prompt ||
        !sameFiles('input') ||
        !sameFiles('output')
      ) {
        throw DataApiErrorFactory.conflict(
          'Generation identifier already belongs to another result',
          'Creation',
        );
      }
      return { ...existing, files };
    }
    await assertCreationFilesTx(tx, [...files.input, ...files.output]);
    const orderKey = await computeNewOrderKey(
      tx,
      creationTable,
      { position: 'first' },
      { pkColumn: creationTable.id },
    );
    const [row] = await tx
      .insert(creationTable)
      .values({ id, kind, providerId, modelId, prompt, orderKey })
      .returning();
    await tx
      .insert(refs)
      .values(
        (['input', 'output'] as const).flatMap((role) =>
          files[role].map((fileEntryId) => ({ sourceId: id, fileEntryId, role })),
        ),
      );
    // The caller knows the submitted order. Reading an unordered membership table would lose it.
    return mapCreation(row, files);
  }
}

export const creationService = new CreationService();
