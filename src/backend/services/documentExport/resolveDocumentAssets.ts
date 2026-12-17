import { fetch } from 'expo/fetch';

import type { DocumentExportIssue, ExportDocument } from '@/shared/contracts/documentExport';
import { sha256HexOfText } from '@/shared/utils/sha256';

import { safeExportUrl } from './normalizeDocument';

export const MAX_EXPORT_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_EMBEDDED_IMAGE_BYTES = 16 * 1024 * 1024;
const MAX_IMAGE_EDGE = 8192;
const MAX_IMAGE_PIXELS = 16_000_000;
const CONCURRENT_READS = 2;

type AssetSource = NonNullable<ExportDocument['assets']>[string];
export type PreparedAsset = { dataUrl: string };
export type ReadManagedImage = (id: string, signal: AbortSignal) => Promise<Uint8Array>;

export async function resolveDocumentAssets(
  sources: ReadonlyMap<string, AssetSource>,
  cache: Map<string, PreparedAsset>,
  readManagedImage: ReadManagedImage,
  signal: AbortSignal,
): Promise<{ images: Map<string, string>; issues: DocumentExportIssue[] }> {
  const images = new Map<string, string>();
  const issues: DocumentExportIssue[] = [];
  const entries = [...sources];
  let remaining = MAX_EMBEDDED_IMAGE_BYTES;
  let cacheBytes = 0;
  for (const { dataUrl } of cache.values()) cacheBytes += dataUrl.length;

  // A bounded batch keeps source-order admission without accumulating unbudgeted data URLs.
  for (let offset = 0; offset < entries.length; offset += CONCURRENT_READS) {
    signal.throwIfAborted();
    const batch = entries.slice(offset, offset + CONCURRENT_READS);
    const pending = new Map<string, Promise<PreparedAsset>>();
    const resolved = await Promise.allSettled(
      batch.map(async ([, source]) => {
        const key = imageSourceKey(source);
        const cached = cache.get(key);
        if (cached) return { key, asset: cached };
        let operation = pending.get(key);
        if (!operation) {
          operation = prepareImage(source, readManagedImage, signal);
          pending.set(key, operation);
        }
        return { key, asset: await operation };
      }),
    );
    signal.throwIfAborted();

    for (const [index, result] of resolved.entries()) {
      if (result.status === 'rejected' || result.value.asset.dataUrl.length > remaining) {
        issues.push(unavailableImage());
        continue;
      }
      const { key, asset } = result.value;
      const size = asset.dataUrl.length;
      images.set(batch[index][0], asset.dataUrl);
      remaining -= size;
      if (!cache.has(key) && cacheBytes + size <= MAX_EMBEDDED_IMAGE_BYTES) {
        cache.set(key, asset);
        cacheBytes += size;
      }
    }
  }
  signal.throwIfAborted();
  return { images, issues };
}

/** Each rendered occurrence adds its own data URL to the document. */
export function createEmbeddedImageLookup(
  images: ReadonlyMap<string, string>,
  issues: DocumentExportIssue[],
): (key: string) => string | undefined {
  let remaining = MAX_EMBEDDED_IMAGE_BYTES;
  return (key) => {
    const dataUrl = images.get(key);
    if (!dataUrl) return undefined;
    if (dataUrl.length > remaining) {
      issues.push(unavailableImage());
      return undefined;
    }
    remaining -= dataUrl.length;
    return dataUrl;
  };
}

function unavailableImage(): DocumentExportIssue {
  return { code: 'image-unavailable', label: 'Image' };
}

function imageSourceKey(source: AssetSource): string {
  switch (source.kind) {
    case 'managed-file':
      return `managed:${source.fileEntryId}`;
    case 'remote-image':
      return `remote:${source.url}`;
    case 'prepared-image': {
      const { base64 } = source;
      const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
      if (Math.floor((base64.length * 3) / 4) - padding > MAX_EXPORT_IMAGE_BYTES)
        throw new Error('Image exceeds the export byte limit');
      return `prepared:${sha256HexOfText(base64)}`;
    }
  }
}

async function prepareImage(
  source: AssetSource,
  readManagedImage: ReadManagedImage,
  signal: AbortSignal,
): Promise<PreparedAsset> {
  const bytes =
    source.kind === 'managed-file'
      ? await readManagedImage(source.fileEntryId, signal)
      : source.kind === 'prepared-image'
        ? Uint8Array.from(atob(source.base64), (character) => character.charCodeAt(0))
        : await fetchImage(source.url, signal);
  signal.throwIfAborted();
  if (bytes.byteLength > MAX_EXPORT_IMAGE_BYTES)
    throw new Error('Image exceeds the export byte limit');
  const { width, height, mediaType } = inspectImage(bytes);
  if (
    width < 1 ||
    height < 1 ||
    width > MAX_IMAGE_EDGE ||
    height > MAX_IMAGE_EDGE ||
    width * height > MAX_IMAGE_PIXELS
  )
    throw new Error('Invalid or oversized image dimensions');
  const base64 = source.kind === 'prepared-image' ? source.base64 : encodeBase64(bytes);
  return { dataUrl: `data:${mediaType};base64,${base64}` };
}

