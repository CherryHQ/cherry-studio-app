import { createElement } from 'react';
import * as outerReact from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { routeOptions } from '../route-options';
import {
  ROUTE_TRANSITION_DURATION_MS,
  ROUTE_TRANSITION_FAST_DURATION_MS,
  ROUTE_TRANSITION_PEER_DURATION_MS,
  resolveRouteTransition,
} from '../route-transitions';

type StackAppearanceResult = ReturnType<typeof import('../stack-appearance').useStackAppearance>;

function renderAppearance({
  glass,
  height = 844,
  isPad = false,
  os,
  reducedMotion = false,
  systemBarSide,
  width = 390,
}: {
  glass: boolean;
  height?: number;
  isPad?: boolean;
  os: 'ios' | 'android';
  reducedMotion?: boolean;
  systemBarSide?: 'left' | 'right' | 'none';
  width?: number;
}) {
  let result!: StackAppearanceResult;

  jest.isolateModules(() => {
    jest.doMock('react', () => outerReact);
    jest.doMock('react-native', () => ({
      Dimensions: {
        get: () => ({ width, height, scale: 3, fontScale: 1 }),
      },
      Platform: {
        OS: os,
        isPad,
        select: <T>(spec: Partial<Record<'ios' | 'android' | 'default', T>>) =>
          spec[os] ?? spec.default,
      },
      useWindowDimensions: () => ({ width, height, scale: 3, fontScale: 1 }),
    }));
    jest.doMock('react-native-safe-area-context', () => ({
      useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
    }));
    jest.doMock('../system-bar', () => ({ useSystemBarSide: () => systemBarSide }));
    jest.doMock('uniwind', () => ({
      useUniwind: () => ({ theme: 'light' }),
    }));
    jest.doMock('../../materials/glass-capability', () => ({
      supportsLiquidGlass: () => glass,
    }));
    jest.doMock('../../motion-preferences', () => ({
      useLiveReducedMotion: () => reducedMotion,
    }));
    jest.doMock('../../motion/tokens', () => ({
      duration: { fast: 200, base: 250 },
    }));
    jest.doMock('../../utils/use-theme-color', () => ({
      useThemeColor: () => ['#ffffff', '#111111', '#f5f5f5'],
    }));

    const { useStackAppearance } =
      jest.requireActual<typeof import('../stack-appearance')>('../stack-appearance');
    function Probe() {
      result = useStackAppearance();
      return null;
    }

    let renderer: ReactTestRenderer | undefined;
    act(() => {
      renderer = create(createElement(Probe));
    });
    act(() => renderer?.unmount());
  });

  return result;
}

