import { use, useCallback } from 'react';

import type { GuideActionId } from '@/shared/featureGuide';

import { FeatureGuideContext } from './FeatureGuideContext';

/** Returns a stable callback that records an organic action and invalidates matching guides. */
export function useRecordGuideAction(): (actionId: GuideActionId) => void {
  const context = use(FeatureGuideContext);
  return useCallback(
    (actionId: GuideActionId) => {
      context?.recordAction(actionId);
    },
    [context],
  );
}
