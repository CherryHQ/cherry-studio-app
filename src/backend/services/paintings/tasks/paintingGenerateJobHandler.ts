import type { ImageGenerationMode, ParamValues } from '@cherrystudio/provider-registry';
import type { BackgroundActivityIcon } from '@cherrystudio/ui/background-activity';
import { loggerService } from '@logger';
import { resolveScheme } from 'expo-linking';

import type {
  BackgroundActivitySession,
  BackgroundActivitySessionInput,
} from '@/backend/services/backgroundActivity/BackgroundActivityManager';
import { JobExecutionError } from '@/backend/services/jobs/JobExecutionError';
import type { JobHandlerFor } from '@/backend/services/jobs/types';
import { KeepAliveInterruptionError } from '@/backend/services/keepAlive/KeepAliveInterruptionError';
import type { ScreenAwakeLease, ScreenAwakePort } from '@/backend/services/screenAwake';
import type {
  PaintingActivityPhase,
  PaintingActivityProps,
} from '@/shared/backgroundActivity/painting';
import { createBackgroundTaskUrl } from '@/shared/backgroundActivity/taskLink';
import type { PaintingGenerationResult, ResolvedFile } from '@/shared/contracts';
import { AiRequestError } from '@/shared/contracts/aiFailure';
import { FileAttachmentError } from '@/shared/contracts/fileAttachment';
import { JOB_ERROR_CODES } from '@/shared/data/api/schemas/jobs';
import { type FileEntry, type FileEntryId, readableFilename } from '@/shared/data/types/file';
import { parseUniqueModelId, type UniqueModelId } from '@/shared/data/types/model';
import type { Painting } from '@/shared/data/types/painting';
import { createAiFailure } from '@/shared/utils/createAiFailure';
import { generatedImageExtension } from '@/shared/utils/imageFileTypes';

import type { CreateInternalEntryInput } from '../../file/fileStorage';

const logger = loggerService.withContext('PaintingGenerateJobHandler');

export const PAINTING_GENERATE_JOB_TYPE = 'painting.generate';
export const PAINTING_JOB_QUEUE = 'painting';

/** Persist identity only; execution resolves the file's current availability. */
export type PaintingGenerateJobImage = {
  fileEntryId: FileEntryId;
};

export type PaintingGenerateJobInput = {
  boardId: string;
  images: readonly PaintingGenerateJobImage[];
  mode: ImageGenerationMode;
  modelId: UniqueModelId;
  modelName: string;
  paintingId: string;
  paramValues: ParamValues;
  prompt: string;
};

declare module '@/backend/services/jobs/jobRegistry' {
  interface JobRegistry {
    'painting.generate': PaintingGenerateJobInput;
  }
}

export type PaintingAi = {
  generateImage(input: {
    inputImages: string[];
    mode: ImageGenerationMode;
    paramValues: ParamValues;
    prompt: string;
    requestOptions: { signal: AbortSignal };
    uniqueModelId: UniqueModelId;
  }): Promise<{ images: { base64: string; mediaType: string }[] }>;
};

export type PaintingFileStorage = {
  createInternalEntry(input: CreateInternalEntryInput): Promise<FileEntry>;
  discard(entries: readonly FileEntry[]): Promise<void>;
  resolve(id: FileEntryId): Promise<ResolvedFile | null>;
  readDataUrl(uri: string, mediaType: string, signal?: AbortSignal): Promise<string>;
  getUri(entry: FileEntry): string | undefined;
};

export type PaintingActivityDriver = {
  startSession: (
    input: Omit<BackgroundActivitySessionInput<PaintingActivityProps>, 'presenter'>,
  ) => BackgroundActivitySession<PaintingActivityProps>;
};

export type PaintingGenerateJobDependencies = {
  /** Platform task progress surface; omitted by callers without presentation. */
  activities?: PaintingActivityDriver;
  ai: PaintingAi;
  paintings: {
    getById(id: string): Promise<Painting>;
    replaceOutputs(
      id: string,
      outputFileIds: readonly FileEntryId[],
      signal: AbortSignal,
    ): Promise<Painting>;
  };
  storage: PaintingFileStorage;
  screenAwake?: ScreenAwakePort;
  translate?: (key: string) => string;
};

