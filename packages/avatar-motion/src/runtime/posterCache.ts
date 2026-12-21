import { Directory, File, Paths } from 'expo-file-system';

import {
  AVATAR_MOTION_CACHE_DIRECTORY,
  AvatarMotionManifestSchema,
  decodeAvatarArchive,
  updateAvatarArchiveManifest,
  type AvatarMotionManifest,
} from '../schema';

export type ExtractedAvatarAssets = {
  cacheKey: string;
  manifest: AvatarMotionManifest;
  posterUri: string;
  atlasUri: string;
};

const extractInFlight = new Map<string, Promise<ExtractedAvatarAssets>>();

/**
 * Derives a stable cache key from the `.cavatar` filename rather than the full device path.
 * Managed and draft `.cavatar` archives carry unique UUID filenames, so basename keying
 * avoids orphan caches when iOS relocates the app container between launches.
 */
function cacheKeyForAvatarUri(uri: string): string {
  const segment = uri.split(/[\\/]/).pop() ?? 'avatar';
  const stem = segment.replace(/\.cavatar$/i, '');
  return stem.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 96) || 'avatar';
}

function cacheDirectoryForKey(cacheKey: string): Directory {
  return new Directory(Paths.cache, AVATAR_MOTION_CACHE_DIRECTORY, cacheKey);
}

/**
 * Extracts a `.cavatar` archive once into `Paths.cache/avatar-motion-cache/<key>/`
 * without allocating any Skia GPU resources. Safe for backend storage & list projections.
 */
export function extractAvatarAssets(cavatarUri: string): Promise<ExtractedAvatarAssets> {
  const existing = extractInFlight.get(cavatarUri);
  if (existing) return existing;

  const task = (async () => {
    const cacheKey = cacheKeyForAvatarUri(cavatarUri);
    const dir = cacheDirectoryForKey(cacheKey);
    const manifestFile = new File(dir, 'manifest.json');
    const posterFile = new File(dir, 'poster.webp');
    const atlasFile = new File(dir, 'atlas.webp');

    if (manifestFile.exists && posterFile.exists && atlasFile.exists) {
      try {
        const manifest = AvatarMotionManifestSchema.parse(JSON.parse(await manifestFile.text()));
        return {
          cacheKey,
          manifest,
          posterUri: posterFile.uri,
          atlasUri: atlasFile.uri,
        };
      } catch {
        // Corrupt cache entry; re-extract cleanly below.
      }
    }

    const archiveFile = new File(cavatarUri);
    if (!archiveFile.exists) {
      throw new Error(`Motion avatar archive not found: ${cavatarUri}`);
    }
    const bytes = await archiveFile.bytes();
    const decoded = decodeAvatarArchive(bytes);

    dir.create({ idempotent: true, intermediates: true });
    manifestFile.writeSync(`${JSON.stringify(decoded.manifest)}\n`);
    posterFile.writeSync(decoded.posterBytes);
    atlasFile.writeSync(decoded.atlasBytes);

    return {
      cacheKey,
      manifest: decoded.manifest,
      posterUri: posterFile.uri,
      atlasUri: atlasFile.uri,
    };
  })().finally(() => {
    extractInFlight.delete(cavatarUri);
  });

  extractInFlight.set(cavatarUri, task);
  return task;
}

export async function resolveCachedAvatarPoster(
  cavatarUri: string,
): Promise<{ posterUri: string; manifest: AvatarMotionManifest } | undefined> {
  try {
    const extracted = await extractAvatarAssets(cavatarUri);
    return { posterUri: extracted.posterUri, manifest: extracted.manifest };
  } catch {
    return undefined;
  }
}

export function purgeAvatarMotionCache(cavatarUri: string): void {
  const dir = cacheDirectoryForKey(cacheKeyForAvatarUri(cavatarUri));
  try {
    if (dir.exists) {
      dir.delete();
    }
  } catch {
    // Best-effort cache cleanup.
  }
}

/**
 * Persists a manifest-only repacked `.cavatar` copy in cache so user preset/frame
 * tweaks apply instantly without re-running Skia encoding.
 */
export async function repackAvatarArchiveOptions(
  cavatarUri: string,
  patch: Partial<Pick<AvatarMotionManifest, 'motionPreset' | 'frameStyle'>>,
): Promise<string> {
  const archiveFile = new File(cavatarUri);
  if (!archiveFile.exists) {
    throw new Error(`Motion avatar archive not found: ${cavatarUri}`);
  }
  const sourceBytes = await archiveFile.bytes();
  const { archiveBytes } = updateAvatarArchiveManifest(sourceBytes, patch);
  const cacheDir = new Directory(Paths.cache, AVATAR_MOTION_CACHE_DIRECTORY);
  cacheDir.create({ idempotent: true, intermediates: true });
  const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const targetFile = new File(cacheDir, `repacked-${suffix}.cavatar`);
  targetFile.writeSync(archiveBytes);
  return targetFile.uri;
}
