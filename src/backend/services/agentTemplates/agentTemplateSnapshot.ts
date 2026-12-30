import { loggerService } from '@logger';
import { File, Paths } from 'expo-file-system';
import { z } from 'zod';

import {
  type DualSlotSnapshotSlot,
  readDualSlotSnapshot,
  type StoredDualSlotSnapshot,
  writeDualSlotSnapshot,
} from '@/backend/utils/dualSlotSnapshot';
import {
  AgentTemplateCatalogSchema,
  type AgentTemplateCatalog,
  type AgentTemplateLanguage,
} from '@/shared/data/types/agentTemplate';

const logger = loggerService.withContext('AgentTemplateSnapshot');
const MAX_SNAPSHOT_BYTES = 10 * 1024 * 1024;
const SnapshotSchema = z.strictObject({
  schemaVersion: z.literal(1),
  fetchedAt: z.number().int().positive(),
  isComplete: z.boolean(),
  catalog: AgentTemplateCatalogSchema,
});
export type AgentTemplateSnapshot = StoredDualSlotSnapshot<z.infer<typeof SnapshotSchema>>;

function snapshotFile(language: AgentTemplateLanguage, slot: DualSlotSnapshotSlot) {
  return new File(Paths.document, 'agent-templates', `${language}-${slot}.json`);
}

export function readAgentTemplateSnapshot(
  language: AgentTemplateLanguage,
): Promise<AgentTemplateSnapshot | null> {
  return readDualSlotSnapshot({
    fileForSlot: (slot) => snapshotFile(language, slot),
    maxBytes: MAX_SNAPSHOT_BYTES,
    onSlotError: (slot, error) => {
      logger.warn('Could not read a saved template catalog', error, {
        language,
        snapshotSlot: slot,
      });
    },
    parse: (value) => {
      const snapshot = SnapshotSchema.parse(value);
      if (snapshot.catalog.language !== language) {
        throw new Error('Saved template language mismatch');
      }
      return snapshot;
    },
  });
}

/** The inactive slot preserves the last valid catalog through interrupted writes. */
export function writeAgentTemplateSnapshot(
  catalog: AgentTemplateCatalog,
  previous: AgentTemplateSnapshot | null,
  isComplete = true,
): Promise<AgentTemplateSnapshot> {
  return writeDualSlotSnapshot({
    buildPayload: (fetchedAt) => ({
      schemaVersion: 1 as const,
      fetchedAt,
      isComplete,
      catalog,
    }),
    fileForSlot: (slot) => snapshotFile(catalog.language, slot),
    previous,
  });
}
