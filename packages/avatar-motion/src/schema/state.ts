import * as z from 'zod';

/**
 * Semantic avatar activity states. Strictly a superset of `@cherrystudio/cherry-avatar`'s
 * `CherryIpState` so existing message/mirror activity stores feed both engines directly.
 */
export const AVATAR_MOTION_STATES = [
  'idle',
  'thinking',
  'searching',
  'running',
  'paused',
  'success',
  'error',
  'sleeping',
  'speaking',
] as const;

export type AvatarMotionState = (typeof AVATAR_MOTION_STATES)[number];
export const AvatarMotionStateSchema = z.enum(AVATAR_MOTION_STATES);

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
