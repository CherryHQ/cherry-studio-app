import type { GuideAnchorRect, GuideTargetMeasure } from '@cherrystudio/ui/components';

import type { GuideTargetId } from '@/shared/featureGuide';

export type RegisteredGuideTarget = {
  measure: GuideTargetMeasure;
};

export type GuideTargetRegistry = {
  register: (targetId: GuideTargetId, entry: RegisteredGuideTarget) => () => void;
  has: (targetId: GuideTargetId) => boolean;
  measure: (targetId: GuideTargetId) => Promise<GuideAnchorRect | null>;
  subscribe: (listener: () => void) => () => void;
};

/**
 * Non-reactive registry of mounted guide targets. Storing refs outside React state ensures
 * mounting/unmounting controls across screens causes zero provider re-renders.
 */
export function createGuideTargetRegistry(): GuideTargetRegistry {
  const entries = new Map<GuideTargetId, RegisteredGuideTarget>();
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of [...listeners]) listener();
  };

  return {
    register(targetId, entry) {
      entries.set(targetId, entry);
      notify();
      return () => {
        if (entries.get(targetId) === entry) {
          entries.delete(targetId);
          notify();
        }
      };
    },
    has(targetId) {
      return entries.has(targetId);
    },
    async measure(targetId) {
      const entry = entries.get(targetId);
      if (!entry) return null;
      return entry.measure();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
