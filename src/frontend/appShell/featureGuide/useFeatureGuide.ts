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

/** Manual replay and debug controller for Settings and development tools. */
export function useFeatureGuideController() {
  const context = use(FeatureGuideContext);
  return {
    dismissActiveGuide: useCallback(() => context?.dismissActiveGuide(), [context]),
    replayCoreTour: useCallback(() => context?.replayCoreTour(), [context]),
    resetAllGuides: useCallback(() => context?.resetAllGuides(), [context]),
    startGuide: useCallback((guideId: string) => context?.startGuide(guideId), [context]),
  };
}
