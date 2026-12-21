import { OverlayNavigationProvider, Portal, useOverlayNavigation } from '@cherrystudio/ui/shell';
import { act, render, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';

import {
  DEFAULT_FEATURE_GUIDE_STATE,
  type FeatureGuidePersistedState,
  type GuideDefinition,
} from '@/shared/featureGuide';

import { FeatureGuideProvider } from '../FeatureGuideProvider';
import { FeatureGuideTarget } from '../FeatureGuideTarget';
import type { GuideStoragePort } from '../guideStorage';
import { useGuideScope } from '../useGuideScope';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

function createMemoryStorage(initial: FeatureGuidePersistedState): {
  storage: GuideStoragePort;
  readLatest: () => FeatureGuidePersistedState;
} {
  let current = initial;
  return {
    storage: {
      read: () => current,
      write: (next) => {
        current = next;
      },
    },
    readLatest: () => current,
  };
}

const TEST_CATALOG: readonly GuideDefinition[] = [
  {
    id: 'release.0_8_0.model',
    mode: 'spotlight',
    audience: 'upgraded-user',
    scope: 'chat',
    minVersion: '0.8.0',
    priority: 80,
    steps: [
      { id: 's1', targetId: 'chat.model_selector', titleKey: 't1', bodyKey: 'b1' },
      { id: 's2', targetId: 'chat.agent_header', titleKey: 't2', bodyKey: 'b2' },
    ],
  },
  {
    id: 'release.0_9_0.plus',
    mode: 'spotlight',
    audience: 'upgraded-user',
    scope: 'chat',
    minVersion: '0.9.0',
    priority: 90,
    steps: [{ id: 's3', targetId: 'chat.composer_plus', titleKey: 't3', bodyKey: 'b3' }],
  },
];

function ChatHarness({ mountTargets = true }: { mountTargets?: boolean }) {
  useGuideScope('chat', true);
  if (!mountTargets) return null;
  return (
    <>
      <FeatureGuideTarget targetId="chat.model_selector">
        <></>
      </FeatureGuideTarget>
      <FeatureGuideTarget targetId="chat.agent_header">
        <></>
      </FeatureGuideTarget>
      <FeatureGuideTarget targetId="chat.composer_plus">
        <></>
      </FeatureGuideTarget>
    </>
  );
}

function OverlayBlocker() {
  const controller = useOverlayNavigation();
  useEffect(() => controller.register(() => {}), [controller]);
  return null;
}

describe('FeatureGuideProvider', () => {
  it('waits until external overlays clear before starting a multi-version upgrade batch', async () => {
    const memory = createMemoryStorage({
      ...DEFAULT_FEATURE_GUIDE_STATE,
      lastSeenVersion: '0.7.2',
    });

    const { queryByTestId, rerender } = render(
      <Portal.Provider>
        <OverlayNavigationProvider>
          <FeatureGuideProvider
            admission={{
              currentVersion: '0.9.0',
              isAdmitted: true,
              isBlockingGateActive: false,
              isStartupIdle: true,
              onboardingStatus: 'completed',
            }}
            catalog={TEST_CATALOG}
            storage={memory.storage}
          >
            <OverlayBlocker />
            <ChatHarness />
          </FeatureGuideProvider>
        </OverlayNavigationProvider>
      </Portal.Provider>,
    );

    expect(queryByTestId('feature-guide-popover')).toBeNull();
    expect(memory.readLatest().pendingGuideIds).toEqual([
      'release.0_8_0.model',
      'release.0_9_0.plus',
    ]);

    rerender(
      <Portal.Provider>
        <OverlayNavigationProvider>
          <FeatureGuideProvider
            admission={{
              currentVersion: '0.9.0',
              isAdmitted: true,
              isBlockingGateActive: false,
              isStartupIdle: true,
              onboardingStatus: 'completed',
            }}
            catalog={TEST_CATALOG}
            storage={memory.storage}
          >
            <ChatHarness />
          </FeatureGuideProvider>
        </OverlayNavigationProvider>
      </Portal.Provider>,
    );

    await waitFor(() => {
      expect(memory.readLatest().lastSeenVersion).toBe('0.9.0');
    });
  });

  it('persists dismissal cleanly without leaving orphaned state', () => {
    const memory = createMemoryStorage({
      ...DEFAULT_FEATURE_GUIDE_STATE,
      lastSeenVersion: '0.7.2',
      pendingGuideIds: ['release.0_8_0.model'],
    });
    const { queryByTestId } = render(
      <Portal.Provider>
        <OverlayNavigationProvider>
          <FeatureGuideProvider
            admission={{
              currentVersion: '0.8.0',
              isAdmitted: true,
              isBlockingGateActive: false,
              isStartupIdle: true,
              onboardingStatus: 'completed',
            }}
            catalog={TEST_CATALOG}
            storage={memory.storage}
          >
            <ChatHarness mountTargets={false} />
          </FeatureGuideProvider>
        </OverlayNavigationProvider>
      </Portal.Provider>,
    );

    act(() => {
      expect(queryByTestId('feature-guide-popover')).toBeNull();
    });
  });
});
