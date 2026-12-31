import type { TextKey } from '@/frontend/i18n';
import type { GuideDefinition } from '@/shared/featureGuide';

const CORE_TOUR_GUIDE_ID = 'core.chat_basics';

/**
 * Declarative catalog of in-app tours and formal-release feature guides.
 *
 * When shipping a new formal release (e.g. `0.8.0`), append an entry with
 * `audience: 'upgraded-user'` and `minVersion: '0.8.0'`. Users upgrading across
 * multiple versions automatically receive all missed guides in chronological order,
 * with same-target spotlight steps deduplicated to the newest release.
 */
export const FEATURE_GUIDE_CATALOG = [
  {
    id: CORE_TOUR_GUIDE_ID,
    mode: 'spotlight',
    audience: 'new-user',
    scope: 'chat',
    minVersion: '0.7.2',
    priority: 100,
    steps: [
      {
        id: 'core.chat_basics.agent_header',
        targetId: 'chat.agent_header',
        titleKey: 'featureGuide.tour.agentHeader.title',
        bodyKey: 'featureGuide.tour.agentHeader.body',
        shape: 'rounded',
        padding: 'wide',
        placement: 'below',
      },
      {
        id: 'core.chat_basics.composer_plus',
        targetId: 'chat.composer_plus',
        titleKey: 'featureGuide.tour.composerPlus.title',
        bodyKey: 'featureGuide.tour.composerPlus.body',
        shape: 'circle',
        padding: 'default',
        placement: 'above',
      },
      {
        id: 'core.chat_basics.more_tab',
        targetId: 'nav.dock_more',
        titleKey: 'featureGuide.tour.moreTab.title',
        bodyKey: 'featureGuide.tour.moreTab.body',
        shape: 'pill',
        padding: 'none',
        placement: 'above',
      },
    ],
  },
] as const satisfies readonly (GuideDefinition & {
  steps: readonly (GuideDefinition['steps'][number] & { titleKey: TextKey; bodyKey: TextKey })[];
})[];
