import * as outerReact from 'react';
import type { ComponentType, PropsWithChildren, ReactNode } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

type StackScreenCapture = {
  name?: string;
  options?: Record<string, unknown>;
};

type CapturedStack = {
  screenLayout: unknown;
  screenOptions: unknown;
  screens: StackScreenCapture[];
};

/* oxlint-disable cherry-boundaries/no-restricted-paths -- This navigation-shell test renders the top-level (tabs) route layouts directly. */
const LAYOUT_LOADERS = {
  '(chat)': () =>
    jest.requireActual<typeof import('@/app/(drawer)/(content)/(main)/(tabs)/(chat)/_layout')>(
      '@/app/(drawer)/(content)/(main)/(tabs)/(chat)/_layout',
    ).default,
  agents: () =>
    jest.requireActual<typeof import('@/app/(drawer)/(content)/(main)/(tabs)/agents/_layout')>(
      '@/app/(drawer)/(content)/(main)/(tabs)/agents/_layout',
    ).default,
  devices: () =>
    jest.requireActual<typeof import('@/app/(drawer)/(content)/(main)/(tabs)/devices/_layout')>(
      '@/app/(drawer)/(content)/(main)/(tabs)/devices/_layout',
    ).default,
  drawings: () =>
    jest.requireActual<typeof import('@/app/(drawer)/(content)/(main)/(tabs)/drawings/_layout')>(
      '@/app/(drawer)/(content)/(main)/(tabs)/drawings/_layout',
    ).default,
  library: () =>
    jest.requireActual<typeof import('@/app/(drawer)/(content)/(main)/(tabs)/library/_layout')>(
      '@/app/(drawer)/(content)/(main)/(tabs)/library/_layout',
    ).default,
  miniApps: () =>
    jest.requireActual<typeof import('@/app/(drawer)/(content)/(main)/(tabs)/mini-apps/_layout')>(
      '@/app/(drawer)/(content)/(main)/(tabs)/mini-apps/_layout',
    ).default,
  more: () =>
    jest.requireActual<typeof import('@/app/(drawer)/(content)/(main)/(tabs)/more/_layout')>(
      '@/app/(drawer)/(content)/(main)/(tabs)/more/_layout',
    ).default,
  plugins: () =>
    jest.requireActual<typeof import('@/app/(drawer)/(content)/(main)/(tabs)/plugins/_layout')>(
      '@/app/(drawer)/(content)/(main)/(tabs)/plugins/_layout',
    ).default,
  skills: () =>
    jest.requireActual<typeof import('@/app/(drawer)/(content)/(main)/(tabs)/skills/_layout')>(
      '@/app/(drawer)/(content)/(main)/(tabs)/skills/_layout',
    ).default,
  tools: () =>
    jest.requireActual<typeof import('@/app/(drawer)/(content)/(main)/(tabs)/tools/_layout')>(
      '@/app/(drawer)/(content)/(main)/(tabs)/tools/_layout',
    ).default,
} satisfies Record<string, () => ComponentType>;
/* oxlint-enable cherry-boundaries/no-restricted-paths */

type TabName = keyof typeof LAYOUT_LOADERS;