/**
 * Without a timeout a hung provider request would hold the queue's single
 * concurrency slot until the next cold start; ten minutes is generous for the
 * slowest image providers while still guaranteeing the slot comes back.
 */
const GENERATE_TIMEOUT_MS = 10 * 60_000;

export function createPaintingGenerateJobHandler(
  dependencies: PaintingGenerateJobDependencies,
): JobHandlerFor<'painting.generate'> {
  const translate = dependencies.translate ?? ((key: string) => key);
  return {
    defaultConcurrency: 1,
    defaultQueue: () => PAINTING_JOB_QUEUE,
    defaultRetryPolicy: { backoff: 'none', baseDelayMs: 0, maxAttempts: 1, maxDelayMs: 0 },
    defaultTimeoutMs: GENERATE_TIMEOUT_MS,
    // The class states the product promise ("keeps generating while you do
    // something else"); the dispatch loop honors it with a keep-alive lease.
    executionClass: 'user-continued',
    continuedProcessing: (input) => ({
      deepLinkUrl: paintingTaskUrl(input.paintingId),
      title: input.modelName,
      subtitle: translate('painting.backgroundActivity.generating'),
    }),
    recovery: 'abandon',
    // Deleting the receipt this job writes through must cancel it first. The
    // input already carries the id, so no `paintingId -> jobId` index is needed:
    // the registration is that index, for as long as the execution lives.
    scopes: (input) => [
      { id: input.paintingId, kind: 'painting' },
      { id: input.boardId, kind: 'painting-board' },
    ],
    async execute(ctx): Promise<PaintingGenerationResult> {
      const { images, mode, modelId, modelName, paintingId, paramValues, prompt } = ctx.input;
      const { ai, paintings, storage } = dependencies;
      const startedAtEpochMs = Date.now();
      let screenAwakeLease: ScreenAwakeLease | undefined;
      const release = () => {
        const lease = screenAwakeLease;
        screenAwakeLease = undefined;
        lease?.release();
      };
      const session = dependencies.activities?.startSession({
        deepLinkUrl: paintingTaskUrl(paintingId),
        // The dispatch loop already holds the user-continued keep-alive lease.
        keepAlive: false,
        props: paintingActivityProps(translate, 'generating', modelName, prompt, startedAtEpochMs),
        tag: 'painting.generate',
      });

      try {
        // The in-memory fence does not survive restart. Recheck ownership before file/provider I/O.
        throwIfAborted(ctx.signal);
        screenAwakeLease = dependencies.screenAwake?.acquire('painting.generate');
        ctx.signal.addEventListener('abort', release, { once: true });
        if (ctx.signal.aborted) release();
        const receipt = await paintings.getById(paintingId);
        if (receipt.boardId !== ctx.input.boardId) throw new Error('Painting board is unavailable');
        throwIfAborted(ctx.signal);
        const inputImages = await Promise.all(
          images.map(async ({ fileEntryId }) => {
            throwIfAborted(ctx.signal);
            const file = await storage.resolve(fileEntryId);
            throwIfAborted(ctx.signal);
            if (!file) throw new FileAttachmentError({ code: 'unavailable', fileEntryId });
            return storage.readDataUrl(file.uri, file.entry.mediaType, ctx.signal);
          }),
        );
        throwIfAborted(ctx.signal);
        ctx.reportProgress(25);
        const result = await ai.generateImage({
          inputImages,
          mode,
          paramValues,
          prompt,
          requestOptions: { signal: ctx.signal },
          uniqueModelId: modelId,
        });
        throwIfAborted(ctx.signal);

        if (result.images.length === 0) {
          const parsedModel = parseUniqueModelId(modelId);
          const message =
            'Image provider returned no image (response parsing yielded no usable image fields)';
          const { failure } = createAiFailure({
            code: 'invalid_response',
            message,
            origin: 'provider',
            retryable: false,
            context: {
              providerId: parsedModel.providerId,
              modelId: parsedModel.modelId,
            },
          });
          throw new JobExecutionError({
            code: JOB_ERROR_CODES.HANDLER_THREW,
            message,
            retryable: false,
            params: { failure },
          });
        }
        ctx.reportProgress(50);

        const createdOutputs: FileEntry[] = [];
        let outputRefsCommitted = false;
        try {
          for (const [index, image] of result.images.entries()) {
            throwIfAborted(ctx.signal);
            createdOutputs.push(
              await storage.createInternalEntry({
                data: image.base64,
                mediaType: image.mediaType,
                name: readableFilename(prompt, {
                  extension: generatedImageExtension(image.mediaType),
                  fallback: 'Image',
                  ordinal: index + 1,
                }),
                provenance: 'generated',
                aiOperation: 'generate',
                source: 'base64',
              }),
            );
          }
          throwIfAborted(ctx.signal);
          ctx.reportProgress(75);
          const painting = await paintings.replaceOutputs(
            paintingId,
            createdOutputs.map((entry) => entry.id),
            ctx.signal,
          );
          outputRefsCommitted = true;
          throwIfAborted(ctx.signal);
          ctx.reportProgress(100);
          const persistedOutputIds = new Set(painting.files.output);
          const outputs = createdOutputs.map((entry) => {
            if (!persistedOutputIds.has(entry.id)) {
              throw new Error('Generated painting has a missing output file');
            }
            const uri = storage.getUri(entry);
            if (!uri) {
              throw new Error(`Generated painting file is unavailable: ${entry.id}`);
            }
            return {
              fileEntryId: entry.id,
              mediaType: entry.mediaType,
              name: entry.filename,
              size: entry.size,
              uri,
            };
          });

          release();
          await session?.finish(
            paintingActivityProps(translate, 'completed', modelName, prompt, startedAtEpochMs),
          );
          return { outputs, painting };
        } catch (error) {
          if (!outputRefsCommitted) {
            try {
              await storage.discard(createdOutputs);
            } catch (discardError) {
              logger.warn('Failed to discard uncommitted painting outputs', discardError as Error, {
                paintingId,
              });
            }
          }
          throw error;
        }
      } catch (error) {
        release();
        const phase: PaintingActivityPhase =
          ctx.signal.aborted && !(ctx.signal.reason instanceof KeepAliveInterruptionError)
            ? 'cancelled'
            : 'failed';
        await session?.finish(
          paintingActivityProps(translate, phase, modelName, prompt, startedAtEpochMs),
        );
        if (error instanceof AiRequestError) {
          throw new JobExecutionError({
            code: JOB_ERROR_CODES.HANDLER_THREW,
            message: error.message,
            retryable: error.detail.retryable,
            params: { failure: error.detail.failure },
          });
        }
        throw error;
      } finally {
        ctx.signal.removeEventListener('abort', release);
        release();
      }
    },
  };
}

