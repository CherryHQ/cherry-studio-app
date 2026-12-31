import { Dimensions, type ModalProps, Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useSystemBarSide } from './system-bar';

export type ScreenOrientationPolicy = 'default' | 'allow-landscape';
export type ScreenOrientationOption = 'portrait_up' | 'default' | undefined;
export type ModalOrientationMode = 'portrait-only-on-phone' | 'follow-current-on-phone';

const COMPACT_LANDSCAPE_MAX_HEIGHT = 500;
const TABLET_MIN_SHORT_EDGE = 600;
const DEFAULT_SIDE_OFFSET = 16;
const SAFE_SIDE_PADDING = 8;

const ALL_MODAL_ORIENTATIONS: NonNullable<ModalProps['supportedOrientations']> = [
  'portrait',
  'portrait-upside-down',
  'landscape-left',
  'landscape-right',
];
const PORTRAIT_MODAL_ORIENTATIONS: NonNullable<ModalProps['supportedOrientations']> = ['portrait'];
const LANDSCAPE_MODAL_ORIENTATIONS: NonNullable<ModalProps['supportedOrientations']> = [
  'landscape-left',
  'landscape-right',
];

type DeviceMetrics = {
  width: number;
  height: number;
  isPad?: boolean;
  platform?: string;
};

type ModalOrientationMetrics = {
  screenWidth: number;
  screenHeight: number;
  windowWidth: number;
  windowHeight: number;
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
  if (!isPhonePortraitPolicyDevice(device)) {
    // Android `Screen.kt` early-returns on `null`, leaving any prior `PORTRAIT` lock active.
    // Passing `'default'` explicitly maps to `SCREEN_ORIENTATION_UNSPECIFIED`.
    return device.platform === 'android' ? 'default' : undefined;
  }
  return policy === 'allow-landscape' ? 'default' : 'portrait_up';
}

export function useScreenOrientation(policy: ScreenOrientationPolicy): ScreenOrientationOption {
  const window = useWindowDimensions();
  const systemBarSide = useSystemBarSide();
  const isPad = Platform.OS === 'ios' && Platform.isPad;
  const screen = Platform.OS === 'android' ? Dimensions.get('screen') : null;
  const metrics = screen && screen.width > 0 && screen.height > 0 ? screen : window;
  // The outer display is phone-sized but its vertical bar follows the camera in landscape.
  if (systemBarSide === 'left' || systemBarSide === 'right') return 'default';
  return resolveScreenOrientation(policy, {
    width: metrics.width,
    height: metrics.height,
    isPad,
    platform: Platform.OS,
  });
}

export function resolveModalSupportedOrientations(
  mode: ModalOrientationMode,
  { screenWidth, screenHeight, windowWidth, windowHeight, isPad = false }: ModalOrientationMetrics,
): NonNullable<ModalProps['supportedOrientations']> {
  if (!isPhonePortraitPolicyDevice({ width: screenWidth, height: screenHeight, isPad })) {
    return ALL_MODAL_ORIENTATIONS;
  }
  if (mode === 'follow-current-on-phone' && windowWidth > windowHeight) {
    return LANDSCAPE_MODAL_ORIENTATIONS;
  }
  return PORTRAIT_MODAL_ORIENTATIONS;
}

export function useModalSupportedOrientations(
  mode: ModalOrientationMode,
): NonNullable<ModalProps['supportedOrientations']> {
  const window = useWindowDimensions();
  const systemBarSide = useSystemBarSide();
  const isPad = Platform.OS === 'ios' && Platform.isPad;
  const screen = Platform.OS === 'android' ? Dimensions.get('screen') : null;
  const device = screen && screen.width > 0 && screen.height > 0 ? screen : window;
  if (systemBarSide === 'left' || systemBarSide === 'right') return ALL_MODAL_ORIENTATIONS;
  return resolveModalSupportedOrientations(mode, {
    screenWidth: device.width,
    screenHeight: device.height,
    windowWidth: window.width,
    windowHeight: window.height,
    isPad,
  });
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
