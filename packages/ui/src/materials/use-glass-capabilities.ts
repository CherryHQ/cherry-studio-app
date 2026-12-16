import { liquidMaterialCapabilities } from '../../../../modules/liquid-material';
import { useLiveReducedTransparency } from '../transparency-preferences';
import { supportsLiquidGlass } from './glass-capability';

export type GlassCapabilities = {
  reducedTransparency: boolean;
  supportsAndroidGpuMaterial: boolean;
  supportsLiquidGlass: boolean;
};

/** Returns live platform glass capabilities and the system transparency setting. */
export function useGlassCapabilities(): GlassCapabilities {
  const reducedTransparency = useLiveReducedTransparency();

  return {
    reducedTransparency,
    supportsAndroidGpuMaterial: liquidMaterialCapabilities.supportsAndroidGpuMaterial,
    supportsLiquidGlass: supportsLiquidGlass(),
  };
}