function renderStackLayout(
  tab: TabName,
  {
    glass,
    isReadingWidthConstrained = false,
    os,
    reducedMotion = false,
    shellMode = 'compact-dock',
    returnKey,
    routeNames = ['index'],
  }: {
    glass: boolean;
    returnKey?: string;
    routeNames?: string[];
    isReadingWidthConstrained?: boolean;
    os: 'ios' | 'android';
    reducedMotion?: boolean;
    shellMode?: 'compact-dock' | 'vertical-rail' | 'wide-rail';
  },
): CapturedStack {
  let captured: CapturedStack | undefined;

  jest.isolateModules(() => {
    jest.doMock('react', () => outerReact);
    const { createElement } = outerReact;

    jest.doMock('react-native', () => {
      const actual = jest.requireActual('react-native');
      return Object.defineProperties(Object.create(actual), {
        Platform: {
          value: Object.defineProperties(Object.create(actual.Platform), {
            OS: { get: () => os },
            isPad: { get: () => false },
            select: {
              value: <T,>(spec: Partial<Record<'ios' | 'android' | 'default', T>>) =>
                spec[os] ?? spec.default,
            },
          }),
        },
        useWindowDimensions: {
          value: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
        },
      });
    });
    jest.doMock('react-native-safe-area-context', () => ({
      useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
    }));
    jest.doMock('uniwind', () => ({
      useUniwind: () => ({ theme: 'light' }),
    }));
    jest.doMock('@cherrystudio/ui/materials', () => ({
      supportsLiquidGlass: () => glass,
    }));
    jest.doMock('@cherrystudio/ui/utils', () => ({
      useThemeColor: () => ['#ffffff', '#111111', '#f5f5f5'],
    }));
    jest.doMock('@cherrystudio/ui/layout', () => {
      const routeOptions = jest.requireActual<
        typeof import('../../../../../packages/ui/src/layout/route-options')
      >('../../../../../packages/ui/src/layout/route-options').routeOptions;
      const actualAppearance = jest.requireActual<
        typeof import('../../../../../packages/ui/src/layout/stack-appearance')
      >('../../../../../packages/ui/src/layout/stack-appearance');

      return {
        ReadingFrame: 'ReadingFrame',
        routeOptions,
        useReadingWidthConstrained: () => isReadingWidthConstrained,
        useStackAppearance: actualAppearance.useStackAppearance,
      };
    });
    jest.doMock('../../../../../packages/ui/src/materials/glass-capability', () => ({
      supportsLiquidGlass: () => glass,
    }));
    jest.doMock('../../../../../packages/ui/src/motion-preferences', () => ({
      useLiveReducedMotion: () => reducedMotion,
    }));
    jest.doMock('@test/cherry-ui/use-theme-color', () => ({
      useThemeColor: () => ['#ffffff', '#111111', '#f5f5f5'],
    }));

    function MockScreen(_props: StackScreenCapture) {
      return null;
    }
    function MockStack({
      children,
      screenLayout,
      screenOptions,
    }: {
      children?: ReactNode;
      screenLayout?: unknown;
      screenOptions?: unknown;
    }) {
      return createElement('MockStack', { screenLayout, screenOptions }, children);
    }
    MockStack.Screen = MockScreen;

    jest.doMock('expo-router', () => ({
      Stack: MockStack,
    }));
    jest.doMock('@/frontend/appShell/header', () => ({
      RouteHeaderProvider: ({ children }: PropsWithChildren) => children,
      mainHeaderScreenOptions: { headerBackVisible: false, headerShadowVisible: false },
    }));
    jest.doMock('@/frontend/appShell/navigationShell', () => {
      const { useModuleStackOptions } = jest.requireActual<
        typeof import('../MainTabsNavigator/ModuleStackProvider')
      >('../MainTabsNavigator/ModuleStackProvider');
      return {
        CHAT_ROOT_ROUTE_NAMES: ['index', 'remote', 'team'],
        NavRouteHeaderScope: ({ children }: PropsWithChildren) => children,
        mainModuleStackRouterOverride: { getStateForAction: jest.fn() },
        useModuleStackOptions,
      };
    });
    jest.doMock('@/frontend/appShell/navigationShell/state', () => ({
      useOptionalNavigationShellLayout: () => ({ shellMode }),
    }));
    jest.doMock('@/frontend/features/deviceConnections', () => ({
      DesktopPairingProvider: ({ children }: PropsWithChildren) => children,
    }));

    const { NavigatorStateContext } = jest.requireActual<
      typeof import('expo-router/build/react-navigation/core/useNavigationState')
    >('expo-router/build/react-navigation/core/useNavigationState');
    const { renderModuleStack } = jest.requireActual<
      typeof import('../MainTabsNavigator/ModuleStackProvider')
    >('../MainTabsNavigator/ModuleStackProvider');
    const Layout = LAYOUT_LOADERS[tab]();
    const stack = {
      routes: routeNames.map((name) => ({ name, key: name + '-key' })),
      crossTabReturnEntries: returnKey ? [{ key: returnKey, ownRoute: false }] : [],
    };
    const route = { name: tab, key: 'tab', state: stack };
    const tabs = {
      stale: false as const,
      key: 'tabs',
      routeKeySeq: 1,
      routeNames: [tab],
      index: 0,
      routes: [route],
    };
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        createElement(
          NavigatorStateContext,
          { value: tabs },
          renderModuleStack({ route, children: createElement(Layout) }),
        ),
      );
    });
    const stackNode = renderer.root.findByType('MockStack' as never) as ReactTestInstance;
    const screens = stackNode.findAllByType(MockScreen).map((node) => ({
      name: node.props.name as string | undefined,
      options: node.props.options as Record<string, unknown> | undefined,
    }));
    captured = {
      screenLayout: stackNode.props.screenLayout,
      screenOptions: stackNode.props.screenOptions,
      screens,
    };
    act(() => renderer.unmount());
  });

  return captured!;
}

function resolveScreenOptions(stack: CapturedStack, screenName: string) {
  const fn = stack.screenOptions as (ctx: { route: { key: string } }) => Record<string, unknown>;
  const base = fn({ route: { key: screenName + '-key' } });
  const screen = stack.screens.find((item) => item.name === screenName);
  return { ...base, ...screen?.options };
}

