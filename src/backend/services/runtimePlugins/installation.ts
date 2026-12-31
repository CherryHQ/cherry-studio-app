import * as FileSystem from 'expo-file-system/legacy';
import { z } from 'zod';

import { hashLocalFile } from '@/backend/services/file/hash';
import { safeParseJson } from '@/shared/utils/safeParseJson';
import { sha256HexOfText } from '@/shared/utils/sha256';

const Receipt = z.strictObject({
  format: z.literal(1),
  key: z.string().regex(/^[0-9a-f]{64}$/),
  bytes: z.int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

export async function readInstallation(
  directory: string,
  key: string,
  signal: AbortSignal,
  verifier: 'local' | 'native' = 'local',
) {
  const receipt = `${directory}/receipt.json`;
  const path = `${directory}/system.img`;
  const info = await FileSystem.getInfoAsync(receipt);
  signal.throwIfAborted();
  if (!info.exists) return { status: 'absent' } as const;
  // A v1 receipt contains only two digests, a positive integer and a format number.
  if (info.isDirectory || info.size > 256) return { status: 'repair' } as const;
  const json = safeParseJson(await FileSystem.readAsStringAsync(receipt));
  const parsed = json.ok && Receipt.safeParse(json.value);
  if (!parsed || !parsed.success || parsed.data.key !== key) return { status: 'repair' } as const;

  const image = await FileSystem.getInfoAsync(path);
  if (
    !image.exists ||
    image.isDirectory ||
    image.size !== parsed.data.bytes ||
    (verifier === 'local' && (await hashLocalFile(path, signal)) !== parsed.data.sha256)
  )
    return { status: 'repair' } as const;
  return { status: 'ready', path, bytes: image.size, sha256: parsed.data.sha256 } as const;
}

function proof(fingerprint: string, digest: string) {
  return sha256HexOfText(JSON.stringify([fingerprint, digest]));
}

// This is a replaceable probe result. An interrupted replacement can only force another test.
// A system upgrade must never re-create an ext4 base under a project's changed blocks.
export async function ensureProbed(
  directory: string,
  digest: string,
  fingerprint: string,
  check: () => Promise<void>,
  signal: AbortSignal,
) {
  const path = directory + '/probe.sha256';
  const expected = proof(fingerprint, digest);
  const info = await FileSystem.getInfoAsync(path);
  signal.throwIfAborted();
  if (
    info.exists &&
    !info.isDirectory &&
    info.size === expected.length &&
    (await FileSystem.readAsStringAsync(path)) === expected
  )
    return;
  signal.throwIfAborted();
  await check();
  signal.throwIfAborted();
  await FileSystem.writeAsStringAsync(path, expected);
}

/** A single writer publishes an immutable directory only after a fresh offline boot. */
export async function publishInstallation(
  directory: string,
  key: string,
  fingerprint: string,
  prepare: (path: string) => Promise<void>,
  signal: AbortSignal,
) {
  const candidate = directory + '.part';
  const path = `${candidate}/system.img`;
  await FileSystem.deleteAsync(candidate, { idempotent: true });
  await FileSystem.makeDirectoryAsync(candidate, { intermediates: true });
  try {
    signal.throwIfAborted();
    await prepare(path);
    signal.throwIfAborted();
    const image = await FileSystem.getInfoAsync(path);
    if (!image.exists || image.isDirectory || !image.size) throw new Error('Missing runtime image');
    const sha256 = await hashLocalFile(path, signal);
    const receipt = Receipt.parse({ format: 1, key, bytes: image.size, sha256 });
    await FileSystem.writeAsStringAsync(candidate + '/probe.sha256', proof(fingerprint, sha256));
    await FileSystem.writeAsStringAsync(`${candidate}/receipt.json`, JSON.stringify(receipt));
    signal.throwIfAborted();
    // The caller already excluded a healthy installation. Never replace a different build.
    await FileSystem.deleteAsync(directory, { idempotent: true });
    signal.throwIfAborted();
    await FileSystem.moveAsync({ from: candidate, to: directory });
  } catch (error) {
    // A leftover candidate is ignored and cleared before the next attempt.
    await FileSystem.deleteAsync(candidate, { idempotent: true }).catch(() => {});
    throw error;
  }
}
