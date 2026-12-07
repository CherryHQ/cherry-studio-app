import { File, FileMode } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import type { ImageEditInput } from '@/shared/contracts/fileImageEdit';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { FALLBACK_MEDIA_TYPE, filenameExtension } from '@/shared/data/types/file';
import {
  imageMediaTypeFromExtension,
  imageMediaTypeFromHeader,
  isImageFileExtension,
} from '@/shared/utils/imageFileTypes';

const logger = loggerService.withContext('importedImageNormalization');

/**
 * About 2.2 MB. Every request replays the conversation's images, so each stays far below the
 * strictest provider per-image limit (Anthropic: 5 MB of base64) and many-image requests stay small.
 */
export const IMPORTED_IMAGE_MAX_BYTES = 2_330_168;
/** Vision models downscale beyond roughly this edge, so larger pixels only cost upload time. */
export const IMPORTED_IMAGE_MAX_DIMENSION = 2048;
const MAX_ATTEMPTS = 5;

// PNG ignores encoder quality, so an oversized PNG can only shrink as a JPEG.
// HEIC and HEIF become JPEG even when they already fit because models may not support them.
// Animated GIFs and formats the encoder cannot write are stored untouched.
const OUTPUT_FORMATS: Readonly<
  Partial<
    Record<
      string,
      { extension: string; format: SaveFormat; mediaType: string; alwaysConvert?: true }
    >
  >
> = {
  'image/heic': {
    extension: 'jpg',
    format: SaveFormat.JPEG,
    mediaType: 'image/jpeg',
    alwaysConvert: true,
  },
  'image/heif': {
    extension: 'jpg',
    format: SaveFormat.JPEG,
    mediaType: 'image/jpeg',
    alwaysConvert: true,
  },
  'image/jpeg': { extension: 'jpg', format: SaveFormat.JPEG, mediaType: 'image/jpeg' },
  'image/png': { extension: 'jpg', format: SaveFormat.JPEG, mediaType: 'image/jpeg' },
  'image/webp': { extension: 'webp', format: SaveFormat.WEBP, mediaType: 'image/webp' },
};

export type NormalizedImportedImage = {
  mediaType: string;
  name: string;
  /** A temporary file; the caller deletes it once it has been copied into managed storage. */
  uri: string;
};

// Even bounded images retain pixels during encoding; a multi-photo pick must not hold several at once.
let queue: Promise<unknown> = Promise.resolve();

function enqueueImageWork<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work);
  queue = run.catch(() => undefined);
  return run;
}

/**
 * Converts HEIC/HEIF to JPEG and bounds oversized still images before they become managed files.
 * Returns undefined when no conversion is needed or encoding fails, so import keeps the original.
 */
export function normalizeImportedImage(input: {
  mediaType?: string;
  name?: string;
  uri: string;
}): Promise<NormalizedImportedImage | undefined> {
  return enqueueImageWork(() => normalize(input));
}

/**
 * Decodes a camera photo within memory-safe bounds, applies the normalized crop rectangle,
 * and encodes a single bounded JPEG ready for managed storage.
 */
export function cropImportedImage(
  uri: string,
  crop: ImageEditInput['crop'],
): Promise<{ uri: string; release(): void }> {
  return enqueueImageWork(() => cropAndEncode(uri, crop));
}

/** Above this size, an image embedded in a document is re-encoded; most photos land well below it. */
export const EMBEDDED_IMAGE_MAX_BYTES = 1024 * 1024;

/**
 * A PNG/JPEG copy of a managed image for embedding into a document: small PNG/JPEG files are used
 * as they are (undefined); larger ones, and other still formats, become a JPEG of at most 2048 px
 * and about 1 MiB. Undefined also when the image cannot be decoded.
 */
export function prepareEmbeddedImage(input: {
  mediaType: string;
  name: string;
  uri: string;
}): Promise<NormalizedImportedImage | undefined> {
  return enqueueImageWork(() => prepareEmbedded(input));
}

