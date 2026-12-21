import * as z from 'zod';

import type { OffsetPaginationResponse } from '@/shared/data/api/types';
import {
  type Agent,
  AgentCherryIpAvatarSchema,
  AgentEmojiAvatarSchema,
  AgentSchema,
  CherryIpColorIdSchema,
  CherryIpOutfitIdSchema,
  DEEPSEEK_AGENT_AVATAR,
} from '@/shared/data/types/agent';

import { type OrderEndpoints } from './endpointHelpers';

/**
 * Managed avatar references are written only by the image workflow.
 * Creation can select an emoji or bundled avatar without creating a file.
 */
const AGENT_MUTABLE_FIELDS = {
  defaultSshProfileId: true,
  defaultWorkspaceFolderId: true,
  instructions: true,
  mode: true,
  model: true,
  name: true,
  toolApprovalMode: true,
} as const;

export const CreateAgentSchema = AgentSchema.pick(AGENT_MUTABLE_FIELDS)
  .partial()
  .required({ name: true })
  .extend({
    avatar: z
      .union([AgentEmojiAvatarSchema, AgentCherryIpAvatarSchema, z.literal(DEEPSEEK_AGENT_AVATAR)])
      .optional(),
  })
  .strict();
export type CreateAgentDto = z.infer<typeof CreateAgentSchema>;

export const UpdateAgentSchema = AgentSchema.pick(AGENT_MUTABLE_FIELDS).partial().strict();
export type UpdateAgentDto = z.infer<typeof UpdateAgentSchema>;

/**
 * The avatar write channel, kept off the CRUD DTOs because setting an image is
 * a workflow (normalize → store → update column → drop the previous file) and
 * switching to a Cherry IP preset or emoji also cleans up any replaced managed image.
 */
export const SetAgentAvatarSchema = z.union([
  z.strictObject({
    /** Transient picker or camera URI; the workflow normalizes and copies it. */
    sourceUri: z.string().min(1),
  }),
  z.strictObject({
    /** Curated Cherry IP vector preset and optional palette color. */
    preset: CherryIpOutfitIdSchema,
    color: CherryIpColorIdSchema.optional(),
  }),
  z.strictObject({
    /** Local `.cavatar` motion avatar archive URI; the workflow validates and stores it. */
    motionSourceUri: z.string().min(1),
  }),
  z.strictObject({
    /** Single emoji entered by the user. */
    emoji: AgentEmojiAvatarSchema,
  }),
]);
export type SetAgentAvatarDto = z.infer<typeof SetAgentAvatarSchema>;

export const AGENTS_DEFAULT_PAGE = 1;
export const AGENTS_DEFAULT_LIMIT = 100;
export const AGENTS_MAX_LIMIT = 500;

export const ListAgentsQuerySchema = z.strictObject({
  id: z.string().optional(),
  limit: z.coerce.number().int().positive().max(AGENTS_MAX_LIMIT).default(AGENTS_DEFAULT_LIMIT),
  page: z.coerce.number().int().positive().default(AGENTS_DEFAULT_PAGE),
  search: z.string().trim().min(1).optional(),
  sortBy: z.enum(['createdAt', 'updatedAt', 'name', 'orderKey']).optional(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
});
export type ListAgentsQueryParams = z.input<typeof ListAgentsQuerySchema>;

/** Soft delete: the row is tombstoned and its Sessions stay readable. */
export interface DeleteAgentResult {
  deleted: boolean;
}

export type AgentSchemas = {
  '/agents': {
    GET: {
      query?: ListAgentsQueryParams;
      response: OffsetPaginationResponse<Agent>;
    };
    POST: {
      body: CreateAgentDto;
      response: Agent;
    };
  };
  '/agents/:id': {
    DELETE: {
      params: { id: string };
      response: DeleteAgentResult;
    };
    GET: {
      params: { id: string };
      response: Agent;
    };
    PATCH: {
      body: UpdateAgentDto;
      params: { id: string };
      response: Agent;
    };
  };
  '/agents/:id/avatar': {
    PUT: {
      body: SetAgentAvatarDto;
      params: { id: string };
      response: Agent;
    };
  };
} & OrderEndpoints<'/agents'>;
