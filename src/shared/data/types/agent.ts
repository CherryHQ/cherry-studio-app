import { AvatarFrameStyleSchema } from '@cherrystudio/avatar-motion/schema';
import {
  CHERRY_IP_AVATAR_PREFIX,
  CHERRY_IP_COLOR_IDS,
  CHERRY_IP_OUTFIT_IDS,
  isCherryIpColorId,
  isCherryIpOutfitId,
  tagCherryIpAvatar,
} from '@cherrystudio/cherry-avatar';
import * as z from 'zod';

import { UniqueModelIdSchema } from '@/shared/data/types/model';

/** Agent capability tiers: standard (full app tools), minimal (lightweight chat), pure (model-native only). */
export const AgentModeSchema = z
  .enum(['standard', 'minimal', 'pure'])
  .describe(
    'standard allows configured tools and plugins; minimal supports chat, direct image understanding, supported file attachments, and built-in web search and page reading under the shared web policy; pure omits all application system prompts (forwarding user-configured instructions verbatim) and supports only model-native capabilities including provider-native web search and direct vision, without external web search, file parsing, OCR, Skills, MCP bindings, or other application tools.',
  );
export type AgentMode = z.infer<typeof AgentModeSchema>;
export const DEFAULT_AGENT_MODE: AgentMode = 'standard';

/** Controls only interactive tool approval; it never grants tool availability or resource access. */
export const AgentToolApprovalModeSchema = z.enum(['default', 'auto']);
export type AgentToolApprovalMode = z.infer<typeof AgentToolApprovalModeSchema>;

export const DEFAULT_AGENT_TOOL_APPROVAL_MODE: AgentToolApprovalMode = 'auto';
export const CHERRY_AGENT_AVATAR = '🍒';
export const DEEPSEEK_AGENT_AVATAR = 'builtin:deepseek';
export const DEFAULT_EMPTY_AGENT_AVATAR = {
  outfit: 'mochi',
  color: 'cherry',
} as const;
export const DEFAULT_INITIAL_AGENT_AVATAR = tagCherryIpAvatar(
  DEFAULT_EMPTY_AGENT_AVATAR.outfit,
  DEFAULT_EMPTY_AGENT_AVATAR.color,
);

/** Emoji content only; managed file references still require the avatar image workflow. */
export const AgentEmojiAvatarSchema = z
  .string()
  .min(1)
  .max(32)
  .emoji()
  .refine((value) => /[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(value));

export const CherryIpOutfitIdSchema = z.enum(CHERRY_IP_OUTFIT_IDS);
export const CherryIpColorIdSchema = z.enum(CHERRY_IP_COLOR_IDS);

/** Strict write-side validation for serialized `cherry-ip:<outfit>[:<color>]` preset tags. */
export const AgentCherryIpAvatarSchema = z.string().refine((value) => {
  if (!value.startsWith(CHERRY_IP_AVATAR_PREFIX)) return false;
  const parts = value.slice(CHERRY_IP_AVATAR_PREFIX.length).split(':');
  if (parts.length === 1) return isCherryIpOutfitId(parts[0] ?? '');
  if (parts.length === 2) {
    return isCherryIpOutfitId(parts[0] ?? '') && isCherryIpColorId(parts[1] ?? '');
  }
  return false;
});

export const AgentIdSchema = z.uuid();

export const AgentSchema = z.strictObject({
  /** Emoji, bundled avatar or managed file reference. Null uses the name fallback. */
  avatar: z.string().nullable(),
  /**
   * Device-local image URI resolved from a managed file reference on each read.
   * For motion avatars (`.cavatar`), this projects the cached static `poster.webp` so
   * list views and exports render without mounting a GPU renderer.
   */
  avatarUri: z.string().nullable(),
  /** Device-local `.cavatar` archive URI projected at read time for live mirror/detail rendering. */
  avatarMotionUri: z.string().nullable().optional(),
  /** Frame style read from the `.cavatar` manifest (`bare` or `circle`) so first paint never flickers. */
  avatarMotionFrameStyle: AvatarFrameStyleSchema.nullable().optional(),
  createdAt: z.iso.datetime(),
  /** Device-local SSH profile selected for new conversations. */
  defaultSshProfileId: z.uuid().nullable().optional(),
  defaultWorkspaceFolderId: z.uuid().nullable(),
  /** Retired switches are projected as empty for existing Data API readers. */
  disabledCapabilities: z.array(z.string()).max(0),
  id: AgentIdSchema,
  /** System instructions supplied to every turn */
  instructions: z.string(),
  /** Owned by the enterprise server: read-only except for the managed-Agent field allowlist. */
  isManaged: z.boolean().optional(),
  /** A managed Agent's model pool, default first; the user picks among them only when there are several. */
  allowedModelIds: z.array(UniqueModelIdSchema).optional(),
  mode: AgentModeSchema,
  model: UniqueModelIdSchema.nullable(),
  /** Read-time projection of the model's display name; edits go through `model` */
  modelName: z.string().nullable(),
  name: z.string().min(1),
  orderKey: z.string(),
  toolApprovalMode: AgentToolApprovalModeSchema,
  updatedAt: z.iso.datetime(),
});
export type Agent = z.infer<typeof AgentSchema>;

/** Fields a user may still change on an Agent the enterprise server manages. */
export const MANAGED_AGENT_EDITABLE_FIELDS = [
  'defaultSshProfileId',
  'defaultWorkspaceFolderId',
  'model',
  'mode',
  'toolApprovalMode',
  'disabledCapabilities',
] as const satisfies readonly (keyof Agent)[];
