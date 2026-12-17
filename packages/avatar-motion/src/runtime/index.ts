export {
  acquireAvatarAtlasImage,
  extractAvatarAssets,
  purgeAvatarMotionCache,
  resolveCachedAvatarPoster,
  type ExtractedAvatarAssets,
} from './atlasCache';
export {
  MotionAvatarView,
  type MotionAvatarFrameStyle,
  type MotionAvatarViewProps,
} from './MotionAvatarView';
export {
  AVATAR_BLINK_DURATION_SEC,
  AVATAR_BREATH_PERIOD_SEC,
  AVATAR_TAP_DURATION_SEC,
  CELL_ROLE_INDEX,
  PRESET_ENERGY,
  STATE_CODE,
  computeAvatarMotionFrame,
  encodeAvatarState,
  encodeMotionPresetEnergy,
  type MotionTransformFrame,
} from './motionMath';
