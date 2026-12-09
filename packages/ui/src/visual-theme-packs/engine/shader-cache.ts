import { Skia, type SkRuntimeEffect } from '@shopify/react-native-skia';

const shaderCache = new Map<string, SkRuntimeEffect | null>();

/** Compiles and caches an SkSL RuntimeEffect once per shader id, failing gracefully to null. */
export function getCompiledShader(id: string, sksl: string): SkRuntimeEffect | null {
  if (shaderCache.has(id)) return shaderCache.get(id) ?? null;

  try {
    const effect = Skia.RuntimeEffect.Make(sksl);
    shaderCache.set(id, effect ?? null);
    return effect ?? null;
  } catch {
    shaderCache.set(id, null);
    return null;
  }
}

/** Returns true once every shader id in the batch has been compiled or attempted. */
export function areVisualThemeShadersCached(ids: readonly string[]): boolean {
  return ids.every((id) => shaderCache.has(id));
}

/** Pre-compiles shader programs on an idle slice to eliminate first-frame PSO stutter. */
export function prewarmVisualThemeShaders(
  shaders: readonly (readonly [id: string, sksl: string])[],
  onComplete?: () => void,
): () => void {
  let cancelled = false;
  const task = () => {
    if (cancelled) return;
    for (const [id, sksl] of shaders) {
      getCompiledShader(id, sksl);
    }
    if (!cancelled) onComplete?.();
  };

  const idleGlobal = globalThis as {
    cancelIdleCallback?: (handle: unknown) => void;
    requestIdleCallback?: (cb: () => void) => unknown;
  };
  if (typeof idleGlobal.requestIdleCallback === 'function') {
    const handle = idleGlobal.requestIdleCallback(task);
    return () => {
      cancelled = true;
      idleGlobal.cancelIdleCallback?.(handle);
    };
  }
  const timer = setTimeout(task, 0);
  return () => {
    cancelled = true;
    clearTimeout(timer);
  };
}

export function clearShaderCacheForTests(): void {
  shaderCache.clear();
}
