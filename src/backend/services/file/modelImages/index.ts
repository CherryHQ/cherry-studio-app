import { fromByteArray } from 'base64-js';
import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat, type ImageRef } from 'expo-image-manipulator';

import { loggerService } from '@/shared/core/logger/LoggerService';
import { isAiSupportedImageMediaType } from '@/shared/utils/imageFileTypes';

import {
  detectImageContainerMimeType,
  readImageHeaderInfo,
  validImageDimensions,
} from '../formats/image';

const logger = loggerService.withContext('ModelImageProcessor');
const MAX_ATTEMPTS = 5;
let queue: Promise<unknown> = Promise.resolve();

/** Keep at most one tool image's decoded pixels in memory during fitting. */
export function createNativeModelImageProcessor() {
  const prepare: typeof prepareImage = (bytes, mimeType, limits) => {
    const run = queue.then(() => prepareImage(bytes, mimeType, limits));
    queue = run.catch(() => undefined);
    return run;
  };
  return { prepare };
}

async function prepareImage(
  bytes: Uint8Array,
  mimeType: string,
  limits: { readonly maxWidth: number; readonly maxHeight: number; readonly maxBytes: number },
) {
  const declaredMime = mimeType.trim().toLowerCase();
  const maxWidth = Math.floor(limits.maxWidth);
  const maxHeight = Math.floor(limits.maxHeight);
  const rawByteLimit = Math.floor((limits.maxBytes * 3) / 4);
  if (limits.maxBytes < 4 || Math.min(maxWidth, maxHeight, bytes.byteLength) < 1) return undefined;

  const detectedMime = detectImageContainerMimeType(bytes);
  if (detectedMime === undefined) return undefined;
  const header = readImageHeaderInfo(bytes, detectedMime);
  if (!header || !validImageDimensions(header.width, header.height)) return undefined;

  const canPassThrough =
    detectedMime === declaredMime &&
    isAiSupportedImageMediaType(detectedMime) &&
    !header.needsOrientation &&
    header.width <= maxWidth &&
    header.height <= maxHeight &&
    base64Length(bytes.byteLength) <= limits.maxBytes;

  // Expo renders a single frame; keep an inline animated GIF/WebP intact or omit it.
  if (!canPassThrough && header.animated) return undefined;

  let source: File | undefined;
  let context: ReturnType<typeof ImageManipulator.manipulate> | undefined;
  let image: ImageRef | undefined;
  try {
    const directory = new Directory(Paths.cache, 'ModelImages');
    directory.create({ idempotent: true, intermediates: true });
    source = new File(directory, `model-image-${randomUUID()}`);
    source.create();
    await source.write(bytes);
    context = ImageManipulator.manipulate(source.uri, { maxWidth, maxHeight });
    image = await context.renderAsync();
    if (!validImageDimensions(image.width, image.height)) return undefined;
    if (canPassThrough) return { data: fromByteArray(bytes), mimeType: detectedMime };

    const originalWidth = header.width;
    const originalHeight = header.height;
    const format = detectedMime === 'image/webp' ? SaveFormat.WEBP : SaveFormat.JPEG;
    const outputMimeType = format === SaveFormat.WEBP ? 'image/webp' : 'image/jpeg';
    let scale = Math.min(1, maxWidth / image.width, maxHeight / image.height);
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const outputContext = ImageManipulator.manipulate(image);
      let rendered: ImageRef | undefined;
      try {
        if (scale < 1) {
          outputContext.resize({
            width: Math.max(1, Math.round(image.width * scale)),
            height: Math.max(1, Math.round(image.height * scale)),
          });
        }
        rendered = await outputContext.renderAsync();
        if (attempt === 0 && detectedMime === 'image/png') {
          const pngAttempt = await encodeAttempt(
            rendered,
            { format: SaveFormat.PNG },
            'image/png',
            declaredMime,
            originalWidth,
            originalHeight,
            maxWidth,
            maxHeight,
            limits.maxBytes,
          );
          if (pngAttempt.kind === 'ok') return pngAttempt.result;
          if (pngAttempt.kind === 'invalid') return undefined;
        }
        const fallbackAttempt = await encodeAttempt(
          rendered,
          { compress: (85 - attempt * 5) / 100, format },
          outputMimeType,
          declaredMime,
          originalWidth,
          originalHeight,
          maxWidth,
          maxHeight,
          limits.maxBytes,
        );
        if (fallbackAttempt.kind === 'ok') return fallbackAttempt.result;
        if (fallbackAttempt.kind === 'invalid') return undefined;
        scale *= Math.min(0.8, Math.sqrt(Math.max(1, rawByteLimit) / fallbackAttempt.size) * 0.9);
      } finally {
        release(rendered);
        release(outputContext);
      }
    }
    return undefined;
  } catch {
    return undefined;
  } finally {
    release(image);
    release(context);
    deleteTemporaryFile(source);
  }
}

async function encodeAttempt(
  rendered: ImageRef,
  saveOptions: { format: SaveFormat; compress?: number },
  outputMimeType: string,
  declaredMime: string,
  originalWidth: number,
  originalHeight: number,
  maxWidth: number,
  maxHeight: number,
  maxBytes: number,
) {
  let encoded: File | undefined;
  try {
    const saved = await rendered.saveAsync(saveOptions);
    encoded = new File(saved.uri);
    const { size } = encoded;
    if (!Number.isSafeInteger(size) || size <= 0) return { kind: 'invalid' as const };
    if (
      base64Length(size) <= maxBytes &&
      validImageDimensions(saved.width, saved.height) &&
      saved.width <= maxWidth &&
      saved.height <= maxHeight
    ) {
      return {
        kind: 'ok' as const,
        result: {
          data: fromByteArray(await encoded.bytes()),
          mimeType: outputMimeType,
          ...(originalWidth !== saved.width || originalHeight !== saved.height
            ? {
                resized: {
                  from: { width: originalWidth, height: originalHeight },
                  to: { width: saved.width, height: saved.height },
                },
              }
            : {}),
          ...(outputMimeType !== declaredMime ? { convertedFrom: declaredMime } : {}),
        },
      };
    }
    return { kind: 'too-large' as const, size };
  } finally {
    deleteTemporaryFile(encoded);
  }
}

function base64Length(byteLength: number): number {
  return Math.ceil(byteLength / 3) * 4;
}

function release(resource: { release(): void } | undefined): void {
  try {
    resource?.release();
  } catch (error) {
    logger.warn('Failed to release a model image resource', { error });
  }
}

function deleteTemporaryFile(file: File | undefined): void {
  try {
    if (file?.exists) file.delete();
  } catch (error) {
    logger.warn('Failed to delete a temporary model image', { error });
  }
}
