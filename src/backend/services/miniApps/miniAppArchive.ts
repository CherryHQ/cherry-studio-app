import { File, FileMode } from 'expo-file-system';

import { isStaticDownloadedSvg } from '@/backend/services/file/formats/svg';
import { extractZipEntries, readZipDirectory, type ZipSource } from '@/backend/utils/zipReader';
import { writeZipFile, type ZipWriteEntry } from '@/backend/utils/zipWriter';
import {
  encodeBytesToBase64,
  mediaTypeForMiniAppAsset,
  MINI_APP_LIMITS,
  MiniAppError,
  normalizePackagePath,
  parseMiniAppManifest,
  type MiniAppManifest,
  type MiniAppPermissionLeaf,
} from '@/shared/miniApp';
import { imageMediaTypeFromHeader } from '@/shared/utils/imageFileTypes';
import { safeParseJson } from '@/shared/utils/safeParseJson';
import { sha256Hex, sha256HexChunks } from '@/shared/utils/sha256';

const SUPPORTED_RASTER_ICON_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

export type InspectedMiniAppArchive = {
  manifest: MiniAppManifest;
  requiredPermissions: MiniAppPermissionLeaf[];
  optionalPermissions: MiniAppPermissionLeaf[];
  networkHosts: string[];
  files: Map<string, Uint8Array>;
  packageSizeBytes: number;
  iconDataUrl: string | null;
};

const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

function decodeEntryName(bytes: Uint8Array): string | null {
  try {
    return utf8Decoder.decode(bytes);
  } catch {
    return null;
  }
}

export function createMemoryZipSource(bytes: Uint8Array): ZipSource {
  return {
    size: bytes.byteLength,
    read(offset, length) {
      if (offset < 0 || length < 0 || offset >= bytes.byteLength) return new Uint8Array(0);
      return bytes.subarray(offset, Math.min(bytes.byteLength, offset + length));
    },
  };
}

export function createFileZipSource(file: File): { source: ZipSource; close(): void } {
  const handle = file.open(FileMode.ReadOnly);
  const size = file.size;
  return {
    source: {
      size,
      read(offset, length) {
        if (offset < 0 || length < 0 || offset >= size) return new Uint8Array(0);
        handle.offset = offset;
        return handle.readBytesSync(Math.min(length, size - offset));
      },
    },
    close() {
      handle.close();
    },
  };
}

/**
 * Strips one shared top-level wrapper folder when an archive was zipped as `my-app/manifest.json`
 * rather than `manifest.json` at the archive root, matching Cherry Studio Desktop's packaging rules.
 */
function normalizeExtractedFileMap(rawFiles: Map<string, Uint8Array>): Map<string, Uint8Array> {
  const keys = [...rawFiles.keys()].filter((name) => !isIgnoredArchiveNoise(name));
  if (keys.length === 0) {
    throw new MiniAppError('InvalidArgument', 'The .miniapp archive is empty.');
  }

  let stripPrefix = '';
  const hasRootManifest = keys.some((key) => key === 'manifest.json');
  if (!hasRootManifest) {
    const topSegments = new Set(keys.map((key) => key.split('/')[0] ?? ''));
    if (topSegments.size === 1) {
      const candidate = [...topSegments][0]!;
      if (keys.some((key) => key === `${candidate}/manifest.json`)) {
        stripPrefix = `${candidate}/`;
      }
    }
  }

  const normalized = new Map<string, Uint8Array>();
  for (const rawKey of keys) {
    const relative =
      stripPrefix && rawKey.startsWith(stripPrefix) ? rawKey.slice(stripPrefix.length) : rawKey;
    if (isIgnoredArchiveNoise(relative)) continue;
    const safePath = normalizePackagePath(relative);
    if (!safePath) {
      throw new MiniAppError('InvalidArgument', `Unsafe or reserved package path: ${rawKey}`);
    }
    if (normalized.has(safePath)) {
      throw new MiniAppError('InvalidArgument', `Duplicate package entry: ${safePath}`);
    }
    normalized.set(safePath, rawFiles.get(rawKey)!);
  }
  return normalized;
}

function isIgnoredArchiveNoise(path: string): boolean {
  const segments = path.split('/');
  return segments[0] === '__MACOSX' || segments.some((segment) => segment === '.DS_Store');
}

/**
 * Validates and extracts a `.miniapp` ZIP archive in memory (enforcing Desktop size, entry,
 * symlink/traversal, manifest, entry file, and icon SHA-256 rules).
 */
