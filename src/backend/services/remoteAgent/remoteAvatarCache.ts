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
const defaultPendingReads = new Map<string, Promise<string | undefined>>();
const scopedPendingReads = new WeakMap<object, Map<string, Promise<string | undefined>>>();

export function peekCachedRemoteAvatarUri(digest: string): string | undefined {
  return cachedUris.get(digest);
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
  scope?: object,
): Promise<string | undefined> {
  if (signal?.aborted || !REMOTE_AGENT_AVATAR_DIGEST_PATTERN.test(digest)) return undefined;
  const cached = peekCachedRemoteAvatarUri(digest);
  if (cached) return cached;

  let pendingReads = defaultPendingReads;
  if (scope) {
    let scoped = scopedPendingReads.get(scope);
    if (!scoped) {
      scoped = new Map();
      scopedPendingReads.set(scope, scoped);
    }
    pendingReads = scoped;
  }

  let pending = pendingReads.get(digest);
  if (!pending) {
    pending = readOrFetchAvatar(digest, fetchAvatar)
      .then((uri) => {
        if (uri) cachedUris.set(digest, uri);
        return uri;
      })
      .catch(() => undefined)
      .finally(() => pendingReads.delete(digest));
    pendingReads.set(digest, pending);
  }
  // A disappearing avatar detaches its caller while other surfaces can finish the same read.
  return signal ? raceAbort(pending, signal).catch(() => undefined) : pending;
}
