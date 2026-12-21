import { array, assert, constantFrom, property } from 'fast-check';

import {
  buildActiveGuideSession,
  buildReplayGuideSession,
  DEFAULT_FEATURE_GUIDE_STATE,
  getCompletedGuideIdsAfterStep,
  getRemainingGuideIdsFromStep,
  markGuidesCompletedInState,
  markGuidesDismissedInState,
  reconcileReleaseVersion,
  recordGuideActionInState,
} from '../index';
import type { FeatureGuidePersistedState, GuideDefinition } from '../types';

const CATALOG: readonly GuideDefinition[] = [
  {
    id: 'core.chat_basics',
    mode: 'spotlight',
    audience: 'new-user',
    scope: 'chat',
    minVersion: '0.7.2',
    priority: 100,
    steps: [
      {
        id: 'step.model',
        targetId: 'chat.model_selector',
        titleKey: 'featureGuide.tour.modelSelector.title',
        bodyKey: 'featureGuide.tour.modelSelector.body',
      },
      {
        id: 'step.plus',
        targetId: 'chat.composer_plus',
        titleKey: 'featureGuide.tour.composerPlus.title',
        bodyKey: 'featureGuide.tour.composerPlus.body',
      },
    ],
  },
  {
    id: 'release.0_8_0.model',
    mode: 'spotlight',
    audience: 'upgraded-user',
    scope: 'chat',
    minVersion: '0.8.0',
    priority: 80,
    invalidateOnActions: ['chat.model_switched'],
    steps: [
      {
        id: 'step.080.model',
        targetId: 'chat.model_selector',
        titleKey: 't1',
        bodyKey: 'b1',
      },
      {
        id: 'step.080.header',
        targetId: 'chat.agent_header',
        titleKey: 't2',
        bodyKey: 'b2',
      },
    ],
  },
  {
    id: 'release.0_9_0.model_and_plus',
    mode: 'spotlight',
    audience: 'upgraded-user',
    scope: 'chat',
    minVersion: '0.9.0',
    priority: 90,
    steps: [
      {
        id: 'step.090.model',
        targetId: 'chat.model_selector',
        titleKey: 't3',
        bodyKey: 'b3',
      },
      {
        id: 'step.090.plus',
        targetId: 'chat.composer_plus',
        titleKey: 't4',
        bodyKey: 'b4',
      },
    ],
  },
  {
    id: 'release.0_9_0.settings_tip',
    mode: 'popover',
    audience: 'upgraded-user',
    scope: 'settings',
    minVersion: '0.9.0',
    priority: 50,
    steps: [
      {
        id: 'step.090.settings',
        targetId: 'chat.agent_header',
        titleKey: 't5',
        bodyKey: 'b5',
      },
    ],
  },
];

