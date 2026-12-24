import { Platform } from 'react-native';

import { liquidMaterialCapabilities } from '../../../../modules/liquid-material';
import { useLiveReducedTransparency } from '../transparency-preferences';
import { supportsLiquidGlass } from './glass-capability';

export type GlassCapabilities = {
  /** True when live translucent glass effects are supported and not suppressed on iOS. */
  canUseGlassMaterial: boolean;
  /** True when iOS Reduce Transparency is enabled; always `false` on Android/Web. */
  reducedTransparency: boolean;
  /** Hardware/OS flag: true when Android API 31+ GPU RenderNode + RenderEffect backdrop is supported. */
  supportsAndroidGpuMaterial: boolean;
  /** Hardware/OS flag: true when iOS 26+ Liquid Glass and expo-glass-effect are available. */
  supportsLiquidGlass: boolean;
};

/**
 * Returns hardware/OS glass capability flags, the live iOS Reduce Transparency preference,
 * and `canUseGlassMaterial` combining both. Note: `Surface` owns final fallback selection per frame.
 */
export function useGlassCapabilities(): GlassCapabilities {
  const reducedTransparency = useLiveReducedTransparency();
  const hasLiquidGlass = Platform.OS === 'ios' && supportsLiquidGlass();
  const hasAndroidGpuMaterial = liquidMaterialCapabilities.supportsAndroidGpuMaterial;

  return {
    canUseGlassMaterial: !reducedTransparency && (hasLiquidGlass || hasAndroidGpuMaterial),
    reducedTransparency,
    supportsAndroidGpuMaterial: hasAndroidGpuMaterial,
    supportsLiquidGlass: hasLiquidGlass,
  };
}

/** Only native iOS glass needs the matching chrome and opacity treatment. */
export function useNativeLiquidGlass(): boolean {
  const glass = useGlassCapabilities();
  return glass.supportsLiquidGlass && glass.canUseGlassMaterial;
}
