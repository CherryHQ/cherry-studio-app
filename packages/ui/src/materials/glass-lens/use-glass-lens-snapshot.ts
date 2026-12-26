import { makeImageFromView, type SkImage } from '@shopify/react-native-skia';
import {
  type Component,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { ViewInstance } from 'react-native';

import { getGlassLensEffect } from './glass-lens-shader';

type SnapshotEntry = {
  image: SkImage;
  key: string | number | undefined;
};

/**
 * Lazily captures a Skia `SkImage` snapshot of a control only while `active` is true and
 * `enabled` allows GPU lenses. Disposes each replaced or released `SkImage` in an effect cleanup
 * after React commits the new render so an active `<ImageShader>` never references a disposed
 * texture. Never calls `setState` synchronously inside effects.
 */
export function useGlassLensSnapshot(
  targetRef: RefObject<ViewInstance | null>,
  {
    active,
    cacheKey,
    enabled,
    keepPrevious = true,
    retainWhenInactive = false,
  }: {
    active: boolean;
    cacheKey?: string | number;
    enabled: boolean;
    keepPrevious?: boolean;
    retainWhenInactive?: boolean;
  },
): SkImage | null {
  const shouldKeep = enabled && (retainWhenInactive || active);
  const shouldCapture = enabled && active;
  const [prevShouldKeep, setPrevShouldKeep] = useState(shouldKeep);
  const [entry, setEntry] = useState<SnapshotEntry | null>(null);
  const capturedKeyRef = useRef<{ hasKey: boolean; key: string | number | undefined }>({
    hasKey: false,
    key: undefined,
  });

  if (shouldKeep !== prevShouldKeep) {
    setPrevShouldKeep(shouldKeep);
    if (!shouldKeep) {
      setEntry(null);
    }
  }

  useLayoutEffect(() => {
    if (!shouldKeep) {
      capturedKeyRef.current = { hasKey: false, key: undefined };
      return;
    }

    if (!shouldCapture) {
      return;
    }

    if (capturedKeyRef.current.hasKey && capturedKeyRef.current.key === cacheKey) {
      return;
    }

    if (!targetRef.current || typeof makeImageFromView !== 'function' || !getGlassLensEffect()) {
      return;
    }

    let cancelled = false;
    let rafOuter = 0;
    let rafInner = 0;

    async function capture() {
      if (cancelled || !targetRef.current) return;
      try {
        // Resolving the native view can throw before Skia returns a promise.
        const nextImage = await makeImageFromView(
          targetRef as unknown as RefObject<Component<unknown, unknown> | null>,
        );
        if (!nextImage) return;
        if (cancelled) {
          nextImage.dispose();
          return;
        }
        capturedKeyRef.current = { hasKey: true, key: cacheKey };
        setEntry({ image: nextImage, key: cacheKey });
      } catch {
        // Retain the resting native surface if snapshot capture is unavailable.
      }
    }

    rafOuter = requestAnimationFrame(() => {
      rafInner = requestAnimationFrame(() => void capture());
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafOuter);
      cancelAnimationFrame(rafInner);
    };
  }, [cacheKey, shouldCapture, shouldKeep, targetRef]);

  useEffect(() => {
    const currentImage = entry?.image;
    return () => {
      currentImage?.dispose();
    };
  }, [entry]);

  if (!shouldKeep || !entry) {
    return null;
  }

  if (!keepPrevious && entry.key !== cacheKey) {
    return null;
  }

  return entry.image;
}
