import { computeKeyboardLift, KEYBOARD_CLEARANCE_GAP } from '@cherrystudio/ui/layout';

jest.mock('react-native-keyboard-controller', () => {
  throw new Error('Reading keyboard geometry must not initialize native views');
});

jest.mock('heroui-native/utils', () => ({ cn: jest.requireActual('tailwind-merge').twMerge }));

describe('computeKeyboardLift', () => {
  it('replaces the bottom inset with the default clearance as the keyboard rises', () => {
    expect(KEYBOARD_CLEARANCE_GAP).toBe(12);
    expect(computeKeyboardLift(0, 0, 34)).toBe(0);
    expect(computeKeyboardLift(-150, 0.5, 34)).toBe(139);
    expect(computeKeyboardLift(-300, 1, 34)).toBe(278);
  });

  it('adds missing clearance when the inset is smaller than the gap', () => {
    expect(computeKeyboardLift(-300, 1, 0)).toBe(312);
    expect(computeKeyboardLift(-300, 1, KEYBOARD_CLEARANCE_GAP)).toBe(300);
  });

  it('honors custom clearance including zero and never moves content downward', () => {
    expect(computeKeyboardLift(-300, 1, 34, 20)).toBe(286);
    expect(computeKeyboardLift(-300, 1, 34, 0)).toBe(266);
    expect(computeKeyboardLift(-10, 1, 34)).toBe(0);
  });
});
