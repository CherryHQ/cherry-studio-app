import { Skia, type SkImage } from '@shopify/react-native-skia';

export {
  extractAvatarAssets,
  purgeAvatarMotionCache,
  resolveCachedAvatarPoster,
  type ExtractedAvatarAssets,
} from './posterCache';

const MAX_DECODED_ATLASES = 3;

type CachedSkImageEntry = {
  key: string;
  image: SkImage;
  refCount: number;
  lastUsed: number;
};

const decodedAtlasPool = new Map<string, CachedSkImageEntry>();
const decodeInFlight = new Map<string, Promise<SkImage>>();
let useClock = 0;

function evictOverflowAtlases(): void {
  if (decodedAtlasPool.size <= MAX_DECODED_ATLASES) return;
  const unreferenced = [...decodedAtlasPool.values()]
    .filter((entry) => entry.refCount <= 0)
    .sort((left, right) => left.lastUsed - right.lastUsed);

  for (const entry of unreferenced) {
    if (decodedAtlasPool.size <= MAX_DECODED_ATLASES) break;
    decodedAtlasPool.delete(entry.key);
    entry.image.dispose();
  }
}

function createRelease(atlasUri: string): () => void {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const entry = decodedAtlasPool.get(atlasUri);
    if (!entry) return;
    entry.refCount = Math.max(0, entry.refCount - 1);
    evictOverflowAtlases();
  };
}

/**
 * Acquires a reference-counted Skia `SkImage` from the bounded LRU pool (<= 3 atlases).
 * Callers must invoke `release` on unmount or URI change so evicted textures dispose cleanly.
 */
export async function acquireAvatarAtlasImage(atlasUri: string): Promise<{
  image: SkImage;
  release(): void;
}> {
  useClock += 1;
  const cached = decodedAtlasPool.get(atlasUri);
  if (cached) {
    cached.refCount += 1;
    cached.lastUsed = useClock;
    return {
      image: cached.image,
      release: createRelease(atlasUri),
    };
  }

  let pending = decodeInFlight.get(atlasUri);
  if (!pending) {
    pending = (async () => {
      const data = await Skia.Data.fromURI(atlasUri);
      try {
        const image = Skia.Image.MakeImageFromEncoded(data);
        if (!image) {
          throw new Error(`Failed to decode avatar atlas image: ${atlasUri}`);
        }
        return image;
      } finally {
        data.dispose();
      }
    })().finally(() => {
      decodeInFlight.delete(atlasUri);
    });
    decodeInFlight.set(atlasUri, pending);
  }

  const image = await pending;
  useClock += 1;
  const entry = decodedAtlasPool.get(atlasUri);
  if (entry) {
    entry.refCount += 1;
    entry.lastUsed = useClock;
  } else {
    decodedAtlasPool.set(atlasUri, {
      key: atlasUri,
      image,
      refCount: 1,
      lastUsed: useClock,
    });
    evictOverflowAtlases();
  }

  return {
    image: decodedAtlasPool.get(atlasUri)?.image ?? image,
    release: createRelease(atlasUri),
  };
}