describe('resolveRouteTransition', () => {
  test.each([
    {
      name: 'iOS normal',
      os: 'ios',
      reducedMotion: false,
      expectedDrill: { animation: 'default', animationTypeForReplace: 'push' },
      expectedPeer: {
        animation: 'fade',
        animationDuration: ROUTE_TRANSITION_PEER_DURATION_MS,
        animationTypeForReplace: 'push',
        gestureEnabled: false,
      },
      expectedStep: {
        animation: 'fade',
        animationDuration: ROUTE_TRANSITION_FAST_DURATION_MS,
        animationTypeForReplace: 'push',
        gestureEnabled: false,
      },
      expectedSearch: {
        animation: 'fade_from_bottom',
        animationDuration: ROUTE_TRANSITION_DURATION_MS,
        gestureEnabled: true,
        presentation: 'card',
      },
    },
    {
      name: 'Android normal',
      os: 'android',
      reducedMotion: false,
      expectedDrill: { animation: 'slide_from_right', animationTypeForReplace: 'push' },
      expectedPeer: {
        animation: 'fade',
        animationTypeForReplace: 'push',
        gestureEnabled: false,
      },
      expectedStep: {
        animation: 'fade',
        animationTypeForReplace: 'push',
        gestureEnabled: false,
      },
      expectedSearch: {
        animation: 'fade_from_bottom',
        gestureEnabled: true,
        presentation: 'transparentModal',
      },
    },
    {
      name: 'iOS Reduce Motion',
      os: 'ios',
      reducedMotion: true,
      expectedDrill: {
        animation: 'fade',
        animationDuration: ROUTE_TRANSITION_FAST_DURATION_MS,
        animationTypeForReplace: 'push',
      },
      expectedPeer: {
        animation: 'none',
        animationTypeForReplace: 'push',
        gestureEnabled: false,
      },
      expectedStep: { animation: 'none', animationTypeForReplace: 'push', gestureEnabled: false },
      expectedSearch: {
        animation: 'fade',
        animationDuration: ROUTE_TRANSITION_FAST_DURATION_MS,
        gestureEnabled: true,
        presentation: 'card',
      },
    },
    {
      name: 'Android Reduce Motion',
      os: 'android',
      reducedMotion: true,
      expectedDrill: { animation: 'fade', animationTypeForReplace: 'push' },
      expectedPeer: {
        animation: 'none',
        animationTypeForReplace: 'push',
        gestureEnabled: false,
      },
      expectedStep: { animation: 'none', animationTypeForReplace: 'push', gestureEnabled: false },
      expectedSearch: {
        animation: 'fade',
        gestureEnabled: true,
        presentation: 'transparentModal',
      },
    },
  ])(
    'resolves all semantic roles consistently on $name',
    ({ expectedDrill, expectedPeer, expectedSearch, expectedStep, os, reducedMotion }) => {
      const ctx = { os, reducedMotion };
      expect(resolveRouteTransition('drill', ctx)).toEqual(expectedDrill);
      expect(resolveRouteTransition('drill', ctx)).not.toHaveProperty('gestureEnabled');
      expect(resolveRouteTransition('peer', ctx)).toEqual(expectedPeer);
      expect(resolveRouteTransition('step', ctx)).toEqual(expectedStep);
      expect(resolveRouteTransition('search', ctx)).toEqual(expectedSearch);
      expect(resolveRouteTransition('hostOverlay', ctx)).toEqual({
        animation: 'none',
        contentStyle: { backgroundColor: 'transparent' },
        gestureEnabled: false,
        headerShown: false,
        presentation: 'transparentModal',
      });
      expect(resolveRouteTransition('instant', ctx)).toEqual({
        animation: 'none',
        headerShown: false,
      });
      expect(resolveRouteTransition('instant', { ...ctx, locked: true })).toEqual({
        animation: 'none',
        gestureEnabled: false,
        headerShown: false,
      });
      expect(resolveRouteTransition('adaptivePanel', { ...ctx, wide: true })).toEqual({
        ...expectedPeer,
        headerShown: false,
      });
      expect(resolveRouteTransition('adaptivePanel', { ...ctx, wide: false })).toEqual({
        ...expectedDrill,
        gestureEnabled: true,
        headerShown: false,
      });
    },
  );
});

describe('routeOptions semantic singletons', () => {
  test('returns stable frozen objects for authLock, mediaViewerMode, and headerVisibility', () => {
    expect(routeOptions.authLock(true)).toBe(routeOptions.authLock(true));
    expect(routeOptions.authLock(true)).toEqual({ gestureEnabled: false });
    expect(routeOptions.authLock(false)).toEqual({ gestureEnabled: true });

    expect(routeOptions.mediaViewerMode('editing')).toBe(routeOptions.mediaViewerMode('editing'));
    expect(routeOptions.mediaViewerMode('editing')).toEqual({
      gestureEnabled: false,
      headerShown: false,
    });
    expect(routeOptions.mediaViewerMode('zoomed')).toEqual({
      gestureEnabled: false,
      headerShown: true,
    });
    expect(routeOptions.mediaViewerMode('default')).toEqual({
      gestureEnabled: true,
      headerShown: true,
    });

    expect(routeOptions.headerVisibility(false)).toBe(routeOptions.headerVisibility(false));
    expect(routeOptions.headerVisibility(false)).toEqual({ headerShown: false });
    expect(routeOptions.headerVisibility(true)).toEqual({ headerShown: true });
  });
});