export async function inspectMiniAppZipSource(
  source: ZipSource,
  signal?: AbortSignal,
): Promise<InspectedMiniAppArchive> {
  signal?.throwIfAborted();
  if (source.size <= 0 || source.size > MINI_APP_LIMITS.maxArchiveBytes) {
    throw new MiniAppError(
      'QuotaExceeded',
      `MiniApp archive size must be between 1 byte and ${MINI_APP_LIMITS.maxArchiveBytes} bytes.`,
    );
  }

  const directory = readZipDirectory(source, {
    allowDirectories: true,
    checkLocalRanges: true,
    maxRecords: MINI_APP_LIMITS.maxArchiveEntries,
    maxExpandedBytes: MINI_APP_LIMITS.maxExtractedBytes,
    decodeName: decodeEntryName,
    invalid: (reason) =>
      new MiniAppError(
        'InvalidArgument',
        reason === 'missing-directory'
          ? 'The file is not a valid .miniapp ZIP archive.'
          : 'The .miniapp archive is malformed or contains unsupported entries.',
      ),
    tooLarge: () =>
      new MiniAppError(
        'QuotaExceeded',
        `Extracted MiniApp exceeds ${MINI_APP_LIMITS.maxExtractedBytes} bytes.`,
      ),
    checkRecord(record) {
      if (isIgnoredArchiveNoise(record.path)) return;
      if (
        record.path.includes('\\') ||
        record.path.startsWith('/') ||
        record.path.split('/').some((segment) => !segment || segment === '.' || segment === '..')
      ) {
        throw new MiniAppError('InvalidArgument', `Unsafe archive entry path: ${record.name}`);
      }
    },
  });

  const rawFiles = new Map<string, Uint8Array>();
  await extractZipEntries(source, directory, {
    verifyCrc: true,
    signal,
    decodeName: decodeEntryName,
    invalid: () =>
      new MiniAppError('InvalidArgument', 'The .miniapp archive failed integrity checks.'),
    open(entry) {
      const chunks: Uint8Array[] = [];
      let total = 0;
      return {
        write(chunk) {
          chunks.push(chunk.slice());
          total += chunk.byteLength;
        },
        close() {
          if (isIgnoredArchiveNoise(entry.name)) return;
          const merged = new Uint8Array(total);
          let offset = 0;
          for (const chunk of chunks) {
            merged.set(chunk, offset);
            offset += chunk.byteLength;
          }
          rawFiles.set(entry.name, merged);
        },
      };
    },
  });

  const files = normalizeExtractedFileMap(rawFiles);
  return validateMiniAppFiles(files, source.size);
}

export function verifyMiniAppIconBytes(iconBytes: Uint8Array, iconPath?: string): string {
  if (iconBytes.byteLength === 0 || iconBytes.byteLength > MINI_APP_LIMITS.maxIconBytes) {
    throw new MiniAppError('QuotaExceeded', 'MiniApp icon exceeds the 5 MiB limit.');
  }
  const declaredMediaType = iconPath ? mediaTypeForMiniAppAsset(iconPath) : undefined;
  if (declaredMediaType === 'image/svg+xml') {
    if (!isStaticDownloadedSvg(iconBytes)) {
      throw new MiniAppError(
        'InvalidArgument',
        'MiniApp SVG icon must be a valid static SVG (xmlns="http://www.w3.org/2000/svg", without scripts or external references).',
      );
    }
    return 'image/svg+xml';
  }
  const detectedRaster = imageMediaTypeFromHeader(iconBytes);
  if (detectedRaster && SUPPORTED_RASTER_ICON_MEDIA_TYPES.has(detectedRaster)) {
    return detectedRaster;
  }
  if (!iconPath && isStaticDownloadedSvg(iconBytes)) {
    return 'image/svg+xml';
  }
  throw new MiniAppError(
    'InvalidArgument',
    'MiniApp icon must be a PNG, JPEG, WebP, or static SVG image.',
  );
}

export function inlineMiniAppIconDataUrl(iconBytes: Uint8Array, mediaType: string): string | null {
  if (iconBytes.byteLength > MINI_APP_LIMITS.maxInlineImageBytes) return null;
  return `data:${mediaType};base64,${encodeBytesToBase64(iconBytes)}`;
}

