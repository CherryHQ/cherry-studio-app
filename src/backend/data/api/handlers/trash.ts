import * as z from 'zod';

import type { TrashService } from '@/backend/data/services/TrashService';
import type { DeleteAgentResult } from '@/shared/data/api/schemas/agents';
import {
  TrashKindSchema,
  type TrashKind,
  type TrashSchemas,
} from '@/shared/data/api/schemas/trash';
import type { HandlersFor } from '@/shared/data/api/types';

import type { AgentAvatars } from './agents';

export type TrashMutations = {
  trashAgent(id: string): Promise<DeleteAgentResult>;
  trashFolder(id: string): Promise<void>;
  delete(kind: TrashKind, id: string): Promise<void>;
  empty(): Promise<void>;
  restore(kind: TrashKind, id: string): Promise<void>;
};
const paramsSchema = z.strictObject({ kind: TrashKindSchema, id: z.uuid() });

export function createTrashHandlers(
  entries: TrashService,
  mutations: TrashMutations,
  avatars?: Pick<AgentAvatars, 'resolveUri'>,
): HandlersFor<TrashSchemas> {
  return {
    '/trash': {
      GET: async ({ query, signal }) => {
        const page = await entries.list(query ?? {}, signal);
        if (!avatars) return page;
        return {
          ...page,
          items: await Promise.all(
            page.items.map(async (item) =>
              item.kind === 'agent'
                ? { ...item, avatarUri: await avatars.resolveUri(item.avatar ?? null) }
                : item,
            ),
          ),
        };
      },
      DELETE: () => mutations.empty(),
    },
    '/trash/summary': { GET: () => entries.summary() },
    '/trash/:kind/:id': {
      DELETE: ({ params }) => {
        const { kind, id } = paramsSchema.parse(params);
        return mutations.delete(kind, id);
      },
    },
    '/trash/:kind/:id/restore': {
      POST: ({ params }) => {
        const { kind, id } = paramsSchema.parse(params);
        return mutations.restore(kind, id);
      },
    },
  };
}
