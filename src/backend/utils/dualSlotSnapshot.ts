import { File } from 'expo-file-system';

import { safeParseJson } from '@/shared/utils/safeParseJson';

export const DUAL_SLOT_SNAPSHOT_SLOTS = ['a', 'b'] as const;
export type DualSlotSnapshotSlot = (typeof DUAL_SLOT_SNAPSHOT_SLOTS)[number];
export type StoredDualSlotSnapshot<TPayload extends { fetchedAt: number }> = TPayload & {
  slot: DualSlotSnapshotSlot;
};

/** Reads both slots, skips corrupt or oversized copies, and returns the newest valid snapshot. */
export async function readDualSlotSnapshot<TPayload extends { fetchedAt: number }>({
  fileForSlot,
  maxBytes,
  onSlotError,
  parse,
}: {
  fileForSlot: (slot: DualSlotSnapshotSlot) => File;
  maxBytes: number;
  onSlotError?: (slot: DualSlotSnapshotSlot, error: Error) => void;
  parse: (value: unknown) => TPayload;
}): Promise<StoredDualSlotSnapshot<TPayload> | null> {
  const snapshots: StoredDualSlotSnapshot<TPayload>[] = [];
  for (const slot of DUAL_SLOT_SNAPSHOT_SLOTS) {
    try {
      const file = fileForSlot(slot);
      if (!file.exists) continue;
      if (file.size > maxBytes) throw new Error('Saved snapshot exceeds size limit');
      const parsedJson = safeParseJson(await file.text());
      if (!parsedJson.ok) throw parsedJson.error;
      snapshots.push({ ...parse(parsedJson.value), slot });
    } catch (error) {
      onSlotError?.(slot, error as Error);
    }
  }
  return snapshots.sort((left, right) => right.fetchedAt - left.fetchedAt)[0] ?? null;
}

/** Writes the next snapshot into the inactive slot so interrupted overwrites preserve the active copy. */
export async function writeDualSlotSnapshot<TPayload extends { fetchedAt: number }>({
  buildPayload,
  fileForSlot,
  previous,
}: {
  buildPayload: (fetchedAt: number) => TPayload;
  fileForSlot: (slot: DualSlotSnapshotSlot) => File;
  previous: Pick<StoredDualSlotSnapshot<TPayload>, 'fetchedAt' | 'slot'> | null;
}): Promise<StoredDualSlotSnapshot<TPayload>> {
  const slot: DualSlotSnapshotSlot = previous?.slot === 'a' ? 'b' : 'a';
  const fetchedAt = Math.max(Date.now(), (previous?.fetchedAt ?? 0) + 1);
  const payload = buildPayload(fetchedAt);
  const destination = fileForSlot(slot);
  destination.parentDirectory.create({ intermediates: true, idempotent: true });
  const temporary = new File(destination.parentDirectory, `${destination.name}.tmp`);
  temporary.create({ overwrite: true });
  temporary.writeSync(JSON.stringify(payload));
  await temporary.move(destination, { overwrite: true });
  return { ...payload, slot };
}
