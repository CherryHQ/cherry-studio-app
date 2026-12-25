import { createContext, type PropsWithChildren, use, useCallback, useEffect, useId } from 'react';

import { requestLiquidBackdropRescan } from '../../../../../modules/liquid-material';

/**
 * Backdrop ID available to sibling overlays (`ProgressiveBlur`, `EdgeContainer`, and Android
 * `Surface`) positioned above `ProgressiveBlur.Target`. Cleared inside `ProgressiveBlur.Target`
 * so descendants never try to sample the host's own `RenderNode` while it is being recorded.
 */
const LiquidOverlayBackdropContext = createContext<string | undefined>(undefined);

/**
 * Tracks whether a component sits inside `ProgressiveBlur.Target` so even `backdropSampling="active"`
 * never samples its own host `RenderNode`.
 */
const LiquidInsideTargetContext = createContext<boolean>(false);

/**
 * Scope ID preserved inside `ProgressiveBlur.Target` so deeply nested scroll content (such as
 * `ChatTranscript`) can notify the enclosing iOS host to re-scan for a newly mounted `UIScrollView`.
 */
const LiquidScopeBackdropContext = createContext<string | undefined>(undefined);

export type LiquidBackdropScopeProps = PropsWithChildren<{
  /** Optional explicit identifier; defaults to a stable React `useId()`. */
  backdropId?: string;
}>;

/**
 * Shares a single native backdrop identifier across a scrolling `ProgressiveBlur.Target` and
 * sibling `ProgressiveBlur`, `ProgressiveBlur.EdgeContainer`, and Android `Surface` overlays.
 */
export function LiquidBackdropScope({ backdropId, children }: LiquidBackdropScopeProps) {
  const generatedId = useId();
  const resolvedId = backdropId ?? generatedId;
  return (
    <LiquidScopeBackdropContext value={resolvedId}>
      <LiquidOverlayBackdropContext value={resolvedId}>{children}</LiquidOverlayBackdropContext>
    </LiquidScopeBackdropContext>
  );
}

/**
 * Clears overlay sampling context for children mounted *inside* `ProgressiveBlur.Target`,
 * structurally preventing self-sampling recursion on Android `RenderNode` hosts.
 */
export function LiquidBackdropTargetBoundary({ backdropId, children }: LiquidBackdropScopeProps) {
  const scopeId = use(LiquidScopeBackdropContext);
  return (
    <LiquidScopeBackdropContext value={backdropId ?? scopeId}>
      <LiquidInsideTargetContext value={true}>
        <LiquidOverlayBackdropContext value={undefined}>{children}</LiquidOverlayBackdropContext>
      </LiquidInsideTargetContext>
    </LiquidScopeBackdropContext>
  );
}

/** A separate native window is outside the recorded subtree even when its trigger is inside it. */
export function LiquidBackdropWindowBoundary({ children }: PropsWithChildren) {
  const backdropId = use(LiquidScopeBackdropContext);
  return (
    <LiquidInsideTargetContext value={false}>
      <LiquidOverlayBackdropContext value={backdropId}>{children}</LiquidOverlayBackdropContext>
    </LiquidInsideTargetContext>
  );
}

/** Returns true when mounted inside `ProgressiveBlur.Target` (guards against self-sampling). */
export function useIsInsideLiquidBackdropTarget(): boolean {
  return use(LiquidInsideTargetContext);
}

/** Returns the enclosing overlay backdrop ID (undefined inside `ProgressiveBlur.Target`). */
export function useLiquidBackdropId(): string | undefined {
  return use(LiquidOverlayBackdropContext);
}

/** Returns the enclosing scope backdrop ID (available both outside and inside `Target`). */
export function useLiquidScopeBackdropId(): string | undefined {
  return use(LiquidScopeBackdropContext);
}

/**
 * Returns a stable callback that prompts the enclosing iOS `LiquidBackdropHostView` to re-scan
 * for a newly mounted vertical `UIScrollView` (e.g. when a chat transitions from empty to loaded).
 * When `syncKey` is provided, automatically triggers a re-scan whenever `syncKey` changes.
 */
export function useProgressiveBlurRescan(syncKey?: string | number): () => void {
  const backdropId = use(LiquidScopeBackdropContext);
  const rescan = useCallback(() => {
    if (backdropId) {
      requestLiquidBackdropRescan(backdropId);
    }
  }, [backdropId]);

  useEffect(() => {
    if (syncKey !== undefined) {
      rescan();
    }
  }, [rescan, syncKey]);

  return rescan;
}
