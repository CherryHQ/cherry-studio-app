import { isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';

export { isLiquidGlassAvailable };

export function supportsLiquidGlass(): boolean {
  return isLiquidGlassAvailable() && isGlassEffectAPIAvailable();
}
