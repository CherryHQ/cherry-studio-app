import {
  AVATAR_MOTION_STORAGE_PREFIX,
  isAvatarMotionStoredName,
  parseAvatarMotionStoredName,
  tagAvatarMotionAvatar,
} from '@cherrystudio/avatar-motion/schema';
import {
  type CherryIpColorId,
  type CherryIpOutfitId,
  parseCherryIpAvatarSpec,
} from '@cherrystudio/cherry-avatar';

import {
  AgentCherryIpAvatarSchema,
  AgentEmojiAvatarSchema,
  DEEPSEEK_AGENT_AVATAR,
  DEFAULT_EMPTY_AGENT_AVATAR,
} from './agent';

/**
 * Column-value prefix for a managed static avatar image, matching the user-avatar
 * convention: deliberately not `file:`, which collides with the `file://` URL
 * scheme. The column never holds an absolute path because iOS relocates the app
 * container between launches.
 */
export const AGENT_AVATAR_FILE_PREFIX = 'agent-avatar-file:' as const;

export const AGENT_AVATAR_UUID_FRAGMENT = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';

export const AGENT_AVATAR_IMAGE_STORED_NAME_PATTERN = new RegExp(
  `^${AGENT_AVATAR_UUID_FRAGMENT}\\.${AGENT_AVATAR_UUID_FRAGMENT}\\.webp$`,
  'i',
);

export function isAgentAvatarImageStoredName(name: string): boolean {
  return AGENT_AVATAR_IMAGE_STORED_NAME_PATTERN.test(name);
}

export function tagAgentAvatarImage(storedName: string): string {
  return `${AGENT_AVATAR_FILE_PREFIX}${storedName}`;
}

export function parseAgentAvatarImageStoredName(
  avatar: string | null | undefined,
): string | undefined {
  if (!avatar || !avatar.startsWith(AGENT_AVATAR_FILE_PREFIX)) return undefined;
  const storedName = avatar.slice(AGENT_AVATAR_FILE_PREFIX.length);
  return isAgentAvatarImageStoredName(storedName) ? storedName : undefined;
}

export type ManagedAgentAvatarKind = 'image' | 'motion';

export type ManagedAgentAvatarCodec = {
  readonly prefix: string;
  readonly isStoredName: (name: string) => boolean;
  readonly parseStoredName: (avatar: string | null | undefined) => string | undefined;
  readonly encode: (storedName: string) => string;
};

export const AGENT_MANAGED_AVATAR_CODECS = {
  image: {
    prefix: AGENT_AVATAR_FILE_PREFIX,
    isStoredName: isAgentAvatarImageStoredName,
    parseStoredName: parseAgentAvatarImageStoredName,
    encode: tagAgentAvatarImage,
  },
  motion: {
    prefix: AVATAR_MOTION_STORAGE_PREFIX,
    isStoredName: isAvatarMotionStoredName,
    parseStoredName: parseAvatarMotionStoredName,
    encode: tagAvatarMotionAvatar,
  },
} as const satisfies Record<ManagedAgentAvatarKind, ManagedAgentAvatarCodec>;

export type AgentAvatarValue =
  | { readonly kind: 'empty' }
  | { readonly kind: 'image'; readonly storedName: string }
  | { readonly kind: 'motion'; readonly storedName: string }
  | { readonly kind: 'builtin'; readonly value: typeof DEEPSEEK_AGENT_AVATAR }
  | { readonly kind: 'cherryIp'; readonly value: string }
  | { readonly kind: 'emoji'; readonly value: string }
  | { readonly kind: 'unknown'; readonly raw: string };

export function parseAgentAvatar(avatar: string | null | undefined): AgentAvatarValue {
  if (!avatar) return { kind: 'empty' };
  const imageName = AGENT_MANAGED_AVATAR_CODECS.image.parseStoredName(avatar);
  if (imageName) return { kind: 'image', storedName: imageName };
  const motionName = AGENT_MANAGED_AVATAR_CODECS.motion.parseStoredName(avatar);
  if (motionName) return { kind: 'motion', storedName: motionName };
  if (avatar === DEEPSEEK_AGENT_AVATAR) return { kind: 'builtin', value: avatar };
  if (AgentCherryIpAvatarSchema.safeParse(avatar).success) {
    return { kind: 'cherryIp', value: avatar };
  }
  if (AgentEmojiAvatarSchema.safeParse(avatar).success) {
    return { kind: 'emoji', value: avatar };
  }
  return { kind: 'unknown', raw: avatar };
}

export function isManagedAgentAvatar(avatar: string | null | undefined): boolean {
  const parsed = parseAgentAvatar(avatar);
  return parsed.kind === 'image' || parsed.kind === 'motion';
}

export function isCreateAgentAvatarLiteral(value: string | null | undefined): value is string {
  const parsed = parseAgentAvatar(value);
  return parsed.kind === 'builtin' || parsed.kind === 'cherryIp' || parsed.kind === 'emoji';
}

export type AgentFallbackArtwork =
  | { readonly kind: 'builtin'; readonly id: typeof DEEPSEEK_AGENT_AVATAR }
  | {
      readonly kind: 'cherryIp';
      readonly outfit: CherryIpOutfitId;
      readonly color: CherryIpColorId;
    }
  | { readonly kind: 'emoji'; readonly value: string };

/**
 * Shared fallback precedence when no resolved raster/motion URI is displayed:
 * bundled DeepSeek art → Cherry IP tag → explicit emoji (optionally length-capped)
 * → persisted emoji → default red mochi.
 */
export function resolveAgentFallbackArtwork(input: {
  readonly avatar?: string | null;
  readonly emoji?: string;
  readonly maxEmojiLength?: number;
}): AgentFallbackArtwork {
  if (input.avatar === DEEPSEEK_AGENT_AVATAR) {
    return { kind: 'builtin', id: DEEPSEEK_AGENT_AVATAR };
  }
  const trimmedEmoji = input.emoji?.trim();
  const cherrySpec =
    parseCherryIpAvatarSpec(trimmedEmoji) ?? parseCherryIpAvatarSpec(input.avatar ?? undefined);
  if (cherrySpec) {
    return { kind: 'cherryIp', outfit: cherrySpec.outfit, color: cherrySpec.color };
  }
  if (
    trimmedEmoji &&
    (input.maxEmojiLength === undefined || trimmedEmoji.length <= input.maxEmojiLength)
  ) {
    return { kind: 'emoji', value: trimmedEmoji };
  }
  if (input.avatar && AgentEmojiAvatarSchema.safeParse(input.avatar).success) {
    return { kind: 'emoji', value: input.avatar };
  }
  return {
    kind: 'cherryIp',
    outfit: DEFAULT_EMPTY_AGENT_AVATAR.outfit,
    color: DEFAULT_EMPTY_AGENT_AVATAR.color,
  };
}
