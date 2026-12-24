import type { ImageGenerationMode, ParamValues } from '@cherrystudio/provider-registry';

import type { ResourceScopeCoordinator } from '@/backend/core/resources/ResourceScopeCoordinator';
import type { OperationHandle } from '@/backend/core/resources/types';
import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import type { Database } from '@/backend/data/db/DbService';
import type { FileModule, ResolvedFile } from '@/shared/contracts/file';
import type {
  PaintingGenerationInput,
  PaintingGenerationStart,
  PaintingsModule,
  ResolvedPaintingFiles,
} from '@/shared/contracts/paintings';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import type { FileEntryId } from '@/shared/data/types/file';
import type { Model, UniqueModelId } from '@/shared/data/types/model';
import { parseUniqueModelId } from '@/shared/data/types/model';
import type {
  CreationAnnotationSnapshot,
  CreationKind,
  CreationMediaSlots,
  Painting,
} from '@/shared/data/types/painting';
import { createPaintingGenerationStrategy } from '@/shared/utils/paintingGenerationStrategy';

import type {
  PaintingGenerateJobImage,
  PaintingGenerateJobInput,
} from './tasks/paintingGenerateJobHandler';

type PaintingReceiptInput = {
  annotations?: CreationAnnotationSnapshot;
  boardId?: string;
  brief?: string;
  inputFileIds: readonly FileEntryId[];
  kind?: CreationKind;
  mode: ImageGenerationMode;
  modelId: string;
  params: ParamValues;
  prompt: string;
  providerId: string;
  slots?: CreationMediaSlots;
};

type PaintingGenerationPersistence = {
  createTx(tx: Database, input: PaintingReceiptInput): Promise<Painting>;
  resetForRetryTx(tx: Database, id: string, input: PaintingReceiptInput): Promise<Painting>;
};

type PaintingFileRepository = {
  resolve(id: FileEntryId): Promise<ResolvedFile | null>;
};

/**
 * Painting-scoped slice of the job runtime, closed over the concrete type in
 * composition so the module never touches the runtime or JobService directly.
 */
type PaintingJobsPort = {
  cancelGenerate(jobId: string): Promise<void>;
  enqueueGenerateTx(
    tx: Database,
    input: PaintingGenerateJobInput,
    opts: { idempotencyKey: string },
  ): Promise<{ id: string }>;
  listActiveGenerateTx(tx: Database): Promise<readonly { input: unknown }[]>;
  findActiveGenerateTx(
    tx: Database,
    idempotencyKey: string,
  ): Promise<{ id: string; input: unknown } | null>;
};

export type PaintingsModuleDependencies = {
  db: { withWriteTx<TValue>(fn: (tx: Database) => Promise<TValue>): Promise<TValue> };
  files: PaintingFileRepository & Pick<FileModule, 'prepareAttachments'>;
  getModel(id: UniqueModelId): Promise<Model | null>;
  jobs: PaintingJobsPort;
  paintings: PaintingGenerationPersistence;
  scopes: Pick<ResourceScopeCoordinator, 'register'>;
};

export function createPaintingsModule(dependencies: PaintingsModuleDependencies): PaintingsModule {
  return {
    cancelGeneration: (jobId) => dependencies.jobs.cancelGenerate(jobId),
    resolveFiles: async (painting: Painting): Promise<ResolvedPaintingFiles> => {
      const [inputs, outputs] = await Promise.all([
        resolveFileEntries(dependencies.files, painting.files.input),
        resolveFileEntries(dependencies.files, painting.files.output),
      ]);
      return { inputs, outputs };
    },
    startGeneration: (input) => startGeneration(dependencies, input),
  };
}

