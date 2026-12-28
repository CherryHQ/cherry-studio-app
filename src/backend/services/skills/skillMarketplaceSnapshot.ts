import { loggerService } from '@logger';
import { File, Paths } from 'expo-file-system';
import * as z from 'zod';

import { CACHE_STORAGE_RESOURCES } from '@/backend/data/storage/manifest';
import type {
  CherryinSkill,
  SkillMarketplaceCatalogSnapshot,
} from '@/shared/contracts/skillMarketplace';
import type { SkillListing } from '@/shared/contracts/skills';

import { cherryinSkillSchema } from './cherryinSkillClient';

const logger = loggerService.withContext('SkillMarketplaceSnapshot');
const SLOTS = ['a', 'b'] as const;
type SnapshotSlot = (typeof SLOTS)[number];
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

export type StoredSkillMarketplaceSnapshot<TItem> = SkillMarketplaceCatalogSnapshot<TItem> & {
  slot: SnapshotSlot;
};

function snapshotFile(kind: SnapshotKind, slot: SnapshotSlot) {
  return new File(
    Paths.cache,
    CACHE_STORAGE_RESOURCES.skillMarketplace.name,
    `${kind}-${slot}.json`,
  );
}

async function readSnapshot<TItem>(
  kind: SnapshotKind,
  schema: z.ZodType<{ schemaVersion: 1; fetchedAt: number; items: TItem[] }>,
): Promise<StoredSkillMarketplaceSnapshot<TItem> | null> {
  const snapshots: StoredSkillMarketplaceSnapshot<TItem>[] = [];
  for (const slot of SLOTS) {
    try {
      const file = snapshotFile(kind, slot);
      if (!file.exists) continue;
      if (file.size > MAX_SNAPSHOT_BYTES[kind]) {
        throw new Error(`Saved ${kind} skill catalog is too large`);
      }
      const parsed = schema.parse(JSON.parse(await file.text()));
      snapshots.push({ fetchedAt: parsed.fetchedAt, items: parsed.items, slot });
    } catch (error) {
      logger.warn('Could not read a saved skill marketplace snapshot', error as Error, {
        kind,
        snapshotSlot: slot,
      });
    }
  }
  return snapshots.sort((left, right) => right.fetchedAt - left.fetchedAt)[0] ?? null;
}

/** The inactive slot preserves the last valid snapshot through interrupted writes. */
async function writeSnapshot<TItem>(
  kind: SnapshotKind,
  items: TItem[],
  previous: StoredSkillMarketplaceSnapshot<TItem> | null,
): Promise<StoredSkillMarketplaceSnapshot<TItem>> {
  const slot: SnapshotSlot = previous?.slot === 'a' ? 'b' : 'a';
  const fetchedAt = Math.max(Date.now(), (previous?.fetchedAt ?? 0) + 1);
  const payload = { schemaVersion: 1 as const, fetchedAt, items };
  const destination = snapshotFile(kind, slot);
  destination.parentDirectory.create({ intermediates: true, idempotent: true });
  const temporary = new File(destination.parentDirectory, `${destination.name}.tmp`);
  temporary.create({ overwrite: true });
  temporary.writeSync(JSON.stringify(payload));
  await temporary.move(destination, { overwrite: true });
  return { fetchedAt, items, slot };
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
