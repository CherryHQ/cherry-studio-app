import { loggerService } from '@logger';
import { File, Paths } from 'expo-file-system';
import * as z from 'zod';

import { CACHE_STORAGE_RESOURCES } from '@/backend/data/storage/manifest';
import {
  type DualSlotSnapshotSlot,
  readDualSlotSnapshot,
  type StoredDualSlotSnapshot,
  writeDualSlotSnapshot,
} from '@/backend/utils/dualSlotSnapshot';
import type {
  CherryinSkill,
  SkillMarketplaceCatalogSnapshot,
} from '@/shared/contracts/skillMarketplace';
import type { SkillListing } from '@/shared/contracts/skills';

import { cherryinSkillSchema } from './cherryinSkillClient';

const logger = loggerService.withContext('SkillMarketplaceSnapshot');
type SnapshotKind = 'cherryin' | 'skills-sh';

const MAX_SNAPSHOT_BYTES: Record<SnapshotKind, number> = {
  cherryin: 10 * 1024 * 1024,
  'skills-sh': 1024 * 1024,
};

const skillListingSchema = z.object({
  name: z.string(),
  source: z.string(),
  url: z.string(),
  installs: z.number().optional(),
});

const cherryinSnapshotSchema = z.strictObject({
  schemaVersion: z.literal(1),
  fetchedAt: z.number().int().positive(),
  items: z.array(cherryinSkillSchema),
});

const popularSnapshotSchema = z.strictObject({
  schemaVersion: z.literal(1),
  fetchedAt: z.number().int().positive(),
  items: z.array(skillListingSchema),
});

export type StoredSkillMarketplaceSnapshot<TItem> = StoredDualSlotSnapshot<
  SkillMarketplaceCatalogSnapshot<TItem>
>;

function snapshotFile(kind: SnapshotKind, slot: DualSlotSnapshotSlot) {
  return new File(
    Paths.cache,
    CACHE_STORAGE_RESOURCES.skillMarketplace.name,
    `${kind}-${slot}.json`,
  );
}

export function hasSkillMarketplaceSnapshotSlot(
  kind: SnapshotKind,
  slot: DualSlotSnapshotSlot,
): boolean {
  try {
    return snapshotFile(kind, slot).exists;
  } catch {
    return false;
  }
}

async function readSnapshot<TItem>(
  kind: SnapshotKind,
  schema: z.ZodType<{ schemaVersion: 1; fetchedAt: number; items: TItem[] }>,
): Promise<StoredSkillMarketplaceSnapshot<TItem> | null> {
  const stored = await readDualSlotSnapshot({
    fileForSlot: (slot) => snapshotFile(kind, slot),
    maxBytes: MAX_SNAPSHOT_BYTES[kind],
    onSlotError: (slot, error) => {
      logger.warn('Could not read a saved skill marketplace snapshot', error, {
        kind,
        snapshotSlot: slot,
      });
    },
    parse: (value) => schema.parse(value),
  });
  return stored ? { fetchedAt: stored.fetchedAt, items: stored.items, slot: stored.slot } : null;
}

/** The inactive slot preserves the last valid snapshot through interrupted writes. */
async function writeSnapshot<TItem>(
  kind: SnapshotKind,
  items: TItem[],
  previous: StoredSkillMarketplaceSnapshot<TItem> | null,
): Promise<StoredSkillMarketplaceSnapshot<TItem>> {
  const stored = await writeDualSlotSnapshot({
    buildPayload: (fetchedAt) => ({ schemaVersion: 1 as const, fetchedAt, items }),
    fileForSlot: (slot) => snapshotFile(kind, slot),
    previous,
  });
  return { fetchedAt: stored.fetchedAt, items: stored.items, slot: stored.slot };
}

export function readCherryinCatalogSnapshot() {
  return readSnapshot<CherryinSkill>('cherryin', cherryinSnapshotSchema);
}

export function writeCherryinCatalogSnapshot(
  items: CherryinSkill[],
  previous: StoredSkillMarketplaceSnapshot<CherryinSkill> | null,
) {
  return writeSnapshot('cherryin', items, previous);
}

export function readPopularSkillsSnapshot() {
  return readSnapshot<SkillListing>('skills-sh', popularSnapshotSchema);
}

export function writePopularSkillsSnapshot(
  items: SkillListing[],
  previous: StoredSkillMarketplaceSnapshot<SkillListing> | null,
) {
  return writeSnapshot('skills-sh', items, previous);
}
