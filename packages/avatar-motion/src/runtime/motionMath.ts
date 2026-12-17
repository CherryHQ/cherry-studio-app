import type { AvatarCellRole, AvatarMotionPreset, AvatarMotionState } from '../schema';

export const STATE_CODE = {
  idle: 0,
  thinking: 1,
  searching: 2,
  running: 3,
  paused: 4,
  success: 5,
  error: 6,
  sleeping: 7,
  speaking: 8,
} as const satisfies Record<AvatarMotionState, number>;

export const PRESET_ENERGY = {
  calm: 0.65,
  lively: 1.0,
  bouncy: 1.35,
} as const satisfies Record<AvatarMotionPreset, number>;

export const CELL_ROLE_INDEX = {
  idle: 0,
  happy_blink: 1,
  thinking: 2,
  active: 3,
} as const satisfies Record<AvatarCellRole, number>;

/** Matches `@cherrystudio/cherry-avatar`'s 3.85s resting breath cycle for cohesive app rhythm. */
export const AVATAR_BREATH_PERIOD_SEC = 3.85;
export const AVATAR_TAP_DURATION_SEC = 0.56;
export const AVATAR_BLINK_DURATION_SEC = 0.16;

export type MotionTransformFrame = {
  translateX: number;
  translateY: number;
  rotateDeg: number;
  scaleX: number;
  scaleY: number;
  cellRoleIndex: number;
};

export function encodeAvatarState(state: AvatarMotionState): number {
  return STATE_CODE[state];
}

export function encodeMotionPresetEnergy(preset: AvatarMotionPreset): number {
  return PRESET_ENERGY[preset];
}

/**
 * Pure worklet-safe transform and expression cell selector running directly on
 * the Reanimated UI thread at native refresh rates with zero JS bridge traffic.
 */
