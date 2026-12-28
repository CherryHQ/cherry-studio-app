import * as z from 'zod';

import {
  REMOTE_AGENT_AVATAR_DIGEST_PATTERN,
  REMOTE_AGENT_AVATAR_MEDIA_TYPES,
} from '@/shared/contracts/remoteAgent';

import { FileEntryIdSchema } from '../file';

export const DESKTOP_DISPATCH_MAX_ATTACHMENTS = 8;
export const DESKTOP_DISPATCH_MAX_TEXT_LENGTH = 32_768;

export const DesktopDispatchAgentAvatarSchema = z.object({
  mediaType: z.enum(REMOTE_AGENT_AVATAR_MEDIA_TYPES),
  lightDigest: z.string().regex(REMOTE_AGENT_AVATAR_DIGEST_PATTERN),
  darkDigest: z.string().regex(REMOTE_AGENT_AVATAR_DIGEST_PATTERN).optional(),
});

export const DesktopDispatchWorkspaceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('registered'), id: z.string().min(1), name: z.string().optional() }),
  z.object({ kind: z.literal('system') }),
]);

export const DesktopDispatchAttachmentSchema = z.object({
  fileEntryId: FileEntryIdSchema,
  name: z.string().min(1),
  mediaType: z.string().min(1),
});
export type DesktopDispatchAttachment = z.infer<typeof DesktopDispatchAttachmentSchema>;

export const DesktopDispatchApprovalInputSchema = z.object({
  connectionId: z.string().min(1),
  connectionName: z.string().min(1),
  agentId: z.string().min(1),
  agentName: z.string().min(1),
  agentEmoji: z.string().min(1).optional(),
  agentAvatar: DesktopDispatchAgentAvatarSchema.optional(),
  workspace: DesktopDispatchWorkspaceSchema,
  workspaceName: z.string().min(1),
  title: z.string().min(1),
  text: z.string(),
  textCharLength: z.number().int().nonnegative(),
  attachments: z.array(DesktopDispatchAttachmentSchema).max(DESKTOP_DISPATCH_MAX_ATTACHMENTS),
});
export type DesktopDispatchApprovalInput = z.infer<typeof DesktopDispatchApprovalInputSchema>;

export const DesktopDispatchResultSchema = z.object({
  status: z.enum(['dispatched', 'pending_confirmation', 'desktop_offline', 'rejected']),
  connectionId: z.string().min(1),
  connectionName: z.string().min(1),
  agentId: z.string().min(1),
  agentName: z.string().min(1),
  agentEmoji: z.string().min(1).optional(),
  agentAvatar: DesktopDispatchAgentAvatarSchema.optional(),
  workspace: DesktopDispatchWorkspaceSchema,
  workspaceName: z.string().min(1),
  sessionId: z.string().min(1).optional(),
  draftId: z.string().min(1).optional(),
  operationId: z.string().min(1).optional(),
  localSessionId: z.string().min(1).optional(),
  title: z.string().min(1),
  promptPreview: z.string(),
  attachments: z.array(DesktopDispatchAttachmentSchema).max(DESKTOP_DISPATCH_MAX_ATTACHMENTS),
  error: z.string().optional(),
  errorMessage: z.string().optional(),
});
export type DesktopDispatchResult = z.infer<typeof DesktopDispatchResultSchema>;

export const DesktopDispatchLastTargetSchema = z.object({
  connectionId: z.string().min(1),
  agentId: z.string().min(1),
  agentName: z.string().min(1).optional(),
  agentEmoji: z.string().min(1).optional(),
  agentAvatar: DesktopDispatchAgentAvatarSchema.optional(),
  workspace: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('registered'), id: z.string().min(1) }),
    z.object({ kind: z.literal('system') }),
  ]),
  workspaceName: z.string().min(1).optional(),
});
export type DesktopDispatchLastTarget = z.infer<typeof DesktopDispatchLastTargetSchema>;

export type DesktopDispatchSessionRef = { connectionId: string } & (
  | { sessionId: string; draftId?: never; operationId?: never }
  | { sessionId?: never; draftId: string; operationId: string }
);
