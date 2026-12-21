import { createContext } from 'react';

import type { GuideActionId, GuideScopeId } from '@/shared/featureGuide';

import type { GuideTargetRegistry } from './guideTargetRegistry';

export type FeatureGuideContextValue = {
  registry: GuideTargetRegistry;
  recordAction: (actionId: GuideActionId) => void;
  registerScope: (scope: GuideScopeId) => () => void;
  startGuide: (guideId: string) => void;
  replayCoreTour: () => void;
  dismissActiveGuide: () => void;
  resetAllGuides: () => void;
};

export const FeatureGuideContext = createContext<FeatureGuideContextValue | null>(null);
