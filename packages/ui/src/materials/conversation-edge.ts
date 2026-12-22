import { createContext } from 'react';

import {
  LiquidBackdropHostView,
  LiquidGlassSurfaceView,
  liquidMaterialCapabilities,
  LiquidScrollEdgeEffectView,
} from '../../../../modules/liquid-material';
import { useLiquidBackdropId } from '../utils/liquid-backdrop-context';

export const ConversationEdgeContext = createContext<'glass' | 'system' | undefined>(undefined);

/** The dock can omit its solid floor only when a sibling host supplies the native material. */
export function useConversationEdge() {
  const backdropId = useLiquidBackdropId();
  if (!backdropId || !LiquidBackdropHostView) return;
  if (liquidMaterialCapabilities.supportsAndroidGpuMaterial && LiquidGlassSurfaceView) {
    return 'glass';
  }
  if (liquidMaterialCapabilities.supportsNativeScrollEdgeEffects && LiquidScrollEdgeEffectView) {
    return 'system';
  }
}
