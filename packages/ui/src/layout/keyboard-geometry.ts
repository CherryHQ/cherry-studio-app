export const KEYBOARD_CLEARANCE_GAP = 12;

/**
 * Keyboard height is negative while visible. As the keyboard rises, replace the
 * existing bottom inset with the requested gap and return a nonnegative lift.
 */
export function computeKeyboardLift(
  keyboardHeight: number,
  progress: number,
  bottomInset: number,
  gap?: number,
): number {
  'worklet';
  const clearance = gap ?? KEYBOARD_CLEARANCE_GAP;
  return Math.max(0, -keyboardHeight - progress * (bottomInset - clearance));
}
