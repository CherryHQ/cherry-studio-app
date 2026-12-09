import { useLiveReducedMotion } from '@cherrystudio/ui/motion-preferences';
import { VisualThemeProvider } from '@cherrystudio/ui/shell';
import {
  prewarmVisualThemePack,
  resolveVisualThemePack,
} from '@cherrystudio/ui/visual-theme-packs';
import { type PropsWithChildren, useEffect } from 'react';

import { usePreference } from '@/frontend/data/hooks';

/**
 * Connects the persisted `ui.visual_theme` preference and live system Reduce Motion state to the
 * decoupled CherryUI VisualThemeProvider. Under `'default'` or active Reduce Motion, resolves to
 * zero-overhead `null` and skips all shader precompilation.
 */
export function VisualThemeBridge({ children }: PropsWithChildren) {
  const [visualThemeId] = usePreference('ui.visual_theme');
  const reducedMotion = useLiveReducedMotion();
  const effectivePack =
    reducedMotion || visualThemeId === 'default' ? null : resolveVisualThemePack(visualThemeId);

  useEffect(() => {
    if (!effectivePack) return;
    return prewarmVisualThemePack(effectivePack.id);
  }, [effectivePack]);

  return (
    <VisualThemeProvider pack={effectivePack} reducedMotion={reducedMotion}>
      {children}
    </VisualThemeProvider>
  );
}
