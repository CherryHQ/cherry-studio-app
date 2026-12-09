import { memo } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { NavigationShellProvider } from '../NavigationShellProvider';
import {
  type TabBarInlineMetrics,
  useHasLocalEdgeBack,
  useIsTabBarMinimizeLocked,
  useNavigationDockClearance,
  useNavigationShell,
  useNavigationShellActions,
  useNavigationShellLayout,
  useNavigationShellVisibility,
  useNavigationTabBarInlineMetrics,
  useRootNavigationDockClearance,
} from '../state';

const MOCK_DIMENSIONS = { height: 852, width: 393 };
const MOCK_INSETS = { bottom: 34, left: 0, right: 0, top: 59 };
const MOCK_PINNED = ['agents'];
const MOCK_SET_PREFERENCE = jest.fn().mockResolvedValue(undefined);
let mockPathname = '/';

jest.mock('@cherrystudio/ui/haptics', () => ({
  haptics: {
    error: jest.fn(),
    light: jest.fn(),
    medium: jest.fn(),
    selection: jest.fn(),
    success: jest.fn(),
    trigger: jest.fn(),
    warning: jest.fn(),
  },
}));
jest.mock('@cherrystudio/ui/shell', () => ({
  useToast: () => ({ toast: { show: jest.fn() } }),
}));
jest.mock('react-native-reanimated', () => {
  const { useRef } = jest.requireActual('react');
  return {
    useSharedValue: <T,>(initialValue: T) => {
      const ref = useRef(null as unknown);
      if (ref.current === null) {
        let current = initialValue;
        ref.current = {
          get: () => current,
          set: (next: T) => {
            current = next;
          },
          get value() {
            return current;
          },
          set value(next: T) {
            current = next;
          },
        };
      }
      return ref.current;
    },
  };
});
jest.mock('expo-router', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({
    dismiss: jest.fn(),
    dismissTo: jest.fn(),
    navigate: jest.fn(),
    push: jest.fn(),
    replace: jest.fn(),
  }),
}));
jest.mock('react-native', () => {
  const actual = jest.requireActual('react-native');
  return Object.defineProperties(Object.create(actual), {
    Platform: {
      enumerable: true,
      value: Object.defineProperties(Object.create(actual.Platform), {
        OS: { enumerable: true, get: () => 'ios' },
        select: {
          enumerable: true,
          value: <T,>(spec: Partial<Record<'ios' | 'android' | 'default', T>>) =>
            spec.ios ?? spec.default,
        },
      }),
    },
    useWindowDimensions: {
      enumerable: true,
      value: () => MOCK_DIMENSIONS,
    },
  });
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => MOCK_INSETS,
}));
jest.mock('@/frontend/appShell/layout', () => ({
  useFoldRegionLayout: () => null,
  useWindowClass: () => 'compact' as const,
}));
jest.mock('@/frontend/appShell/navigation', () => ({
  useFirstUseAdmission: () => 'admitted' as const,
}));
jest.mock('@/frontend/data/hooks/usePreference', () => ({
  usePreference: () => [MOCK_PINNED, MOCK_SET_PREFERENCE],
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

describe('NavigationShellLayoutContext isolation', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockPathname = '/';
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('keeps layout-only consumers unrendered across compact root tab switches while updating on structural changes', () => {
    let layoutRenders = 0;
    let routeRenders = 0;
    let latestLayout: ReturnType<typeof useNavigationShellLayout> | undefined;
    let latestClearance = 0;
    let latestRestingClearance = 0;
    let latestDestination: string | undefined;

    const LayoutConsumer = memo(function LayoutConsumer() {
      layoutRenders += 1;
      latestLayout = useNavigationShellLayout();
      latestRestingClearance = useRootNavigationDockClearance();
      return null;
    });

    const RouteConsumer = memo(function RouteConsumer() {
      routeRenders += 1;
      latestClearance = useNavigationDockClearance();
      const shell = useNavigationShell();
      latestDestination = shell.activeDestination;
      return null;
    });

    const stableChildren = (
      <>
        <LayoutConsumer />
        <RouteConsumer />
      </>
    );

    act(() => {
      renderer = create(<NavigationShellProvider>{stableChildren}</NavigationShellProvider>);
    });
    expect(layoutRenders).toBe(1);
    expect(routeRenders).toBe(1);
    expect(latestDestination).toBe('chat');
    expect(latestLayout?.isCompactDrawerLeading).toBe(true);
    expect(latestClearance).toBeGreaterThan(0);

    for (const [pathname, expectedDest] of [
      ['/agents', 'agents'],
      ['/more', 'more'],
      ['/', 'chat'],
    ] as const) {
      mockPathname = pathname;
      act(() => {
        renderer!.update(<NavigationShellProvider>{stableChildren}</NavigationShellProvider>);
      });
      expect(latestDestination).toBe(expectedDest);
    }

    expect(routeRenders).toBe(4);
    expect(layoutRenders).toBe(1);

    mockPathname = '/agents/123';
    act(() => {
      renderer!.update(<NavigationShellProvider>{stableChildren}</NavigationShellProvider>);
    });
    expect(layoutRenders).toBe(2);
    expect(latestClearance).toBe(0);
    expect(latestRestingClearance).toBeGreaterThan(0);
    expect(latestLayout?.isCompactDrawerLeading).toBe(false);
    expect(latestLayout?.isSettingsRoute).toBe(false);

    mockPathname = '/settings';
    act(() => {
      renderer!.update(<NavigationShellProvider>{stableChildren}</NavigationShellProvider>);
    });
    expect(layoutRenders).toBe(3);
    expect(latestLayout?.isSettingsRoute).toBe(true);
    expect(latestLayout?.isDrawerOverlayEligible).toBe(true);
  });
  it('keeps structural consumers isolated when an overlay hides and restores shell navigation', () => {
    const renderLayout = jest.fn();
    const renderVisibility = jest.fn();
    let hideDock: ReturnType<typeof useNavigationShellActions>['registerHideDock'];
    const LayoutConsumer = memo(function LayoutConsumer() {
      renderLayout(useNavigationShellLayout());
      hideDock = useNavigationShellActions().registerHideDock;
      return null;
    });
    const VisibilityConsumer = memo(function VisibilityConsumer() {
      renderVisibility(useNavigationShellVisibility().isShellNavVisible);
      return null;
    });
    act(() => {
      renderer = create(
        <NavigationShellProvider>
          <LayoutConsumer />
          <VisibilityConsumer />
        </NavigationShellProvider>,
      );
    });

    let showDock!: () => void;
    act(() => {
      showDock = hideDock();
    });
    act(() => showDock());

    expect(renderLayout).toHaveBeenCalledTimes(1);
    expect(renderVisibility.mock.calls).toEqual([[true], [false], [true]]);
  });

  it('keeps layout and visibility consumers isolated when minimize lock or inline metrics change', () => {
    const renderLayout = jest.fn();
    const renderVisibility = jest.fn();
    const renderLock = jest.fn();
    let lockMinimize!: ReturnType<typeof useNavigationShellActions>['registerLockTabBarMinimize'];
    let reportInlineMetrics!: ReturnType<
      typeof useNavigationShellActions
    >['reportTabBarInlineMetrics'];
    let latestInlineMetrics: TabBarInlineMetrics | undefined;

    const LayoutConsumer = memo(function LayoutConsumer() {
      renderLayout(useNavigationShellLayout());
      const actions = useNavigationShellActions();
      lockMinimize = actions.registerLockTabBarMinimize;
      reportInlineMetrics = actions.reportTabBarInlineMetrics;
      return null;
    });
    const VisibilityConsumer = memo(function VisibilityConsumer() {
      renderVisibility(useNavigationShellVisibility().isShellNavVisible);
      return null;
    });
    const LockConsumer = memo(function LockConsumer() {
      renderLock(useIsTabBarMinimizeLocked());
      latestInlineMetrics = useNavigationTabBarInlineMetrics()?.get();
      return null;
    });

    act(() => {
      renderer = create(
        <NavigationShellProvider>
          <LayoutConsumer />
          <VisibilityConsumer />
          <LockConsumer />
        </NavigationShellProvider>,
      );
    });

    expect(renderLayout).toHaveBeenCalledTimes(1);
    expect(renderVisibility).toHaveBeenCalledTimes(1);
    expect(renderLock.mock.calls).toEqual([[false]]);

    let unlock!: () => void;
    act(() => {
      unlock = lockMinimize();
      reportInlineMetrics({
        minimized: true,
        orbLeadingExtent: 83,
        orbCenterFromBottom: 52,
        orbHeight: 62,
      });
    });
    expect(renderLock.mock.calls).toEqual([[false], [true]]);

    act(() => unlock());

    expect(renderLayout).toHaveBeenCalledTimes(1);
    expect(renderVisibility).toHaveBeenCalledTimes(1);
    expect(renderLock.mock.calls).toEqual([[false], [true], [false]]);
    expect(latestInlineMetrics).toEqual({
      minimized: true,
      orbLeadingExtent: 83,
      orbCenterFromBottom: 52,
      orbHeight: 62,
    });
  });

  it('keeps layout and visibility consumers isolated when local edge-back registration toggles', () => {
    const renderLayout = jest.fn();
    const renderVisibility = jest.fn();
    const renderLocalBack = jest.fn();
    let registerLocalBack!: ReturnType<
      typeof useNavigationShellActions
    >['registerLocalBackHandler'];

    const LayoutConsumer = memo(function LayoutConsumer() {
      renderLayout(useNavigationShellLayout());
      registerLocalBack = useNavigationShellActions().registerLocalBackHandler;
      return null;
    });
    const VisibilityConsumer = memo(function VisibilityConsumer() {
      renderVisibility(useNavigationShellVisibility().isShellNavVisible);
      return null;
    });
    const LocalBackConsumer = memo(function LocalBackConsumer() {
      renderLocalBack(useHasLocalEdgeBack());
      return null;
    });

    act(() => {
      renderer = create(
        <NavigationShellProvider>
          <LayoutConsumer />
          <VisibilityConsumer />
          <LocalBackConsumer />
        </NavigationShellProvider>,
      );
    });

    expect(renderLayout).toHaveBeenCalledTimes(1);
    expect(renderVisibility).toHaveBeenCalledTimes(1);
    expect(renderLocalBack.mock.calls).toEqual([[false]]);

    let unregister!: () => void;
    act(() => {
      unregister = registerLocalBack(jest.fn());
    });
    expect(renderLocalBack.mock.calls).toEqual([[false], [true]]);

    act(() => unregister());
    expect(renderLayout).toHaveBeenCalledTimes(1);
    expect(renderVisibility).toHaveBeenCalledTimes(1);
    expect(renderLocalBack.mock.calls).toEqual([[false], [true], [false]]);
  });
});
