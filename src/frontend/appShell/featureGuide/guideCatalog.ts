import type { GuideDefinition } from '@/shared/featureGuide';

export const CORE_TOUR_GUIDE_ID = 'core.chat_basics';

/**
 * Declarative catalog of in-app tours and formal-release feature guides.
 *
 * When shipping a new formal release (e.g. `0.8.0`), append an entry with
 * `audience: 'upgraded-user'` and `minVersion: '0.8.0'`. Users upgrading across
 * multiple versions automatically receive all missed guides in chronological order,
 * with same-target spotlight steps deduplicated to the newest release.
 */
export const FEATURE_GUIDE_CATALOG: readonly GuideDefinition[] = [
  {
    id: CORE_TOUR_GUIDE_ID,
    mode: 'spotlight',
    audience: 'new-user',
    scope: 'chat',
    minVersion: '0.7.2',
    priority: 100,
    steps: [
      {
        id: 'core.chat_basics.model_selector',
        targetId: 'chat.model_selector',
        titleKey: 'featureGuide.tour.modelSelector.title',
        bodyKey: 'featureGuide.tour.modelSelector.body',
        shape: 'pill',
        placement: 'above',
      },
      {
        id: 'core.chat_basics.composer_plus',
        targetId: 'chat.composer_plus',
        titleKey: 'featureGuide.tour.composerPlus.title',
        bodyKey: 'featureGuide.tour.composerPlus.body',
        shape: 'circle',
        placement: 'above',
      },
      {
        id: 'core.chat_basics.agent_header',
        targetId: 'chat.agent_header',
        titleKey: 'featureGuide.tour.agentHeader.title',
        bodyKey: 'featureGuide.tour.agentHeader.body',
        shape: 'pill',
        placement: 'below',
      },
    ],
  },
];
