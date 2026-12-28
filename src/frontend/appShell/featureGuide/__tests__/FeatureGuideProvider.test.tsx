import { OverlayNavigationProvider, Portal, useOverlayNavigation } from '@cherrystudio/ui/shell';
import { use, useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  DEFAULT_FEATURE_GUIDE_STATE,
  type FeatureGuidePersistedState,
  type GuideDefinition,
} from '@/shared/featureGuide';

import { FeatureGuideContext } from '../FeatureGuideContext';
import { FeatureGuideProvider } from '../FeatureGuideProvider';
import { FeatureGuideTarget } from '../FeatureGuideTarget';
import type { GuideStoragePort } from '../guideStorage';
import { useGuideScope } from '../useGuideScope';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 24, left: 0, right: 0, top: 24 }),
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
      {
        id: 's2',
        targetId: 'chat.agent_header',
        titleKey: 'featureGuide.t2.title',
        bodyKey: 'featureGuide.b2.body',
      },
    ],
  },
  {
    id: 'release.0_9_0.plus',
    mode: 'spotlight',
    audience: 'upgraded-user',
    scope: 'chat',
    minVersion: '0.9.0',
    priority: 90,
    steps: [
      {
        id: 's3',
        targetId: 'chat.composer_plus',
        titleKey: 'featureGuide.t3.title',
        bodyKey: 'featureGuide.b3.body',
      },
    ],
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

function ScopedTarget({ scope }: { scope: 'chat' | 'settings' }) {
  const { registry } = use(FeatureGuideContext)!;
  useGuideScope(scope);
  useEffect(() => {
    const rect = { x: 16, y: 120, width: 100, height: 40 };
    return registry.register('chat.agent_header', { measure: async () => rect });
  }, [registry]);
  return null;
}

describe('FeatureGuideProvider', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => {
      renderer?.unmount();
    });
    renderer = undefined;
    jest.useRealTimers();
  });

  it('closes the spotlight on scope exit and keeps the guide pending', async () => {
    jest.useFakeTimers();
    const memory = createMemoryStorage({
      ...DEFAULT_FEATURE_GUIDE_STATE,
      lastSeenVersion: '0.7.2',
    });
    const tree = (scope: 'chat' | 'settings') => (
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
            <ScopedTarget scope={scope} />
          </FeatureGuideProvider>
        </OverlayNavigationProvider>
      </Portal.Provider>
    );
    const popovers = () => renderer!.root.findAllByProps({ testID: 'feature-guide-popover' });
    act(() => {
      renderer = create(tree('chat'));
    });
    await act(async () => {
      jest.advanceTimersByTime(32);
    });
    expect(popovers().length).toBeGreaterThan(0);
    act(() => renderer!.update(tree('settings')));
    expect(popovers()).toHaveLength(0);
    expect(memory.readLatest().pendingGuideIds).toEqual(['release.0_8_0.model']);
    expect(memory.readLatest().completedGuides).toEqual({});
    expect(memory.readLatest().dismissedGuides).toEqual({});
    act(() => renderer!.update(tree('chat')));
    expect(popovers()).toHaveLength(0);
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

  it('dismisses an active guide without recording user dismissal when a blocking gate activates', async () => {
    jest.useFakeTimers();
    const memory = createMemoryStorage({
      ...DEFAULT_FEATURE_GUIDE_STATE,
      lastSeenVersion: '0.7.2',
    });
    const tree = (isBlockingGateActive: boolean) => (
      <Portal.Provider>
        <OverlayNavigationProvider>
          <FeatureGuideProvider
            admission={{
              currentVersion: '0.8.0',
              isAdmitted: true,
              isBlockingGateActive,
              isInFirstUseFlow: false,
              isStartupIdle: true,
            }}
            catalog={TEST_CATALOG}
            storage={memory.storage}
          >
            <ScopedTarget scope="chat" />
          </FeatureGuideProvider>
        </OverlayNavigationProvider>
      </Portal.Provider>
    );
    const popovers = () => renderer!.root.findAllByProps({ testID: 'feature-guide-popover' });
    act(() => {
      renderer = create(tree(false));
    });
    await act(async () => {
      jest.advanceTimersByTime(32);
    });
    expect(popovers().length).toBeGreaterThan(0);

    act(() => renderer!.update(tree(true)));
    expect(popovers()).toHaveLength(0);
    expect(memory.readLatest().dismissedGuides).toEqual({});
    expect(memory.readLatest().pendingGuideIds).toEqual(['release.0_8_0.model']);
  });

  it('cancels measurement when an external overlay opens mid-measure and replays the spotlight after it closes', async () => {
    jest.useFakeTimers();
    const memory = createMemoryStorage({
      ...DEFAULT_FEATURE_GUIDE_STATE,
      lastSeenVersion: '0.7.2',
    });
    let resolveFirstMeasure:
      | ((rect: { x: number; y: number; width: number; height: number }) => void)
      | undefined;
    const rect = { x: 16, y: 120, width: 100, height: 40 };
    let measureCount = 0;

    function AsyncTarget() {
      const { registry } = use(FeatureGuideContext)!;
      useGuideScope('chat');
      useEffect(
        () =>
          registry.register('chat.agent_header', {
            measure: () => {
              measureCount += 1;
              if (measureCount === 1) {
                return new Promise((resolve) => {
                  resolveFirstMeasure = resolve;
                });
              }
              return Promise.resolve(rect);
            },
          }),
        [registry],
      );
      return null;
    }

    const tree = (showBlocker: boolean) => (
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
            {showBlocker ? <OverlayBlocker /> : null}
            <AsyncTarget />
          </FeatureGuideProvider>
        </OverlayNavigationProvider>
      </Portal.Provider>
    );
    const popovers = () => renderer!.root.findAllByProps({ testID: 'feature-guide-popover' });

    act(() => {
      renderer = create(tree(false));
    });
    await act(async () => {
      jest.advanceTimersByTime(16);
    });
    expect(measureCount).toBe(1);
    expect(popovers()).toHaveLength(0);

    // An update dialog opens while measurement is still in flight.
    act(() => renderer!.update(tree(true)));
    await act(async () => {
      resolveFirstMeasure?.(rect);
      jest.advanceTimersByTime(32);
    });
    expect(popovers()).toHaveLength(0);
    expect(memory.readLatest().dismissedGuides).toEqual({});

    // Once the external overlay closes, the deferred spotlight plays cleanly.
    act(() => renderer!.update(tree(false)));
    await act(async () => {
      jest.advanceTimersByTime(32);
    });
    expect(popovers().length).toBeGreaterThan(0);
  });
});
