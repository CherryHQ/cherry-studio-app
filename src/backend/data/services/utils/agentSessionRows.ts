import { loggerService } from '@logger';
import { sql } from 'drizzle-orm';

import {
  agentSessionMessageTable,
  type AgentSessionMessageRow,
  type AgentSessionRow,
} from '@/backend/data/db/schemas';
import {
  AgentMessageViewSchema,
  invalidQuoteCarriers,
  AgentMessagePartSchema,
  AgentSessionViewSchema,
  readAgentInferenceSnapshot,
  type AgentMessageView,
  type AgentMessagePart,
  type AgentSessionView,
} from '@/shared/contracts/agent';
import {
  type AgentSessionEntity,
  AgentSessionEntitySchema,
} from '@/shared/data/api/schemas/agentSessions';
import { SavedCardRevisionSchema } from '@/shared/data/types/cardRevision';
import { readMessageTranslations } from '@/shared/data/types/messageTranslation';

import { timestampToISO } from './rowMappers';

const logger = loggerService.withContext('agentSessionRows');

export type AgentSessionViewRow = Omit<
  AgentSessionRow,
  | 'lastPos'
  | 'rootSessionId'
  | 'familyLastActivityAt'
  | 'ownerSessionId'
  | 'spawnToolCallId'
  | 'deletedAt'
  | 'trashedWith'
  | 'autoModelChoice'
>;

function toSessionViewInput(row: AgentSessionViewRow) {
  return {
    id: row.id,
    agentId: row.agentId,
    ...(row.model ? { model: row.model } : {}),
    name: row.name,
    isNameManuallyEdited: row.isNameManuallyEdited,
    workspaceFolderId: row.workspaceFolderId,
    forkBoundaryMessageId: row.forkBoundaryMessageId,
    forkedFromSessionId: row.forkedFromSessionId,
    activeNodeId: row.activeNodeId,
    createdAt: timestampToISO(row.createdAt),
    updatedAt: timestampToISO(row.updatedAt),
  };
}

export function toAgentSessionView(row: AgentSessionViewRow): AgentSessionView {
  return AgentSessionViewSchema.parse(toSessionViewInput(row));
}

export function toAgentSessionEntity(row: AgentSessionViewRow): AgentSessionEntity {
  return AgentSessionEntitySchema.parse({
    ...toSessionViewInput(row),
    lastActivityAt: timestampToISO(row.lastActivityAt),
  });
}

/**
 * The columns a message view reads. Transcript reads select these instead of
 * the whole row, leaving out the context checkpoint (up to 256 KiB), the turn
 * error, and the search-index copy of the text.
 */
export const agentMessageViewColumns = {
  id: agentSessionMessageTable.id,
  sessionId: agentSessionMessageTable.sessionId,
  parentId: agentSessionMessageTable.parentId,
  siblingsGroupId: agentSessionMessageTable.siblingsGroupId,
  turnId: agentSessionMessageTable.turnId,
  role: agentSessionMessageTable.role,
  status: agentSessionMessageTable.status,
  data: agentSessionMessageTable.data,
  stats: agentSessionMessageTable.stats,
  modelId: agentSessionMessageTable.modelId,
  inferenceSnapshot: agentSessionMessageTable.inferenceSnapshot,
  createdAt: agentSessionMessageTable.createdAt,
  updatedAt: agentSessionMessageTable.updatedAt,
};

export type StoredAgentMessageViewRow = Pick<
  AgentSessionMessageRow,
  keyof typeof agentMessageViewColumns
>;

export type AgentMessageViewRow = StoredAgentMessageViewRow & { parts: unknown[] };

export type AgentMessageViewSqlRow = Omit<
  StoredAgentMessageViewRow,
  'data' | 'inferenceSnapshot' | 'stats'
> & {
  data: string;
  inferenceSnapshot: string | null;
  stats: string | null;
};

/** {@link agentMessageViewColumns} for raw SQL over `agent_session_message AS message`. */
export const agentMessageViewSqlColumns = sql`message.id, message.session_id AS "sessionId",
  message.parent_id AS "parentId", message.siblings_group_id AS "siblingsGroupId",
  message.turn_id AS "turnId", message.role, message.status, message.data,
  message.stats, message.model_id AS "modelId", message.inference_snapshot AS "inferenceSnapshot",
  message.created_at AS "createdAt", message.updated_at AS "updatedAt"`;

/** Decodes the JSON columns of an {@link agentMessageViewSqlColumns} row, as Drizzle would. */
export function fromAgentMessageViewSqlRow(row: AgentMessageViewSqlRow): StoredAgentMessageViewRow {
  return {
    ...row,
    data: JSON.parse(row.data) as StoredAgentMessageViewRow['data'],
    inferenceSnapshot: parseNullableJson(row.inferenceSnapshot),
    stats: parseNullableJson(row.stats),
  };
}

function parseNullableJson<TValue>(value: string | null): TValue | null {
  return value === null ? null : (JSON.parse(value) as TValue);
}

export function toAgentMessageView(row: AgentMessageViewRow): AgentMessageView {
  const revision = row.data?.cardRevision;
  const translations = readMessageTranslations(row.data?.translations);
  return AgentMessageViewSchema.parse({
    id: row.id,
    sessionId: row.sessionId,
    parentId: row.parentId,
    siblingsGroupId: row.siblingsGroupId,
    turnId: row.turnId,
    role: row.role,
    status: row.status,
    parts: row.parts,
    ...(translations ? { translations } : {}),
    ...(revision !== undefined
      ? { cardRevision: SavedCardRevisionSchema.safeParse(revision).data ?? null }
      : {}),
    stats: row.stats ?? null,
    modelId: row.modelId,
    inferenceSnapshot: readAgentInferenceSnapshot(row.inferenceSnapshot),
    createdAt: timestampToISO(row.createdAt),
    updatedAt: timestampToISO(row.updatedAt),
  });
}

/**
 * Display reads isolate unreadable parts without hiding the message or rewriting
 * history. Runtime replay continues to use the strict toAgentMessageView reader.
 */
export function toReadableAgentMessageViews(
  rows: readonly AgentMessageViewRow[],
): AgentMessageView[] {
  return rows.flatMap((row) => {
    try {
      return [toAgentMessageView(row)];
    } catch {
      // Only malformed history needs the per-part recovery pass below.
    }
    try {
      const { parts } = row;
      const invalidCarriers = new Set(invalidQuoteCarriers(parts, row.role));
      const readableParts = parts.map((part, index): AgentMessagePart => {
        const parsed = AgentMessagePartSchema.safeParse(part);
        if (parsed.success && !invalidCarriers.has(index)) return parsed.data;
        logger.warn('Unreadable agent message part', parsed.success ? undefined : parsed.error, {
          messageId: row.id,
          partIndex: index,
          partType:
            typeof part === 'object' && part !== null && 'type' in part
              ? String(part.type)
              : typeof part,
        });
        return {
          id: `unreadable-${row.id}-${index}`,
          type: 'data-error',
          data: {
            code: 'MESSAGE_UNREADABLE',
            message: 'This stored message part is malformed or unsupported.',
            retryable: false,
          },
        };
      });
      return [toAgentMessageView({ ...row, parts: readableParts })];
    } catch (error) {
      logger.warn('Skipping unreadable agent message', error as Error, {
        messageId: row.id,
        sessionId: row.sessionId,
      });
      return [];
    }
  });
}