/** Validate all library references before creating a receipt or starting durable work. */
async function startGeneration(
  dependencies: PaintingsModuleDependencies,
  input: PaintingGenerationInput,
): Promise<PaintingGenerationStart> {
  storageMutationGate.assertWritable();
  const prompt = input.prompt.trim();
  const model = await dependencies.getModel(input.modelId);
  const strategy = createPaintingGenerationStrategy(model ?? undefined);
  const prepared = await dependencies.files.prepareAttachments({
    fileEntryIds: [...new Set(input.fileEntryIds)],
    target: strategy.resolveAttachmentTarget(input.mode),
  });
  const request = strategy.prepare({
    images: prepared.map(({ entry }) => ({
      fileEntryId: entry.id,
      name: entry.filename,
      mediaType: entry.mediaType,
      size: entry.size,
    })),
    prompt,
    mode: input.mode,
    paramValues: input.paramValues,
  });
  const signature = generationSignature({
    ...input,
    ...request,
    fileEntryIds: prepared.map(({ entry }) => entry.id),
  });
  const images: PaintingGenerateJobImage[] = prepared.map((file) => ({
    fileEntryId: file.entry.id,
  }));
  const { providerId } = parseUniqueModelId(input.modelId);
  storageMutationGate.assertWritable();
  const controller = new AbortController();
  let settle!: () => void;
  const settled = new Promise<void>((resolve) => {
    settle = resolve;
  });
  let admission: OperationHandle | undefined;
  try {
    const result = await dependencies.db.withWriteTx(async (tx) => {
      storageMutationGate.assertWritable();
      const existing = await dependencies.jobs.findActiveGenerateTx(tx, signature);
      if (existing) {
        return {
          boardId: activeJobBoardId(existing.input),
          jobId: existing.id,
          paintingId: activeJobPaintingId(existing.input),
        };
      }
      if (input.paintingId) {
        const active = await dependencies.jobs.listActiveGenerateTx(tx);
        if (active.some((job) => readPaintingId(job.input) === input.paintingId)) {
          throw DataApiErrorFactory.conflict(
            'Painting already has an active generation job',
            'Painting',
          );
        }
      }
      const receiptInput = {
        ...(input.annotations ? { annotations: input.annotations } : {}),
        ...(input.boardId ? { boardId: input.boardId } : {}),
        ...(input.brief ? { brief: input.brief } : {}),
        inputFileIds: images.map((image) => image.fileEntryId),
        ...(input.kind ? { kind: input.kind } : {}),
        mode: request.mode,
        modelId: input.modelId,
        params: request.paramValues,
        prompt,
        providerId,
        ...(input.slots ? { slots: input.slots } : {}),
      };
      const receipt = input.paintingId
        ? await dependencies.paintings.resetForRetryTx(tx, input.paintingId, receiptInput)
        : await dependencies.paintings.createTx(tx, receiptInput);
      // Registration rejects a deletion that started while receipt creation was awaiting SQL.
      // Keep it until commit/rollback; deletion must not queue its mutation ahead of admission.
      admission = dependencies.scopes.register({
        kind: 'painting.admit',
        scopes: [
          { id: receipt.id, kind: 'painting' },
          { id: receipt.boardId, kind: 'painting-board' },
        ],
        cancel: (reason) => controller.abort(new Error(reason)),
        settled,
      });
      const handle = await dependencies.jobs.enqueueGenerateTx(
        tx,
        {
          boardId: receipt.boardId,
          images,
          mode: request.mode,
          modelId: input.modelId,
          modelName: input.modelName,
          paintingId: receipt.id,
          paramValues: request.paramValues,
          prompt,
          receiptUpdatedAt: receipt.updatedAt,
        },
        { idempotencyKey: signature },
      );
      controller.signal.throwIfAborted();
      return { boardId: receipt.boardId, jobId: handle.id, paintingId: receipt.id };
    });
    controller.signal.throwIfAborted();
    return result;
  } finally {
    admission?.release();
    settle();
  }
}

async function resolveFileEntries(files: PaintingFileRepository, ids: readonly FileEntryId[]) {
  const entries = await Promise.all(ids.map((id) => files.resolve(id)));
  return entries.filter((entry) => entry !== null);
}

/**
 * The active job carries the receipt it writes into; an enqueued
 * `painting.generate` always has one, so a missing id means the ledger row was
 * written by something other than {@link startGeneration}.
 */
function readPaintingId(jobInput: unknown): unknown {
  return (jobInput as Partial<PaintingGenerateJobInput> | null)?.paintingId;
}

function activeJobPaintingId(jobInput: unknown): string {
  const paintingId = readPaintingId(jobInput);
  if (typeof paintingId !== 'string' || paintingId.length === 0) {
    throw new Error('Active painting.generate job has no paintingId in its input');
  }
  return paintingId;
}

function activeJobBoardId(jobInput: unknown): string {
  const input = jobInput as Partial<PaintingGenerateJobInput> | null;
  if (typeof input?.boardId !== 'string' || input.boardId.length === 0)
    throw new Error('Active painting.generate job has no boardId in its input');
  return input.boardId;
}

/**
 * `paintingId` participates so that retrying an interrupted receipt does not
 * collide with generating the very same prompt as a brand-new painting — same
 * inputs, different intent, and the idempotency hit would silently hand the
 * caller back the wrong receipt.
 */
function generationSignature(
  input: PaintingGenerationInput & { mode: ImageGenerationMode },
): string {
  return JSON.stringify({
    annotations: input.annotations ?? null,
    boardId: input.boardId ?? null,
    brief: input.brief?.trim() || null,
    images: input.fileEntryIds,
    kind: input.kind ?? 'image',
    mode: input.mode,
    modelId: input.modelId,
    paintingId: input.paintingId ?? null,
    paramValues: sortRecord(input.paramValues),
    prompt: input.prompt,
    slots: input.slots ? sortRecord(input.slots) : null,
  });
}

function sortRecord(values: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(values).sort(([left], [right]) => left.localeCompare(right)),
  );
}
