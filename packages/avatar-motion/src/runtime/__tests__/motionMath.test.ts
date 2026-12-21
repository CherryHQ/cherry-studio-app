import {
  AVATAR_TAP_DURATION_SEC,
  CELL_ROLE_INDEX,
  computeAvatarMotionFrame,
  encodeAvatarState,
  encodeMotionPresetEnergy,
} from '../motionMath';

describe('computeAvatarMotionFrame', () => {
  it('selects semantic cells for state-sheet avatars and locks to idle cell for single avatars', () => {
    const thinkingSheet = computeAvatarMotionFrame({
      stateCode: encodeAvatarState('thinking'),
      energy: encodeMotionPresetEnergy('lively'),
      elapsedSec: 1.0,
      stateAgeSec: 0.5,
      tapElapsedSec: 10,
      size: 64,
      isStateSheet: true,
    });
    expect(thinkingSheet.cellRoleIndex).toBe(CELL_ROLE_INDEX.thinking);

    const thinkingSingle = computeAvatarMotionFrame({
      stateCode: encodeAvatarState('thinking'),
      energy: encodeMotionPresetEnergy('lively'),
      elapsedSec: 1.0,
      stateAgeSec: 0.5,
      tapElapsedSec: 10,
      size: 64,
      isStateSheet: false,
    });
    expect(thinkingSingle.cellRoleIndex).toBe(CELL_ROLE_INDEX.idle);
  });

  it('scales motion amplitude monotonically across calm < lively < bouncy presets', () => {
    const base = {
      stateCode: encodeAvatarState('success'),
      elapsedSec: 0.4,
      stateAgeSec: 0.36,
      tapElapsedSec: 10,
      size: 64,
      isStateSheet: true,
    };
    const calm = computeAvatarMotionFrame({ ...base, energy: encodeMotionPresetEnergy('calm') });
    const lively = computeAvatarMotionFrame({
      ...base,
      energy: encodeMotionPresetEnergy('lively'),
    });
    const bouncy = computeAvatarMotionFrame({
      ...base,
      energy: encodeMotionPresetEnergy('bouncy'),
    });

    expect(Math.abs(calm.translateY)).toBeLessThan(Math.abs(lively.translateY));
    expect(Math.abs(lively.translateY)).toBeLessThan(Math.abs(bouncy.translateY));
  });

  it('triggers blink during idle blink window and happy jump during tap flight', () => {
    const blink = computeAvatarMotionFrame({
      stateCode: encodeAvatarState('idle'),
      energy: 1,
      elapsedSec: 2.9,
      stateAgeSec: 2.9,
      tapElapsedSec: 10,
      size: 64,
      isStateSheet: true,
    });
    expect(blink.cellRoleIndex).toBe(CELL_ROLE_INDEX.happy_blink);

    const tapMid = computeAvatarMotionFrame({
      stateCode: encodeAvatarState('idle'),
      energy: 1,
      elapsedSec: 0.5,
      stateAgeSec: 0.5,
      tapElapsedSec: AVATAR_TAP_DURATION_SEC * 0.45,
      size: 64,
      isStateSheet: true,
    });
    expect(tapMid.translateY).toBeLessThan(0);
    expect(tapMid.cellRoleIndex).toBe(CELL_ROLE_INDEX.happy_blink);
  });

  it('adds a subtle periodic micro-nod for single avatars while resting idle', () => {
    const resting = computeAvatarMotionFrame({
      stateCode: encodeAvatarState('idle'),
      energy: 1,
      elapsedSec: 1.0,
      stateAgeSec: 1.0,
      tapElapsedSec: 10,
      size: 64,
      isStateSheet: false,
    });
    const nodding = computeAvatarMotionFrame({
      stateCode: encodeAvatarState('idle'),
      energy: 1,
      elapsedSec: 3.975,
      stateAgeSec: 3.975,
      tapElapsedSec: 10,
      size: 64,
      isStateSheet: false,
    });
    expect(Math.abs(nodding.rotateDeg)).toBeGreaterThan(Math.abs(resting.rotateDeg));
  });
});
