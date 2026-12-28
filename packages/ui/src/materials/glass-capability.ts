import { isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';

export function supportsLiquidGlass(): boolean {
  return isLiquidGlassAvailable() && isGlassEffectAPIAvailable();
}
