import { use, useEffect } from 'react';

import type { GuideScopeId } from '@/shared/featureGuide';

import { FeatureGuideContext } from './FeatureGuideContext';

/** Declares a screen scope active while focused so scoped guides can trigger when visited. */
export function useGuideScope(scope: GuideScopeId, active = true): void {
  const context = use(FeatureGuideContext);
  useEffect(() => {
    if (!context || !active) return;
    return context.registerScope(scope);
  }, [active, context, scope]);
}
