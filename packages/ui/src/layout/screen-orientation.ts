import { Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export type ScreenOrientationPolicy = 'default' | 'allow-landscape';
export type ScreenOrientationOption = 'portrait_up' | 'default' | undefined;

const COMPACT_LANDSCAPE_MAX_HEIGHT = 500;
const TABLET_MIN_SHORT_EDGE = 600;
const DEFAULT_SIDE_OFFSET = 16;
const SAFE_SIDE_PADDING = 8;

type DeviceMetrics = {
  width: number;
  height: number;
  isPad?: boolean;
};

/**
 * Phones default to portrait unless a route explicitly allows system landscape rotation.
 * Tablets and unfolded displays (short edge >= 600pt, matching Android `values-sw600dp`) stay unrestricted.
 */
export function isPhonePortraitPolicyDevice({
  width,
  height,
  isPad = false,
}: DeviceMetrics): boolean {
  if (isPad) return false;
  return Math.min(width, height) < TABLET_MIN_SHORT_EDGE;
}

export function resolveScreenOrientation(
  policy: ScreenOrientationPolicy,
  device: DeviceMetrics,
): ScreenOrientationOption {
  if (!isPhonePortraitPolicyDevice(device)) return undefined;
  return policy === 'allow-landscape' ? 'default' : 'portrait_up';
}

export function useScreenOrientation(policy: ScreenOrientationPolicy): ScreenOrientationOption {
  const { width, height } = useWindowDimensions();
  const isPad = Platform.OS === 'ios' && Platform.isPad;
  return resolveScreenOrientation(policy, { width, height, isPad });
}

export function useLandscapeViewport() {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isLandscape = width > height;
  const isCompactLandscape = isLandscape && height < COMPACT_LANDSCAPE_MAX_HEIGHT;
  const leftOffset = Math.max(DEFAULT_SIDE_OFFSET, insets.left + SAFE_SIDE_PADDING);
  const rightOffset = Math.max(DEFAULT_SIDE_OFFSET, insets.right + SAFE_SIDE_PADDING);
  return { width, height, insets, isLandscape, isCompactLandscape, leftOffset, rightOffset };
}