describe('all 10 main tab stack layouts', () => {
  test.each([
    {
      glass: true,
      os: 'ios' as const,
      expectedAnimation: 'default',
      transparentIndex: true,
      headerBg: undefined,
    },
    {
      glass: false,
      os: 'ios' as const,
      expectedAnimation: 'default',
      transparentIndex: false,
      headerBg: undefined,
    },
    {
      glass: false,
      os: 'android' as const,
      expectedAnimation: 'slide_from_right',
      transparentIndex: false,
      headerBg: { backgroundColor: '#ffffff' },
    },
  ])(
    'merges unified transitions, transparent index, and opaque child routes on $os (glass=$glass)',
    ({ expectedAnimation, glass, headerBg, os, transparentIndex }) => {
      for (const tab of [
        'agents',
        'devices',
        'drawings',
        'library',
        'miniApps',
        'more',
        'plugins',
        'skills',
        'tools',
      ] as const) {
        const stack = renderStackLayout(tab, { glass, os });
        expect(typeof stack.screenOptions).toBe('function');

        const indexOptions = resolveScreenOptions(stack, 'index');
        expect(indexOptions).toMatchObject({
          animation: expectedAnimation,
          contentStyle: { backgroundColor: '#ffffff' },
          headerBackVisible: false,
          headerShadowVisible: false,
          headerStyle: headerBg,
          headerTransparent: transparentIndex,
        });

        const crossTab = renderStackLayout(tab, { glass, os, returnKey: 'index-key' });
        const crossTabOptions = resolveScreenOptions(crossTab, 'index');
        expect(crossTabOptions.gestureEnabled).toBe(false);
      }

      // Chat root uses peer (cross-fade) transitions across local / remote / team sources,
      // while pushed chat screens above index 0 use drill transitions.
      const chatStack = renderStackLayout('(chat)', { glass, os });
      expect(resolveScreenOptions(chatStack, 'index')).toMatchObject({
        animation: 'fade',
        gestureEnabled: false,
      });
      expect(resolveScreenOptions(chatStack, 'remote')).toMatchObject({
        animation: 'fade',
        gestureEnabled: false,
      });
      expect(resolveScreenOptions(chatStack, 'team')).toMatchObject({
        animation: 'fade',
        gestureEnabled: false,
      });
      const pushed = renderStackLayout('(chat)', { glass, os, routeNames: ['index', 'remote'] });
      expect(resolveScreenOptions(pushed, 'remote').animation).toBe(expectedAnimation);
      // Uncommitted routes safely fall back to root peer options.
      expect(resolveScreenOptions(chatStack, 'uncommitted-route')).toMatchObject({
        animation: 'fade',
        gestureEnabled: false,
      });
      const reducedChatStack = renderStackLayout('(chat)', { glass, os, reducedMotion: true });
      expect(resolveScreenOptions(reducedChatStack, 'index')).toMatchObject({
        animation: 'none',
        gestureEnabled: false,
      });

      for (const [tab, childRoute] of [
        ['agents', '[agentId]/edit'],
        ['agents', 'new'],
        ['devices', '[connectionId]'],
        ['plugins', '[pluginId]/index'],
        ['plugins', 'mcp/[serverId]'],
        ['plugins', 'ssh/[profileId]'],
        ['skills', 'browse'],
        ['skills', 'templates/[templateId]'],
        ['tools', 'web-search'],
      ] as const) {
        const stack = renderStackLayout(tab, { glass, os });
        const childOptions = resolveScreenOptions(stack, childRoute);
        expect(childOptions).toMatchObject({
          animation: expectedAnimation,
          contentStyle: { backgroundColor: '#ffffff' },
          headerStyle: headerBg,
          headerTransparent: false,
        });
      }

      const pluginsStack = renderStackLayout('plugins', { glass, os });
      for (const callbackRoute of ['mcp/oauth-callback', '[pluginId]/callback'] as const) {
        expect(resolveScreenOptions(pluginsStack, callbackRoute)).toMatchObject({
          animation: 'none',
          headerShown: false,
        });
      }

      const drawingsStack = renderStackLayout('drawings', { glass, os });
      expect(resolveScreenOptions(drawingsStack, 'templates')).toMatchObject({
        animation: 'none',
        contentStyle: { backgroundColor: 'transparent' },
        gestureEnabled: false,
        headerShown: false,
        presentation: 'transparentModal',
      });
    },
  );

  test('switches searchable index tabs to opaque constrained options on wide reading columns', () => {
    for (const tab of ['agents', 'skills'] as const) {
      const stack = renderStackLayout(tab, {
        glass: true,
        isReadingWidthConstrained: true,
        os: 'ios',
      });
      expect(resolveScreenOptions(stack, 'index')).toMatchObject({
        headerTransparent: false,
        scrollEdgeEffects: { top: 'automatic' },
      });
    }
  });

  test('hides library native header only in wide-rail mode while keeping cross-tab options', () => {
    const compactLibrary = renderStackLayout('library', {
      glass: true,
      os: 'ios',
      shellMode: 'compact-dock',
    });
    expect(resolveScreenOptions(compactLibrary, 'index').headerShown).toBe(true);

    const wideRailLibrary = renderStackLayout('library', {
      glass: true,
      os: 'ios',
      shellMode: 'wide-rail',
    });
    expect(resolveScreenOptions(wideRailLibrary, 'index').headerShown).toBe(false);
  });
});