export function computeAvatarMotionFrame(input: {
  stateCode: number;
  energy: number;
  elapsedSec: number;
  stateAgeSec: number;
  tapElapsedSec: number;
  size: number;
  isStateSheet: boolean;
}): MotionTransformFrame {
  'worklet';

  const { stateCode, energy, elapsedSec, stateAgeSec, tapElapsedSec, size, isStateSheet } = input;
  const twoPi = Math.PI * 2;
  const breath = Math.sin((elapsedSec * twoPi) / AVATAR_BREATH_PERIOD_SEC);
  const slow = Math.sin(((elapsedSec - 0.17) * twoPi) / AVATAR_BREATH_PERIOD_SEC);

  let translateX = 0;
  let translateY = 0;
  let rotateDeg = 0;
  let scaleX = 1;
  let scaleY = 1;
  let cellRoleIndex: number = CELL_ROLE_INDEX.idle;

  // Deterministic pseudo-organic blink window every ~3.9s while idle (avoids Math.random in worklet).
  const blinkPhase = elapsedSec % 3.92;
  const isBlinking =
    isStateSheet &&
    stateCode === STATE_CODE.idle &&
    blinkPhase >= 2.85 &&
    blinkPhase <= 2.85 + AVATAR_BLINK_DURATION_SEC;

  if (stateCode === STATE_CODE.idle) {
    translateY = -size * 0.022 * breath * energy;
    rotateDeg = 0.85 * slow * energy;
    scaleX = 1 - 0.015 * breath * energy;
    scaleY = 1 + 0.019 * breath * energy;
    cellRoleIndex = isBlinking ? CELL_ROLE_INDEX.happy_blink : CELL_ROLE_INDEX.idle;
  } else if (stateCode === STATE_CODE.thinking) {
    const sway = Math.sin((stateAgeSec * twoPi) / 2.6);
    translateX = size * 0.018 * sway * energy;
    translateY = -size * 0.024 * Math.abs(sway) * energy;
    rotateDeg = -4.2 * energy + 2.1 * sway * energy;
    scaleX = 1 - 0.01 * breath * energy;
    scaleY = 1 + 0.014 * breath * energy;
    cellRoleIndex = CELL_ROLE_INDEX.thinking;
  } else if (stateCode === STATE_CODE.searching) {
    const peek = Math.sin((stateAgeSec * twoPi) / 1.9);
    translateX = size * 0.045 * peek * energy;
    translateY = -size * 0.018 * Math.abs(peek) * energy;
    rotateDeg = 3.6 * peek * energy;
    scaleX = 1 + 0.015 * Math.abs(peek) * energy;
    scaleY = 1 - 0.01 * Math.abs(peek) * energy;
    cellRoleIndex = CELL_ROLE_INDEX.thinking;
  } else if (stateCode === STATE_CODE.running || stateCode === STATE_CODE.speaking) {
    const hopCycle = (stateAgeSec * 3.1) % 1;
    const hop = Math.sin(hopCycle * Math.PI);
    translateY = -size * 0.055 * hop * energy;
    rotateDeg = (hopCycle < 0.5 ? 2.4 : -2.4) * hop * energy;
    scaleX = 1 - 0.032 * hop * energy;
    scaleY = 1 + 0.042 * hop * energy;
    // Alternate between idle and active cells for crisp liveliness / lip-motion feel.
    cellRoleIndex = hopCycle < 0.58 ? CELL_ROLE_INDEX.active : CELL_ROLE_INDEX.idle;
  } else if (stateCode === STATE_CODE.success) {
    const u = Math.min(1, Math.max(0, stateAgeSec / 0.72));
    const arc = Math.sin(u * Math.PI);
    translateY = -size * 0.085 * arc * energy;
    rotateDeg = 4.5 * Math.sin(u * twoPi) * (1 - u) * energy;
    scaleX = 1 - 0.045 * arc * energy;
    scaleY = 1 + 0.055 * arc * energy;
    cellRoleIndex = CELL_ROLE_INDEX.happy_blink;
  } else if (stateCode === STATE_CODE.error) {
    const decay = Math.max(0, 1 - stateAgeSec / 0.55);
    const shake = Math.sin(stateAgeSec * 42) * decay;
    translateX = size * 0.065 * shake * energy;
    rotateDeg = 4.0 * shake * energy;
    cellRoleIndex = CELL_ROLE_INDEX.thinking;
  } else if (stateCode === STATE_CODE.sleeping) {
    const slowBreath = Math.sin((elapsedSec * twoPi) / 5.4);
    translateY = -size * 0.012 * slowBreath * energy;
    rotateDeg = -2.2 * energy;
    scaleX = 1 + 0.018 * slowBreath * energy;
    scaleY = 1 - 0.016 * slowBreath * energy;
    cellRoleIndex = CELL_ROLE_INDEX.happy_blink;
  } else {
    // paused: subtle settled state
    translateY = -size * 0.008 * breath * energy;
    cellRoleIndex = CELL_ROLE_INDEX.idle;
  }

  // Superimpose tactile tap squash-and-stretch jump when triggered.
  if (tapElapsedSec >= 0 && tapElapsedSec < AVATAR_TAP_DURATION_SEC) {
    const t = tapElapsedSec / AVATAR_TAP_DURATION_SEC;
    if (t < 0.2) {
      const dip = Math.sin((t / 0.2) * Math.PI);
      translateY += size * 0.032 * dip * energy;
      scaleX += 0.075 * dip * energy;
      scaleY -= 0.065 * dip * energy;
    } else if (t < 0.72) {
      const flight = Math.sin(((t - 0.2) / 0.52) * Math.PI);
      translateY -= size * 0.11 * flight * energy;
      rotateDeg += 5.0 * flight * energy;
      scaleX -= 0.045 * flight * energy;
      scaleY += 0.055 * flight * energy;
      if (isStateSheet) {
        cellRoleIndex = CELL_ROLE_INDEX.happy_blink;
      }
    } else {
      const settle = Math.sin(((t - 0.72) / 0.28) * Math.PI);
      translateY += size * 0.02 * settle * energy;
      scaleX += 0.04 * settle * energy;
      scaleY -= 0.035 * settle * energy;
    }
  }

  if (!isStateSheet) {
    cellRoleIndex = CELL_ROLE_INDEX.idle;
  }

  return {
    translateX,
    translateY,
    rotateDeg,
    scaleX,
    scaleY,
    cellRoleIndex,
  };
}
