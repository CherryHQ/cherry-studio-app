import { CHERRY_IP_STATES } from '@cherrystudio/cherry-avatar';
import * as z from 'zod';

/**
 * Semantic avatar activity states derived from `@cherrystudio/cherry-avatar`'s
 * `CHERRY_IP_STATES`, extended with `speaking` so both avatar engines share one state protocol.
 */
export const AVATAR_MOTION_STATES = [...CHERRY_IP_STATES, 'speaking'] as const;

export type AvatarMotionState = (typeof AVATAR_MOTION_STATES)[number];
export const AvatarMotionStateSchema = z.enum(AVATAR_MOTION_STATES);

/** Shared resting breath cycle (seconds) used by both Cherry IP and AI motion avatars. */
export const AVATAR_BREATH_PERIOD_SEC = 3.85;

export const AVATAR_MOTION_PRESETS = ['calm', 'lively', 'bouncy'] as const;
export type AvatarMotionPreset = (typeof AVATAR_MOTION_PRESETS)[number];
export const AvatarMotionPresetSchema = z.enum(AVATAR_MOTION_PRESETS);

export const AVATAR_FRAME_STYLES = ['bare', 'circle'] as const;
export type AvatarFrameStyle = (typeof AVATAR_FRAME_STYLES)[number];
export const AvatarFrameStyleSchema = z.enum(AVATAR_FRAME_STYLES);

export const AVATAR_CELL_ROLES = ['idle', 'happy_blink', 'thinking', 'active'] as const;
export type AvatarCellRole = (typeof AVATAR_CELL_ROLES)[number];
export const AvatarCellRoleSchema = z.enum(AVATAR_CELL_ROLES);

export const DEFAULT_AVATAR_GRID_ORDER: readonly [
  AvatarCellRole,
  AvatarCellRole,
  AvatarCellRole,
  AvatarCellRole,
] = ['idle', 'happy_blink', 'thinking', 'active'];