function paintingTaskUrl(paintingId: string): string {
  return createBackgroundTaskUrl(resolveScheme({}), { kind: 'painting', paintingId });
}

function paintingActivityProps(
  translate: (key: string) => string,
  phase: PaintingActivityPhase,
  modelName: string,
  preview: string,
  startedAtEpochMs: number,
): PaintingActivityProps {
  return {
    ...(modelName.trim() ? { attribution: modelName.trim() } : {}),
    compactIcon: 'paintbrush',
    ...(phase === 'completed'
      ? { compactLabel: translate('backgroundActivity.completed') }
      : phase === 'cancelled'
        ? { compactLabel: translate('backgroundActivity.cancelled') }
        : phase === 'failed'
          ? { compactLabel: translate('painting.backgroundActivity.failed') }
          : {}),
    detail: translate(`painting.backgroundActivity.${phase}`),
    icon: paintingActivityIcon(phase),
    phase,
    startedAtEpochMs,
    title: translate('painting.backgroundActivity.title'),
    ...(preview.trim() ? { preview: preview.trim() } : {}),
  };
}

function paintingActivityIcon(phase: PaintingActivityPhase): BackgroundActivityIcon {
  switch (phase) {
    case 'cancelled':
      return 'x-circle';
    case 'completed':
      return 'check-circle';
    case 'failed':
      return 'warning-triangle';
    case 'generating':
      return 'paintbrush';
  }
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw signal.reason ?? new Error('Painting generation aborted');
  }
}
