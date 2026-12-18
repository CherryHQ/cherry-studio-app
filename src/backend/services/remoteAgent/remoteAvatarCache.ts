import { toByteArray } from 'base64-js';
import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';

import type { DesktopResult } from '@/backend/services/desktopConnections/DesktopSession';
import { raceAbort } from '@/backend/utils/raceAbort';
import {
  REMOTE_AGENT_AVATAR_DIGEST_PATTERN,
  REMOTE_AGENT_AVATAR_MAX_BYTES,
} from '@/shared/contracts/remoteAgent';
import { sha256Hex } from '@/shared/utils/sha256';

type FetchAvatar = (digest: string) => Promise<DesktopResult<'agent.avatars.read'> | undefined>;

const extensions = { 'image/webp': 'webp', 'image/png': 'png' } as const;
const cachedUris = new Map<string, string>();
const pendingDiskReads = new Map<string, Promise<string | undefined>>();
const pendingReads = new Map<string, Promise<string | undefined>>();
const avatarListeners = new Map<string, Set<() => void>>();

function storeCachedAvatarUri(digest: string, uri: string | undefined) {
  if (!uri || cachedUris.get(digest) === uri) return uri;
  cachedUris.set(digest, uri);
  const listeners = avatarListeners.get(digest);
  if (listeners) {
    for (const listener of [...listeners]) listener();
  }
  return uri;
}

export function peekCachedRemoteAvatarUri(digest: string): string | undefined {
  return cachedUris.get(digest);
}

/** Subscribes to passive verified avatar cache updates for a specific digest. */
export function subscribeCachedRemoteAvatarUri(digest: string, listener: () => void): () => void {
  if (!REMOTE_AGENT_AVATAR_DIGEST_PATTERN.test(digest)) return () => {};
  let listeners = avatarListeners.get(digest);
  if (!listeners) {
    listeners = new Set();
    avatarListeners.set(digest, listeners);
  }
  listeners.add(listener);
  return () => {
    const current = avatarListeners.get(digest);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) avatarListeners.delete(digest);
  };
}

/** Reads a verified remote Agent avatar already cached on disk without opening a desktop channel. */
export async function readCachedRemoteAvatarUri(
  digest: string,
  signal?: AbortSignal,
): Promise<string | undefined> {
  if (signal?.aborted || !REMOTE_AGENT_AVATAR_DIGEST_PATTERN.test(digest)) return undefined;
  const cached = peekCachedRemoteAvatarUri(digest);
  if (cached) return cached;

  const pending = readVerifiedDiskAvatar(digest)
    .then((uri) => storeCachedAvatarUri(digest, uri))
    .catch(() => undefined);
  return signal ? raceAbort(pending, signal).catch(() => undefined) : pending;
}

const avatarDirectory = () => new Directory(Paths.cache, 'RemoteAgentAvatars');

function readVerifiedDiskAvatar(digest: string): Promise<string | undefined> {
  let pending = pendingDiskReads.get(digest);
  if (!pending) {
    pending = (async () => {
      const directory = avatarDirectory();
      for (const ext of Object.values(extensions)) {
        const file = new File(directory, `${digest}.${ext}`);
        if (!file.exists) continue;
        if (file.size > 0 && file.size <= REMOTE_AGENT_AVATAR_MAX_BYTES) {
          const bytes = await file.bytes();
          if (sha256Hex(bytes) === digest) return file.uri;
        }
        if (file.exists) {
          try {
            file.delete();
          } catch {
            // Concurrent eviction already removed the invalid file.
          }
        }
      }
      return undefined;
    })().finally(() => pendingDiskReads.delete(digest));
    pendingDiskReads.set(digest, pending);
  }
  return pending;
}

async function readOrFetchAvatar(digest: string, fetchAvatar: FetchAvatar) {
  const diskUri = await readVerifiedDiskAvatar(digest);
  if (diskUri) return diskUri;

  const result = await fetchAvatar(digest);
  if (!result) return undefined;
  const bytes = toByteArray(result.dataBase64);
  if (
    result.digest !== digest ||
    bytes.byteLength === 0 ||
    bytes.byteLength > REMOTE_AGENT_AVATAR_MAX_BYTES ||
    bytes.byteLength !== result.byteLength ||
    sha256Hex(bytes) !== digest
  )
    return undefined;

  const directory = avatarDirectory();
  directory.create({ intermediates: true, idempotent: true });
  const file = new File(directory, `${digest}.${extensions[result.mediaType]}`);
  const temporary = new File(directory, `${randomUUID()}.part`);
  try {
    temporary.create({ overwrite: true });
    await temporary.write(bytes);
    await temporary.move(file, { overwrite: true });
  } catch (error) {
    if (temporary.exists) temporary.delete();
    throw error;
  }
  return file.uri;
}

export async function resolveRemoteAvatarUri(
  digest: string,
  fetchAvatar: FetchAvatar,
  signal?: AbortSignal,
  options?: { dedupe?: boolean },
): Promise<string | undefined> {
  if (signal?.aborted || !REMOTE_AGENT_AVATAR_DIGEST_PATTERN.test(digest)) return undefined;
  const cached = peekCachedRemoteAvatarUri(digest);
  if (cached) return cached;

  const run = () =>
    readOrFetchAvatar(digest, fetchAvatar)
      .then((uri) => storeCachedAvatarUri(digest, uri))
      .catch(() => undefined);

  let pending: Promise<string | undefined>;
  if (options?.dedupe === false) {
    pending = run();
  } else {
    const existing = pendingReads.get(digest);
    if (existing) {
      pending = existing;
    } else {
      pending = run().finally(() => pendingReads.delete(digest));
      pendingReads.set(digest, pending);
    }
  }
  // A disappearing avatar detaches its caller while other surfaces can finish the same read.
  return signal ? raceAbort(pending, signal).catch(() => undefined) : pending;
}
