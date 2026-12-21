import * as z from 'zod';

import { AvatarCellRoleSchema, AvatarFrameStyleSchema, AvatarMotionPresetSchema } from './state';

export const AVATAR_MOTION_MEDIA_TYPE = 'application/vnd.cherrystudio.avatar-motion+zip' as const;
export const AVATAR_MOTION_EXTENSION = 'cavatar' as const;
export const AVATAR_MOTION_CACHE_DIRECTORY = 'avatar-motion-cache' as const;

/**
 * Managed column-value prefix in `agent.avatar`, distinct from `agent-avatar-file:`
 * (static photo) and `cherry-ip:` (built-in IP vector preset).
 */
export const AVATAR_MOTION_STORAGE_PREFIX = 'agent-avatar-motion:' as const;

/** Hard ceiling for a single `.cavatar` archive (manifest + poster + atlas). */
export const AVATAR_MOTION_MAX_PACKAGE_BYTES = 1_500_000;
export const AVATAR_MOTION_POSTER_SIZE = 256;
export const AVATAR_MOTION_ATLAS_SIZE = 512;
export const AVATAR_MOTION_SHEET_CELL_SIZE = 256;

export const AVATAR_PACK_WARNING_CODES = [
  'opaque_background',
  'low_coverage',
  'high_scale_variance',
] as const;
export type AvatarPackWarningCode = (typeof AVATAR_PACK_WARNING_CODES)[number];
export const AvatarPackWarningCodeSchema = z.enum(AVATAR_PACK_WARNING_CODES);

export const AvatarFrameRectSchema = z.strictObject({
  x: z.int().nonnegative(),
  y: z.int().nonnegative(),
  w: z.int().positive(),
  h: z.int().positive(),
});
export type AvatarFrameRect = z.infer<typeof AvatarFrameRectSchema>;

export const AvatarFrameSpecSchema = z.strictObject({
  role: AvatarCellRoleSchema,
  /** Pixel crop rect inside `atlas.webp`. */
  src: AvatarFrameRectSchema,
  /** Residual offset relative to cell center (baked to 0 during packing). */
  anchor: z.strictObject({
    x: z.number().finite(),
    y: z.number().finite(),
  }),
});
export type AvatarFrameSpec = z.infer<typeof AvatarFrameSpecSchema>;

export const AvatarMotionManifestSchema = z.strictObject({
  version: z.literal(1),
  kind: z.enum(['single', 'state-sheet']),
  frameStyle: AvatarFrameStyleSchema,
  motionPreset: AvatarMotionPresetSchema,
  /** Whether the source artwork actually passed transparent-border verification. */
  hasTransparency: z.boolean(),
  atlasSize: z.strictObject({
    width: z.int().positive().max(1024),
    height: z.int().positive().max(1024),
  }),
  posterFile: z.literal('poster.webp'),
  atlasFile: z.literal('atlas.webp'),
  frames: z.array(AvatarFrameSpecSchema).min(1).max(6),
  provenance: z.strictObject({
    modelId: z.string().max(160).optional(),
    createdAt: z.iso.datetime(),
  }),
});
export type AvatarMotionManifest = z.infer<typeof AvatarMotionManifestSchema>;

const STORED_MOTION_NAME_PATTERN =
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.cavatar$/i;

export function isAvatarMotionStoredName(name: string): boolean {
  return STORED_MOTION_NAME_PATTERN.test(name);
}

export function tagAvatarMotionAvatar(storedName: string): string {
  return `${AVATAR_MOTION_STORAGE_PREFIX}${storedName}`;
}

export function parseAvatarMotionStoredName(avatar: string | null | undefined): string | undefined {
  if (!avatar || !avatar.startsWith(AVATAR_MOTION_STORAGE_PREFIX)) return undefined;
  const storedName = avatar.slice(AVATAR_MOTION_STORAGE_PREFIX.length);
  return isAvatarMotionStoredName(storedName) ? storedName : undefined;
}

export function isAvatarMotionAvatar(avatar: string | null | undefined): boolean {
  return parseAvatarMotionStoredName(avatar) !== undefined;
}
