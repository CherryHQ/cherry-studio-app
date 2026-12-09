import { useEffect, useState } from 'react';

import type { VisualThemeId, VisualThemePack } from '../visual-theme-contract';
import {
  areKineticStardustShadersCached,
  kineticStardustVisualThemePack,
  prewarmKineticStardustShaders,
} from './packs/kinetic-stardust/kinetic-stardust-pack';
import {
  areLiquidMercuryShadersCached,
  liquidMercuryVisualThemePack,
  prewarmLiquidMercuryShaders,
} from './packs/liquid-mercury/liquid-mercury-pack';
import {
  areLivingLightShadersCached,
  livingLightVisualThemePack,
  prewarmLivingLightShaders,
} from './packs/living-light/living-light-pack';
import {
  areSolarAmberShadersCached,
  prewarmSolarAmberShaders,
  solarAmberVisualThemePack,
} from './packs/solar-amber/solar-amber-pack';

export const BUILTIN_VISUAL_THEME_IDS = [
  'default',
  'living-light',
  'liquid-mercury',
  'kinetic-stardust',
  'solar-amber',
] as const;

export type BuiltinVisualThemeId = (typeof BUILTIN_VISUAL_THEME_IDS)[number];

type PackRegistration = Readonly<{
  areShadersCached: () => boolean;
  pack: VisualThemePack;
  prewarm: (onComplete?: () => void) => () => void;
}>;

const PACK_REGISTRY: Readonly<Record<string, PackRegistration>> = {
  'kinetic-stardust': {
    areShadersCached: areKineticStardustShadersCached,
    pack: kineticStardustVisualThemePack,
    prewarm: prewarmKineticStardustShaders,
  },
  'liquid-mercury': {
    areShadersCached: areLiquidMercuryShadersCached,
    pack: liquidMercuryVisualThemePack,
    prewarm: prewarmLiquidMercuryShaders,
  },
  'living-light': {
    areShadersCached: areLivingLightShadersCached,
    pack: livingLightVisualThemePack,
    prewarm: prewarmLivingLightShaders,
  },
  'solar-amber': {
    areShadersCached: areSolarAmberShadersCached,
    pack: solarAmberVisualThemePack,
    prewarm: prewarmSolarAmberShaders,
  },
};

/** Resolves an active non-default GPU visual theme pack, returning `null` for `'default'`. */
export function resolveVisualThemePack(id: VisualThemeId): VisualThemePack | null {
  return PACK_REGISTRY[id]?.pack ?? null;
}

/** Returns true when a theme pack requires no compilation or all its shaders are already cached. */
export function isVisualThemePackReady(id: VisualThemeId): boolean {
  const entry = PACK_REGISTRY[id];
  return entry ? entry.areShadersCached() : true;
}

/** Lazily compiles and caches shaders only for the chosen non-default pack. */
export function prewarmVisualThemePack(id: VisualThemeId, onComplete?: () => void): () => void {
  const entry = PACK_REGISTRY[id];
  if (entry) {
    return entry.prewarm(onComplete);
  }
  onComplete?.();
  return () => {};
}

/**
 * Returns the pack once its GPU shaders are cached on an idle slice, falling back to `null` on
 * first-ever visit so route transitions never stutter during synchronous `RuntimeEffect.Make`.
 */
export function usePreparedVisualThemePack(id: VisualThemeId): VisualThemePack | null {
  const pack = resolveVisualThemePack(id);
  const [, setVersion] = useState(0);
  const ready = !pack || isVisualThemePackReady(id);

  useEffect(() => {
    if (!pack || isVisualThemePackReady(id)) return;
    return prewarmVisualThemePack(id, () => setVersion((count) => count + 1));
  }, [id, pack]);

  if (!pack || !ready) return null;
  return pack;
}
