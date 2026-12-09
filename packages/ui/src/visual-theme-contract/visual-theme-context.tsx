import { createContext, type PropsWithChildren, use, useEffect, useMemo, useState } from 'react';

import type { VisualThemePack } from './visual-theme-contract.types';

const VisualThemeContext = createContext<VisualThemePack | null>(null);
const VisualThemePausedContext = createContext<boolean>(false);
const VisualThemePauseControlContext = createContext<Readonly<{
  acquire: () => () => void;
}> | null>(null);

export type VisualThemeProviderProps = PropsWithChildren<{
  /** Active material theme pack. `'default'` or `undefined` resolves to zero-overhead `null`. */
  pack?: VisualThemePack | null;
  /** Coupled accessibility guardrail: Reduce Motion forces fallback to `'default'` (`null`). */
  reducedMotion?: boolean;
}>;

/**
 * Provides an optional GPU material theme pack to CherryUI focal surface slots without coupling
 * base UI components to Skia or concrete theme implementations.
 */
export function VisualThemeProvider({
  children,
  pack = null,
  reducedMotion = false,
}: VisualThemeProviderProps) {
  const effectivePack = reducedMotion || !pack || pack.id === 'default' ? null : pack;
  const [ambientPauseCount, setAmbientPauseCount] = useState(0);

  const pauseControl = useMemo(
    () => ({
      acquire: () => {
        setAmbientPauseCount((count) => count + 1);
        let released = false;
        return () => {
          if (released) return;
          released = true;
          setAmbientPauseCount((count) => Math.max(0, count - 1));
        };
      },
    }),
    [],
  );

  return (
    <VisualThemePauseControlContext value={pauseControl}>
      <VisualThemePausedContext value={ambientPauseCount > 0}>
        <VisualThemeContext value={effectivePack}>{children}</VisualThemeContext>
      </VisualThemePausedContext>
    </VisualThemePauseControlContext>
  );
}

/** Scopes activity pausing (e.g. unfocused route) down a subtree without changing the theme pack. */
export function VisualThemeActivityProvider({
  children,
  paused,
}: PropsWithChildren<{ paused: boolean }>) {
  const parentPaused = use(VisualThemePausedContext);
  return (
    <VisualThemePausedContext value={parentPaused || paused}>{children}</VisualThemePausedContext>
  );
}

/** Returns the active non-default visual theme pack, or `null` for the base default theme. */
export function useVisualThemePack(): VisualThemePack | null {
  return use(VisualThemeContext);
}

/** Returns whether ambient theme decorations should currently pause for occlusion or route blur. */
export function useVisualThemePaused(): boolean {
  return use(VisualThemePausedContext);
}

/** Ref-counted global pause handle used by opaque full-screen overlays to freeze background shaders. */
export function useVisualThemeAmbientPause(active = true): void {
  const control = use(VisualThemePauseControlContext);

  useEffect(() => {
    if (!active || !control) return;
    return control.acquire();
  }, [active, control]);
}
