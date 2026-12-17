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

type FetchAvatar = (digest: string) => Promise<DesktopResult<'agent.avatars.read'>>;

const extensions = { 'image/webp': 'webp', 'image/png': 'png' } as const;
const cachedUris = new Map<string, string>();
const pendingReads = new Map<string, Promise<string | undefined>>();
const pendingDiskReads = new Map<string, Promise<string | undefined>>();
const avatarListeners = new Map<string, Set<() => void>>();

function storeCachedAvatarUri(digest: string, uri: string) {
  const previous = cachedUris.get(digest);
  cachedUris.set(digest, uri);
  if (previous === uri) return;
  const listeners = avatarListeners.get(digest);
  if (!listeners) return;
  for (const listener of [...listeners]) listener();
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

async function readVerifiedAvatarFromDisk(digest: string): Promise<string | undefined> {
  const directory = new Directory(Paths.cache, 'RemoteAgentAvatars');
  for (const ext of Object.values(extensions)) {
    const file = new File(directory, `${digest}.${ext}`);
    if (!file.exists) continue;
    if (file.size > 0 && file.size <= REMOTE_AGENT_AVATAR_MAX_BYTES) {
      const bytes = await file.bytes();
      if (sha256Hex(bytes) === digest) return file.uri;
    }
    file.delete();
  }
  return undefined;
}

/** Reads a verified remote Agent avatar already cached on disk without opening a desktop channel. */
export async function readCachedRemoteAvatarUri(
  digest: string,
  signal?: AbortSignal,
): Promise<string | undefined> {
  if (signal?.aborted || !REMOTE_AGENT_AVATAR_DIGEST_PATTERN.test(digest)) return undefined;
  const cached = peekCachedRemoteAvatarUri(digest);
  if (cached) return cached;

  let pending = pendingDiskReads.get(digest);
  if (!pending) {
    pending = readVerifiedAvatarFromDisk(digest)
      .then((uri) => {
        if (uri) storeCachedAvatarUri(digest, uri);
        return uri;
      })
      .catch(() => undefined)
      .finally(() => pendingDiskReads.delete(digest));
    pendingDiskReads.set(digest, pending);
  }
  return signal ? raceAbort(pending, signal).catch(() => undefined) : pending;
}

async function readOrFetchAvatar(digest: string, fetchAvatar: FetchAvatar) {
  const diskUri = await readVerifiedAvatarFromDisk(digest);
  if (diskUri) return diskUri;

  const result = await fetchAvatar(digest);
  const bytes = toByteArray(result.dataBase64);
  if (
    result.digest !== digest ||
    bytes.byteLength === 0 ||
    bytes.byteLength > REMOTE_AGENT_AVATAR_MAX_BYTES ||
    bytes.byteLength !== result.byteLength ||
    sha256Hex(bytes) !== digest
  )
    return undefined;

  const directory = new Directory(Paths.cache, 'RemoteAgentAvatars');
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
): Promise<string | undefined> {
  if (signal?.aborted || !REMOTE_AGENT_AVATAR_DIGEST_PATTERN.test(digest)) return undefined;
  const cached = peekCachedRemoteAvatarUri(digest);
  if (cached) return cached;

  let pending = pendingReads.get(digest);
  if (!pending) {
    pending = readOrFetchAvatar(digest, fetchAvatar)
      .then((uri) => {
        if (uri) storeCachedAvatarUri(digest, uri);
        return uri;
      })
      .catch(() => undefined)
      .finally(() => pendingReads.delete(digest));
    pendingReads.set(digest, pending);
  }
  // A disappearing avatar detaches its caller while other surfaces can finish the same read.
  return signal ? raceAbort(pending, signal).catch(() => undefined) : pending;
}
