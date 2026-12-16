export const IOS_EDGE_BACK_HIT_WIDTH = 32;
export const IOS_EDGE_BACK_ACTIVE_OFFSET = 10;
export const IOS_EDGE_BACK_FAIL_OFFSET_Y = 15;
export const IOS_EDGE_BACK_COMMIT_RATIO = 0.32;
export const IOS_EDGE_BACK_COMPACT_COMMIT_RATIO = 0.25;
export const IOS_EDGE_BACK_COMPACT_COMMIT_MAX_PX = 96;
export const IOS_EDGE_BACK_COMMIT_VELOCITY = 500;
export const IOS_EDGE_BACK_MIN_VELOCITY_DISTANCE = 24;
export const IOS_EDGE_BACK_UNDERLAY_PARALLAX = 0.25;
export const IOS_EDGE_BACK_MAX_SCRIM_OPACITY = 0.12;
export const IOS_EDGE_BACK_PEEK_MAX_OFFSET = 48;

export function shouldCommitEdgeBack(
  directionalTranslation: number,
  directionalVelocity: number,
  screenWidth: number,
  revealsUnderlay: boolean,
): boolean {
  'worklet';
  const safeWidth = Math.max(1, screenWidth);
  const distanceThreshold = revealsUnderlay
    ? safeWidth * IOS_EDGE_BACK_COMMIT_RATIO
    : Math.min(IOS_EDGE_BACK_COMPACT_COMMIT_MAX_PX, safeWidth * IOS_EDGE_BACK_COMPACT_COMMIT_RATIO);
  if (directionalTranslation >= distanceThreshold) {
    return true;
  }
  return (
    directionalVelocity >= IOS_EDGE_BACK_COMMIT_VELOCITY &&
    directionalTranslation >= IOS_EDGE_BACK_MIN_VELOCITY_DISTANCE
  );
}

export function resolveEdgeBackVisualOffset(
  directionalTranslation: number,
  screenWidth: number,
  revealsUnderlay: boolean,
): number {
  'worklet';
  const clamped = Math.max(0, directionalTranslation);
  if (revealsUnderlay) {
    return Math.min(Math.max(1, screenWidth), clamped);
  }
  return (
    IOS_EDGE_BACK_PEEK_MAX_OFFSET * (1 - Math.exp(-clamped / (IOS_EDGE_BACK_PEEK_MAX_OFFSET * 2)))
  );
}