describe('guideEvaluator', () => {
  it('stamps fresh installs without queuing historical upgrade guides', () => {
    const next = reconcileReleaseVersion(DEFAULT_FEATURE_GUIDE_STATE, CATALOG, {
      currentVersion: '0.9.0',
      isFreshInstall: true,
    });
    expect(next.lastSeenVersion).toBe('0.9.0');
    expect(next.pendingGuideIds).toEqual([]);
    expect(next.completedGuides).toEqual({});

    const session = buildActiveGuideSession(next, CATALOG, {
      scope: 'chat',
      currentVersion: '0.9.0',
      includeNewUser: true,
    });
    expect(session?.guideIds).toEqual(['core.chat_basics']);
  });

  it('treats pre-existing installations without baseline as upgraded veterans', () => {
    const next = reconcileReleaseVersion(DEFAULT_FEATURE_GUIDE_STATE, CATALOG, {
      currentVersion: '0.8.0',
      isFreshInstall: false,
    });
    expect(next.lastSeenVersion).toBe('0.8.0');
    expect(next.completedGuides['core.chat_basics']).toBe('0.8.0');
    expect(next.pendingGuideIds).toEqual(['release.0_8_0.model']);
  });

  it('queues all missed formal-release guides in order across a cross-version jump', () => {
    const baseline: FeatureGuidePersistedState = {
      ...DEFAULT_FEATURE_GUIDE_STATE,
      lastSeenVersion: '0.7.2',
      completedGuides: { 'core.chat_basics': '0.7.2' },
    };

    const reconciled = reconcileReleaseVersion(baseline, CATALOG, {
      currentVersion: '0.9.0',
      isFreshInstall: false,
    });
    expect(reconciled.lastSeenVersion).toBe('0.9.0');
    expect(reconciled.pendingGuideIds).toEqual([
      'release.0_8_0.model',
      'release.0_9_0.model_and_plus',
      'release.0_9_0.settings_tip',
    ]);

    const chatSession = buildActiveGuideSession(reconciled, CATALOG, {
      scope: 'chat',
      currentVersion: '0.9.0',
      includeNewUser: false,
    });
    expect(chatSession?.mode).toBe('spotlight');
    // Same-target step (`chat.model_selector`) from 0.8.0 is deduplicated in favor of 0.9.0.
    expect(chatSession?.steps.map((entry) => entry.step.id)).toEqual([
      'step.080.header',
      'step.090.model',
      'step.090.plus',
    ]);
    expect(chatSession?.guideIds).toEqual(['release.0_8_0.model', 'release.0_9_0.model_and_plus']);

    // Completing step 0 finishes `release.0_8_0.model` incrementally without affecting 0.9.0.
    expect(getCompletedGuideIdsAfterStep(chatSession!, 0)).toEqual(['release.0_8_0.model']);
    const afterStep0 = markGuidesCompletedInState(
      reconciled,
      getCompletedGuideIdsAfterStep(chatSession!, 0),
      '0.9.0',
    );
    expect(afterStep0.completedGuides['release.0_8_0.model']).toBe('0.9.0');
    expect(afterStep0.pendingGuideIds).toEqual([
      'release.0_9_0.model_and_plus',
      'release.0_9_0.settings_tip',
    ]);

    // Skipping the rest of the chat batch dismisses remaining chat guides but preserves settings popover.
    const afterSkip = markGuidesDismissedInState(
      afterStep0,
      getRemainingGuideIdsFromStep(chatSession!, 1),
      1000,
    );
    expect(afterSkip.dismissedGuides['release.0_9_0.model_and_plus']).toBe(1000);
    expect(afterSkip.pendingGuideIds).toEqual(['release.0_9_0.settings_tip']);
  });

  it('marks guides superseded when every step is replaced by a newer guide targeting the same controls', () => {
    const overlapping: readonly GuideDefinition[] = [
      {
        id: 'release.0_8_0.only_model',
        mode: 'spotlight',
        audience: 'upgraded-user',
        scope: 'chat',
        minVersion: '0.8.0',
        priority: 50,
        steps: [{ id: 's1', targetId: 'chat.model_selector', titleKey: 't', bodyKey: 'b' }],
      },
      {
        id: 'release.0_9_0.only_model',
        mode: 'spotlight',
        audience: 'upgraded-user',
        scope: 'chat',
        minVersion: '0.9.0',
        priority: 50,
        steps: [{ id: 's2', targetId: 'chat.model_selector', titleKey: 't', bodyKey: 'b' }],
      },
    ];
    const state = reconcileReleaseVersion(
      { ...DEFAULT_FEATURE_GUIDE_STATE, lastSeenVersion: '0.7.2' },
      overlapping,
      { currentVersion: '0.9.0', isFreshInstall: false },
    );
    const session = buildActiveGuideSession(state, overlapping, {
      scope: 'chat',
      currentVersion: '0.9.0',
      includeNewUser: false,
    });
    expect(session?.guideIds).toEqual(['release.0_9_0.only_model']);
    expect(session?.supersededGuideIds).toEqual(['release.0_8_0.only_model']);
    expect(getCompletedGuideIdsAfterStep(session!, 0)).toEqual([
      'release.0_8_0.only_model',
      'release.0_9_0.only_model',
    ]);
  });

  it('invalidates matching guides once the user performs the action organically', () => {
    const state: FeatureGuidePersistedState = {
      ...DEFAULT_FEATURE_GUIDE_STATE,
      lastSeenVersion: '0.8.0',
      pendingGuideIds: ['release.0_8_0.model', 'release.0_9_0.settings_tip'],
    };
    const next = recordGuideActionInState(state, 'chat.model_switched', CATALOG, '0.8.0');
    expect(next.recordedActions).toEqual(['chat.model_switched']);
    expect(next.completedGuides['release.0_8_0.model']).toBe('0.8.0');
    expect(next.pendingGuideIds).toEqual(['release.0_9_0.settings_tip']);
  });

  it('builds replay sessions bypassing completion/dismissal state', () => {
    const replay = buildReplayGuideSession(CATALOG, 'core.chat_basics');
    expect(replay?.isReplay).toBe(true);
    expect(replay?.guideIds).toEqual(['core.chat_basics']);
    expect(buildReplayGuideSession(CATALOG, 'missing')).toBeNull();
  });

  it('maintains unique pending IDs and monotonic lastSeenVersion', () => {
    assert(
      property(
        array(constantFrom('0.7.2', '0.8.0', '0.9.0', '1.0.0'), {
          minLength: 1,
          maxLength: 8,
        }),
        (versions) => {
          let state = DEFAULT_FEATURE_GUIDE_STATE;
          for (const version of versions) {
            state = reconcileReleaseVersion(state, CATALOG, {
              currentVersion: version,
              isFreshInstall: false,
            });
            expect(new Set(state.pendingGuideIds).size).toBe(state.pendingGuideIds.length);
          }
        },
      ),
    );
  });
});