async function prepareEmbedded(input: {
  mediaType: string;
  name: string;
  uri: string;
}): Promise<NormalizedImportedImage | undefined> {
  try {
    const size = new File(input.uri).size;
    if (
      ['image/png', 'image/jpeg'].includes(input.mediaType) &&
      Number.isSafeInteger(size) &&
      size <= EMBEDDED_IMAGE_MAX_BYTES
    )
      return undefined;
    const uri = await encodeWithinLimit(input.uri, SaveFormat.JPEG, EMBEDDED_IMAGE_MAX_BYTES);
    return uri
      ? { mediaType: 'image/jpeg', name: withExtension(input.name, 'jpg'), uri }
      : undefined;
  } catch (error) {
    logger.warn('Failed to prepare an image for embedding', error as Error);
    return undefined;
  }
}

export function discardNormalizedImage(image: NormalizedImportedImage): void {
  try {
    const file = new File(image.uri);
    if (file.exists) file.delete();
  } catch (error) {
    logger.warn('Failed to discard a normalized image', error as Error);
  }
}

function resolveSourceMediaType(
  source: File,
  input: { mediaType?: string; name?: string },
): string {
  const mediaType = (
    input.mediaType ||
    source.type ||
    imageMediaTypeFromExtension(source.extension?.replace(/^\./, ''))
  ).toLowerCase();
  const isGeneric = mediaType === FALLBACK_MEDIA_TYPE || mediaType === 'image/*';
  if (!isGeneric && !OUTPUT_FORMATS[mediaType]?.alwaysConvert) return mediaType;

  // Check the bytes before trusting metadata that could send a sequence to the still encoder.
  const handle = source.open(FileMode.ReadOnly);
  let headerMediaType: string | undefined;
  try {
    headerMediaType = imageMediaTypeFromHeader(handle.readBytesSync(64));
  } finally {
    handle.close();
  }

  if (headerMediaType) {
    return OUTPUT_FORMATS[headerMediaType]?.alwaysConvert ? headerMediaType : FALLBACK_MEDIA_TYPE;
  }
  if (!isGeneric) return mediaType;

  const inferredMediaType = [
    source.type?.toLowerCase(),
    imageMediaTypeFromExtension(source.extension?.replace(/^\./, '')),
    imageMediaTypeFromExtension(input.name ? filenameExtension(input.name) : undefined),
  ].find((candidate) => candidate && OUTPUT_FORMATS[candidate]?.alwaysConvert);
  return inferredMediaType ?? mediaType;
}

async function normalize(input: {
  mediaType?: string;
  name?: string;
  uri: string;
}): Promise<NormalizedImportedImage | undefined> {
  try {
    const source = new File(input.uri);
    const sourceSize = source.size;
    if (!Number.isSafeInteger(sourceSize) || sourceSize <= 0) return undefined;

    const sourceMediaType = resolveSourceMediaType(source, input);
    const output = OUTPUT_FORMATS[sourceMediaType];
    if (!output || (!output.alwaysConvert && sourceSize <= IMPORTED_IMAGE_MAX_BYTES)) {
      return undefined;
    }

    const uri = await encodeWithinLimit(
      input.uri,
      output.format,
      IMPORTED_IMAGE_MAX_BYTES,
      sourceSize <= IMPORTED_IMAGE_MAX_BYTES,
    );
    if (!uri) return undefined;
    return {
      mediaType: output.mediaType,
      name:
        output.mediaType === sourceMediaType
          ? (input.name ?? source.name)
          : withExtension(input.name ?? source.name, output.extension),
      uri,
    };
  } catch (error) {
    logger.warn('Failed to normalize an imported image; keeping the original', error as Error);
    return undefined;
  }
}

type ManipulatedSourceImage = Awaited<
  ReturnType<ReturnType<typeof ImageManipulator.manipulate>['renderAsync']>
>;
type CropRect = { originX: number; originY: number; width: number; height: number };

