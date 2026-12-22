import { OverlayNavigationProvider, Portal, useOverlayNavigation } from '@cherrystudio/ui/shell';
import { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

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
    steps: [{ id: 's2', targetId: 'chat.agent_header', titleKey: 't2', bodyKey: 'b2' }],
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
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => {
      renderer?.unmount();
    });
    renderer = undefined;
  });

  it('waits until external overlays clear before starting a multi-version upgrade batch', () => {
    const memory = createMemoryStorage({
      ...DEFAULT_FEATURE_GUIDE_STATE,
      lastSeenVersion: '0.7.2',
    });

    act(() => {
      renderer = create(
        <Portal.Provider>
          <OverlayNavigationProvider>
            <FeatureGuideProvider
              admission={{
                currentVersion: '0.9.0',
                isAdmitted: true,
                isBlockingGateActive: false,
                isInFirstUseFlow: false,
                isStartupIdle: true,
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
    });

    expect(renderer!.root.findAllByProps({ testID: 'feature-guide-popover' })).toHaveLength(0);
    expect(memory.readLatest().pendingGuideIds).toEqual([
      'release.0_8_0.model',
      'release.0_9_0.plus',
    ]);

    act(() => {
      renderer!.update(
        <Portal.Provider>
          <OverlayNavigationProvider>
            <FeatureGuideProvider
              admission={{
                currentVersion: '0.9.0',
                isAdmitted: true,
                isBlockingGateActive: false,
                isInFirstUseFlow: false,
                isStartupIdle: true,
              }}
              catalog={TEST_CATALOG}
              storage={memory.storage}
            >
              <ChatHarness />
            </FeatureGuideProvider>
          </OverlayNavigationProvider>
        </Portal.Provider>,
      );
    });

    expect(memory.readLatest().lastSeenVersion).toBe('0.9.0');
  });

  it('renders no popover when target controls are unmounted', () => {
    const memory = createMemoryStorage({
      ...DEFAULT_FEATURE_GUIDE_STATE,
      lastSeenVersion: '0.7.2',
      pendingGuideIds: ['release.0_8_0.model'],
    });
    act(() => {
      renderer = create(
        <Portal.Provider>
          <OverlayNavigationProvider>
            <FeatureGuideProvider
              admission={{
                currentVersion: '0.8.0',
                isAdmitted: true,
                isBlockingGateActive: false,
                isInFirstUseFlow: false,
                isStartupIdle: true,
              }}
              catalog={TEST_CATALOG}
              storage={memory.storage}
            >
              <ChatHarness mountTargets={false} />
            </FeatureGuideProvider>
          </OverlayNavigationProvider>
        </Portal.Provider>,
      );
    });

    expect(renderer!.root.findAllByProps({ testID: 'feature-guide-popover' })).toHaveLength(0);
  });

  it('does not re-render unrelated siblings when useGuideScope toggles', () => {
    const memory = createMemoryStorage({
      ...DEFAULT_FEATURE_GUIDE_STATE,
      lastSeenVersion: '0.9.0',
    });
    let siblingRenders = 0;
    function Sibling() {
      siblingRenders += 1;
      return null;
    }
    function ScopeToggle({ active }: { active: boolean }) {
      useGuideScope('chat', active);
      return null;
    }
    const admission = {
      currentVersion: '0.9.0',
      isAdmitted: true,
      isBlockingGateActive: false,
      isInFirstUseFlow: false,
      isStartupIdle: true,
    };
    const sibling = <Sibling />;

    act(() => {
      renderer = create(
        <Portal.Provider>
          <OverlayNavigationProvider>
            <FeatureGuideProvider
              admission={admission}
              catalog={TEST_CATALOG}
              storage={memory.storage}
            >
              {sibling}
              <ScopeToggle active={false} />
            </FeatureGuideProvider>
          </OverlayNavigationProvider>
        </Portal.Provider>,
      );
    });
    expect(siblingRenders).toBe(1);

    act(() => {
      renderer!.update(
        <Portal.Provider>
          <OverlayNavigationProvider>
            <FeatureGuideProvider
              admission={admission}
              catalog={TEST_CATALOG}
              storage={memory.storage}
            >
              {sibling}
              <ScopeToggle active />
            </FeatureGuideProvider>
          </OverlayNavigationProvider>
        </Portal.Provider>,
      );
    });
    act(() => {
      renderer!.update(
        <Portal.Provider>
          <OverlayNavigationProvider>
            <FeatureGuideProvider
              admission={admission}
              catalog={TEST_CATALOG}
              storage={memory.storage}
            >
              {sibling}
              <ScopeToggle active={false} />
            </FeatureGuideProvider>
          </OverlayNavigationProvider>
        </Portal.Provider>,
      );
    });
    expect(siblingRenders).toBe(1);
  });
});