describe('useStackAppearance', () => {
  test.each([
    {
      name: 'iOS 26+ with Liquid Glass',
      os: 'ios' as const,
      glass: true,
      expectedAnimation: 'default',
      expectedModule: {
        headerTransparent: true,
        headerStyle: undefined,
        scrollEdgeEffects: { top: 'soft' },
      },
      expectedForm: {
        headerTransparent: false,
        headerStyle: undefined,
      },
      expectedConstrained: {
        headerTransparent: false,
        headerStyle: undefined,
        scrollEdgeEffects: { top: 'automatic' },
      },
    },
    {
      name: 'iOS pre-26 without Liquid Glass',
      os: 'ios' as const,
      glass: false,
      expectedAnimation: 'default',
      expectedModule: {
        headerTransparent: false,
        headerStyle: undefined,
        scrollEdgeEffects: undefined,
      },
      expectedForm: {
        headerTransparent: false,
        headerStyle: undefined,
      },
      expectedConstrained: {
        headerTransparent: false,
        headerStyle: undefined,
        scrollEdgeEffects: undefined,
      },
    },
    {
      name: 'Android',
      os: 'android' as const,
      glass: false,
      expectedAnimation: 'slide_from_right',
      expectedModule: {
        headerTransparent: false,
        headerStyle: { backgroundColor: '#ffffff' },
        scrollEdgeEffects: undefined,
      },
      expectedForm: {
        headerTransparent: false,
        headerStyle: { backgroundColor: '#ffffff' },
      },
      expectedConstrained: {
        headerTransparent: false,
        headerStyle: { backgroundColor: '#ffffff' },
        scrollEdgeEffects: undefined,
      },
    },
  ])(
    'aligns moduleStack, form, constrained, conversationRoot, conversationPushed, onboarding, and tabs on $name',
    ({ expectedAnimation, expectedConstrained, expectedForm, expectedModule, glass, os }) => {
      const appearance = renderAppearance({ glass, os });

      expect(appearance.moduleStack).toMatchObject({
        ...expectedModule,
        animation: expectedAnimation,
        contentStyle: { backgroundColor: '#ffffff' },
        headerBackVisible: false,
        headerShadowVisible: false,
        headerTintColor: '#111111',
      });
      expect(appearance.moduleStack).not.toHaveProperty('gestureEnabled');
      expect(appearance.form).toMatchObject({
        ...expectedForm,
        animation: expectedAnimation,
        contentStyle: { backgroundColor: '#ffffff' },
        headerBackVisible: false,
        headerShadowVisible: false,
        headerTintColor: '#111111',
      });
      expect(appearance.constrained).toMatchObject({
        ...expectedConstrained,
        animation: expectedAnimation,
        contentStyle: { backgroundColor: '#ffffff' },
        headerBackVisible: false,
        headerShadowVisible: false,
        headerTintColor: '#111111',
        orientation: 'portrait_up',
      });
      expect(appearance.viewer.orientation).toBe('default');
      expect(appearance.conversationRoot).toMatchObject({
        animation: 'fade',
        gestureEnabled: false,
      });
      expect(appearance.conversationPushed.animation).toBe(expectedAnimation);
      expect(appearance.onboarding).toMatchObject({
        animation: 'fade',
        gestureEnabled: false,
        headerShown: false,
      });
      expect(appearance.tabs).toMatchObject({
        animation: 'fade',
        gestureEnabled: false,
        headerShown: false,
        lazy: true,
      });
      expect(appearance.panel(true)).toBe(appearance.panel(true));
      expect(appearance.panel(false)).toBe(appearance.panel(false));
      expect(appearance.panel(true)).toMatchObject({
        animation: 'fade',
        gestureEnabled: false,
        headerShown: false,
      });
      expect(appearance.panel(false)).toMatchObject({
        animation: expectedAnimation,
        gestureEnabled: true,
        headerShown: false,
      });
    },
  );

  it.each([
    ['left', 'default'],
    ['right', 'default'],
    ['none', 'portrait_up'],
  ] as const)(
    'applies the compact iOS orientation policy for a %s bar',
    (systemBarSide, expected) => {
      const appearance = renderAppearance({
        glass: true,
        os: 'ios',
        width: 466,
        height: 678,
        systemBarSide,
      });
      expect(appearance.root.orientation).toBe(expected);
    },
  );

  it('leaves iPad unrestricted and explicitly unlocks Android tablets', () => {
    const ipad = renderAppearance({
      glass: true,
      os: 'ios',
      isPad: true,
      width: 768,
      height: 1024,
    });
    expect(ipad.root.orientation).toBeUndefined();
    expect(ipad.viewer.orientation).toBeUndefined();

    const tablet = renderAppearance({ glass: false, os: 'android', width: 800, height: 1280 });
    expect(tablet.root.orientation).toBe('default');
    expect(tablet.viewer.orientation).toBe('default');
  });

  test('degrades stack transitions when Reduce Motion is enabled', () => {
    const appearance = renderAppearance({ glass: true, os: 'ios', reducedMotion: true });
    expect(appearance.root.animation).toBe('fade');
    expect(appearance.form.animation).toBe('fade');
    expect(appearance.conversationRoot.animation).toBe('none');
    expect(appearance.conversationPushed.animation).toBe('fade');
    expect(appearance.tabs.animation).toBe('none');
    expect(appearance.panel(true).animation).toBe('none');
    expect(appearance.onboarding.animation).toBe('none');
    expect(appearance.search.animation).toBe('fade');
  });
});