async function cropAndEncode(
  uri: string,
  crop: ImageEditInput['crop'],
): Promise<{ uri: string; release(): void }> {
  const decodeMaxDimension = Math.min(
    IMPORTED_IMAGE_MAX_DIMENSION * 2,
    Math.max(
      IMPORTED_IMAGE_MAX_DIMENSION,
      Math.ceil(IMPORTED_IMAGE_MAX_DIMENSION / Math.min(crop.width, crop.height)),
    ),
  );
  const sourceContext = ImageManipulator.manipulate(uri, {
    maxHeight: decodeMaxDimension,
    maxWidth: decodeMaxDimension,
  });
  let sourceImage: ManipulatedSourceImage | undefined;
  try {
    sourceImage = await sourceContext.renderAsync();
    const { width, height } = sourceImage;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      throw new Error('Cannot decode image for cropping.');
    }
    const originX = Math.max(0, Math.min(width - 1, Math.round(crop.x * width)));
    const originY = Math.max(0, Math.min(height - 1, Math.round(crop.y * height)));
    const right = Math.min(width, Math.max(originX + 1, Math.round((crop.x + crop.width) * width)));
    const bottom = Math.min(
      height,
      Math.max(originY + 1, Math.round((crop.y + crop.height) * height)),
    );
    const encodedUri = await encodeSourceWithinLimit(
      sourceImage,
      SaveFormat.JPEG,
      IMPORTED_IMAGE_MAX_BYTES,
      { originX, originY, width: right - originX, height: bottom - originY },
    );
    if (!encodedUri) {
      throw new Error('Cannot render cropped image.');
    }
    return {
      uri: encodedUri,
      release() {
        const file = new File(encodedUri);
        if (file.exists) file.delete();
      },
    };
  } finally {
    sourceImage?.release();
    sourceContext.release();
  }
}

async function encodeWithinLimit(
  uri: string,
  format: SaveFormat,
  maxBytes: number,
  useNativeResolution = false,
): Promise<string | undefined> {
  const sourceContext = useNativeResolution
    ? ImageManipulator.manipulate(uri)
    : ImageManipulator.manipulate(uri, {
        maxHeight: IMPORTED_IMAGE_MAX_DIMENSION,
        maxWidth: IMPORTED_IMAGE_MAX_DIMENSION,
      });
  let sourceImage: ManipulatedSourceImage | undefined;
  try {
    sourceImage = await sourceContext.renderAsync();
    return await encodeSourceWithinLimit(
      sourceImage,
      format,
      maxBytes,
      undefined,
      useNativeResolution,
    );
  } finally {
    sourceImage?.release();
    sourceContext.release();
  }
}

async function encodeSourceWithinLimit(
  sourceImage: ManipulatedSourceImage,
  format: SaveFormat,
  maxBytes: number,
  cropRect?: CropRect,
  useNativeResolution = false,
): Promise<string | undefined> {
  const { width, height } = sourceImage;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return undefined;
  }
  const targetWidth = cropRect?.width ?? width;
  const targetHeight = cropRect?.height ?? height;
  let scale = useNativeResolution
    ? 1
    : Math.min(1, IMPORTED_IMAGE_MAX_DIMENSION / Math.max(targetWidth, targetHeight));
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    // Reuse the source pixels to avoid repeated lossy encoding.
    const context = ImageManipulator.manipulate(sourceImage);
    let rendered: Awaited<ReturnType<typeof context.renderAsync>> | undefined;
    let encoded: File | undefined;
    let isAccepted = false;
    try {
      if (cropRect) {
        context.crop(cropRect);
      }
      if (scale < 1 || (!cropRect && !useNativeResolution)) {
        context.resize({
          height: Math.max(1, Math.round(targetHeight * scale)),
          width: Math.max(1, Math.round(targetWidth * scale)),
        });
      }
      rendered = await context.renderAsync();
      const saved = await rendered.saveAsync({
        compress: Math.max(0.6, 0.85 - attempt * 0.05),
        format,
      });
      encoded = new File(saved.uri);
      const size = encoded.size;
      if (!Number.isSafeInteger(size) || size <= 0) return undefined;
      if (size <= maxBytes) {
        isAccepted = true;
        return encoded.uri;
      }
      scale *= Math.min(0.8, Math.sqrt(maxBytes / size) * 0.9);
    } finally {
      rendered?.release();
      context.release();
      if (!isAccepted && encoded?.exists) encoded.delete();
    }
  }
  return undefined;
}

/** The stored name must agree with the encoded bytes, or the on-disk suffix lies about them. */
export function withExtension(name: string, extension: string): string {
  const dot = name.lastIndexOf('.');
  const maxBaseLength = 255 - extension.length - 1; // Reserve the suffix within SafeNameSchema's limit.
  // A bare name borrows its suffix from the encoded file during filename projection.
  if (dot <= 0) return name.slice(0, maxBaseLength);
  const base = isImageFileExtension(name.slice(dot + 1)) ? name.slice(0, dot) : name;
  return `${base.slice(0, maxBaseLength)}.${extension}`;
}