async function fetchImage(value: string, signal: AbortSignal): Promise<Uint8Array> {
  const url = safeExportUrl(value);
  if (!url?.startsWith('https://') && !url?.startsWith('http://'))
    throw new Error('Invalid image URL');
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 15_000);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    signal.throwIfAborted();
    const response = await fetch(url, {
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });
    if (!response.ok) throw new Error('Image unavailable');
    if (Number(response.headers?.get('content-length')) > MAX_EXPORT_IMAGE_BYTES)
      throw new Error('Image exceeds the export byte limit');
    reader = response.body?.getReader();
    if (!reader) throw new Error('Image stream unavailable');
    const chunks: Uint8Array[] = [];
    let length = 0;
    while (true) {
      controller.signal.throwIfAborted();
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > MAX_EXPORT_IMAGE_BYTES) throw new Error('Image exceeds the export byte limit');
      chunks.push(chunk.value);
    }
    controller.signal.throwIfAborted();
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  } finally {
    if (reader) await reader.cancel().catch(() => {});
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    controller.abort();
  }
}

/** Inspect headers before any native decoder sees the source; only still PNG/JPEG/WebP are admitted. */
export function inspectImage(bytes: Uint8Array): {
  width: number;
  height: number;
  mediaType: string;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    bytes.length >= 33 &&
    view.getUint32(0) === 0x89504e47 &&
    view.getUint32(4) === 0x0d0a1a0a &&
    view.getUint32(8) === 13 &&
    view.getUint32(12) === 0x49484452
  ) {
    let position = 8;
    let hasEnd = false;
    while (position + 12 <= bytes.length) {
      const size = view.getUint32(position);
      const kind = view.getUint32(position + 4);
      if (
        position + size + 12 > bytes.length ||
        kind === 0x6163544c ||
        (position !== 8 && kind === 0x49484452)
      )
        throw new Error('Invalid or animated PNG');
      if (kind === 0x49454e44) {
        hasEnd = true;
        break;
      }
      position += size + 12;
    }
    if (!hasEnd) throw new Error('Incomplete PNG');
    return { width: view.getUint32(16), height: view.getUint32(20), mediaType: 'image/png' };
  }
  if (bytes.length >= 4 && view.getUint16(0) === 0xffd8) {
    let position = 2;
    while (position + 4 <= bytes.length) {
      if (bytes[position++] !== 0xff) break;
      while (bytes[position] === 0xff) position++;
      const marker = bytes[position++];
      if (marker === 0xd9 || marker === 0xda) break;
      const size = view.getUint16(position);
      if (size < 2 || position + size > bytes.length) break;
      if ([0xc0, 0xc1, 0xc2].includes(marker) && size >= 8) {
        return {
          height: view.getUint16(position + 3),
          width: view.getUint16(position + 5),
          mediaType: 'image/jpeg',
        };
      }
      position += size;
    }
  }
  if (bytes.length >= 20 && view.getUint32(0) === 0x52494646 && view.getUint32(8) === 0x57454250) {
    return inspectWebp(bytes, view);
  }
  throw new Error('Unsupported image');
}

function inspectWebp(bytes: Uint8Array, view: DataView) {
  const riffSize = view.getUint32(4, true);
  const riffEnd = 8 + riffSize;
  if (riffSize < 12 || riffEnd > bytes.length) throw new Error('Incomplete WebP');
  const chunkId = view.getUint32(12);
  const chunkSize = view.getUint32(16, true);
  if (20 + chunkSize > riffEnd) throw new Error('Incomplete WebP');
  if (chunkId === 0x56503820) {
    if (
      chunkSize < 10 ||
      (bytes[20] & 0x01) !== 0 ||
      bytes[23] !== 0x9d ||
      bytes[24] !== 0x01 ||
      bytes[25] !== 0x2a
    )
      throw new Error('Invalid WebP');
    return {
      width: view.getUint16(26, true) & 0x3fff,
      height: view.getUint16(28, true) & 0x3fff,
      mediaType: 'image/webp',
    };
  }
  if (chunkId === 0x5650384c) {
    if (chunkSize < 5 || bytes[20] !== 0x2f) throw new Error('Invalid WebP');
    const bits = view.getUint32(21, true);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >>> 14) & 0x3fff) + 1,
      mediaType: 'image/webp',
    };
  }
  if (chunkId === 0x56503858) {
    if (chunkSize !== 10 || (bytes[20] & 0x02) !== 0) throw new Error('Invalid or animated WebP');
    const width = (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)) + 1;
    const height = (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)) + 1;
    let position = 30;
    let hasImage = false;
    while (position + 8 <= riffEnd) {
      const subId = view.getUint32(position);
      const subSize = view.getUint32(position + 4, true);
      if (position + 8 + subSize > riffEnd) throw new Error('Incomplete WebP');
      if (subId === 0x414e494d || subId === 0x414e4d46) throw new Error('Animated WebP');
      if (subId === 0x56503820 || subId === 0x5650384c) hasImage = true;
      position += 8 + subSize + (subSize & 1);
    }
    if (!hasImage) throw new Error('Incomplete WebP');
    return { width, height, mediaType: 'image/webp' };
  }
  throw new Error('Unsupported WebP');
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}