/** Validates an already-materialized MiniApp file map (from ZIP, HTML wrap, or Agent tool). */
export function validateMiniAppFiles(
  files: ReadonlyMap<string, Uint8Array>,
  packageSizeBytes?: number,
): InspectedMiniAppArchive {
  let extractedBytes = 0;
  const normalized = new Map<string, Uint8Array>();
  for (const [rawPath, bytes] of files) {
    const safePath = normalizePackagePath(rawPath);
    if (!safePath) {
      throw new MiniAppError('InvalidArgument', `Unsafe package file path: ${rawPath}`);
    }
    extractedBytes += bytes.byteLength;
    if (extractedBytes > MINI_APP_LIMITS.maxExtractedBytes) {
      throw new MiniAppError('QuotaExceeded', 'MiniApp package exceeds maximum extracted size.');
    }
    normalized.set(safePath, bytes);
  }

  if (normalized.size > MINI_APP_LIMITS.maxArchiveEntries) {
    throw new MiniAppError('QuotaExceeded', 'MiniApp package has too many files.');
  }

  const manifestBytes = normalized.get('manifest.json');
  if (!manifestBytes) {
    throw new MiniAppError('InvalidArgument', 'MiniApp package is missing manifest.json.');
  }
  if (manifestBytes.byteLength > MINI_APP_LIMITS.maxManifestBytes) {
    throw new MiniAppError('QuotaExceeded', 'manifest.json exceeds the 256 KiB limit.');
  }

  let manifestText: string;
  try {
    manifestText = utf8Decoder.decode(manifestBytes);
  } catch {
    throw new MiniAppError('InvalidArgument', 'manifest.json must be valid UTF-8.');
  }
  const parsedJson = safeParseJson(manifestText);
  if (!parsedJson.ok) {
    throw new MiniAppError('InvalidArgument', 'manifest.json is not valid JSON.');
  }

  const parsed = parseMiniAppManifest(parsedJson.value);
  if (!normalized.has(parsed.manifest.entry)) {
    throw new MiniAppError(
      'InvalidArgument',
      `MiniApp entry file "${parsed.manifest.entry}" is missing from the package.`,
    );
  }

  let iconDataUrl: string | null = null;
  if (parsed.manifest.icon) {
    const iconBytes = normalized.get(parsed.manifest.icon.path);
    if (!iconBytes) {
      throw new MiniAppError(
        'InvalidArgument',
        `Manifest icon "${parsed.manifest.icon.path}" is missing from the package.`,
      );
    }
    if (iconBytes.byteLength > MINI_APP_LIMITS.maxIconBytes) {
      throw new MiniAppError('QuotaExceeded', 'MiniApp icon exceeds the 5 MiB limit.');
    }
    const actualHash = sha256Hex(iconBytes);
    if (actualHash !== parsed.manifest.icon.sha256) {
      throw new MiniAppError(
        'InvalidArgument',
        'MiniApp icon SHA-256 digest does not match manifest.',
      );
    }
    const iconMediaType = verifyMiniAppIconBytes(iconBytes, parsed.manifest.icon.path);
    iconDataUrl = inlineMiniAppIconDataUrl(iconBytes, iconMediaType);
  }

  return {
    ...parsed,
    files: normalized,
    packageSizeBytes: packageSizeBytes ?? extractedBytes,
    iconDataUrl,
  };
}

export async function inspectMiniAppFileUri(
  uri: string,
  signal?: AbortSignal,
): Promise<InspectedMiniAppArchive> {
  const file = new File(uri);
  if (!file.exists) {
    throw new MiniAppError('Unavailable', 'The selected .miniapp file does not exist.');
  }
  const handle = createFileZipSource(file);
  try {
    return await inspectMiniAppZipSource(handle.source, signal);
  } finally {
    handle.close();
  }
}

export async function inspectMiniAppBytes(
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<InspectedMiniAppArchive> {
  return inspectMiniAppZipSource(createMemoryZipSource(bytes), signal);
}

/** Packs validated MiniApp files deterministically into a `.miniapp` ZIP file via shared `writeZipFile`. */
export async function writeMiniAppZipFile(
  destination: File,
  files: ReadonlyMap<string, Uint8Array>,
  signal?: AbortSignal,
): Promise<void> {
  const sortedNames = [...files.keys()].sort();
  const entries: ZipWriteEntry[] = sortedNames.map((name) => ({
    name,
    bytes: files.get(name)!,
    compression: 6,
  }));
  await writeZipFile(destination, entries, {
    signal,
    limit: {
      bytes: MINI_APP_LIMITS.maxArchiveBytes,
      error: () => new MiniAppError('QuotaExceeded', 'Packed .miniapp archive exceeds 50 MiB.'),
    },
  });
}

// Same sorted depth-first directory and file framing as Desktop's hashTree.
// The archive's compression, timestamps and entry order are immaterial.
export async function miniAppContentHash(files: ReadonlyMap<string, Uint8Array>) {
  const encoder = new TextEncoder();
  function* chunks() {
    const dirs = new Set<string>();
    for (const key of [...files.keys()].map((path) => path.replaceAll('/', '\0')).sort()) {
      const parts = key.split('\0');
      const path = parts.join('/');
      let parent = '';
      for (const name of parts.slice(0, -1)) {
        parent = parent ? parent + '/' + name : name;
        if (!dirs.has(parent)) {
          dirs.add(parent);
          yield encoder.encode('d:' + parent + '\n');
        }
      }
      const bytes = files.get(path)!;
      yield encoder.encode('f:' + path + ':' + bytes.length + '\n');
      yield bytes;
    }
  }
  return 'sha256:' + (await sha256HexChunks(chunks()));
}
