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
  'mini-apps': () =>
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
} satisfies Record<string, () => ComponentType>;
/* oxlint-enable cherry-boundaries/no-restricted-paths */

type TabName = keyof typeof LAYOUT_LOADERS;

function renderStackLayout(
  tab: TabName,
  {
    glass,
    isReadingWidthConstrained = false,
    os,
    shellMode = 'compact-dock',
  }: {
    glass: boolean;
    isReadingWidthConstrained?: boolean;
    os: 'ios' | 'android';
    shellMode?: 'compact-dock' | 'vertical-rail' | 'wide-rail';
  },
): CapturedStack {
  let captured: CapturedStack | undefined;

  jest.isolateModules(() => {
    jest.doMock('react', () => outerReact);
    const { createElement } = outerReact;

    jest.doMock('react-native', () => {
      const actual = jest.requireActual('react-native');
      return Object.defineProperty(Object.create(actual), 'Platform', {
        value: Object.defineProperties(Object.create(actual.Platform), {
          OS: { get: () => os },
          select: {
            value: <T,>(spec: Partial<Record<'ios' | 'android' | 'default', T>>) =>
              spec[os] ?? spec.default,
          },
        }),
      });
    });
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
    jest.doMock('@/frontend/appShell/navigationShell', () => {
      const { withCrossTabStackOptions } =
        jest.requireActual<typeof import('../mainTabsRouter')>('../mainTabsRouter');
      return {
        NavRouteHeaderScope: ({ children }: PropsWithChildren) => children,
        mainModuleStackRouterOverride: { getStateForAction: jest.fn() },
        withCrossTabStackOptions,
      };
    });
    jest.doMock('@/frontend/appShell/navigationShell/state', () => ({
      useOptionalNavigationShellLayout: () => ({ shellMode }),
    }));
    jest.doMock('@/frontend/features/settings/DeviceConnectionsScreen', () => ({
      DesktopPairingProvider: ({ children }: PropsWithChildren) => children,
    }));

    const Layout = LAYOUT_LOADERS[tab]();
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(createElement(Layout));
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

function resolveScreenOptions(
  stack: CapturedStack,
  screenName: string,
  { crossTabEntry = false }: { crossTabEntry?: boolean } = {},
) {
  const fn = stack.screenOptions as (ctx: {
    navigation: { getState: () => { crossTabReturnEntries?: { key: string }[] } | undefined };
    route: { key: string };
  }) => Record<string, unknown>;
  const routeKey = `${screenName}-key`;
  const base = fn({
    navigation: {
      getState: () => (crossTabEntry ? { crossTabReturnEntries: [{ key: routeKey }] } : undefined),
    },
    route: { key: routeKey },
  });
  const screen = stack.screens.find((item) => item.name === screenName);
  return { ...base, ...screen?.options };
}

describe('titled main tab stack layouts', () => {
  test.each([
    { glass: true, os: 'ios' as const, transparentIndex: true, headerBg: undefined },
    { glass: false, os: 'ios' as const, transparentIndex: false, headerBg: undefined },
    {
      glass: false,
      os: 'android' as const,
      transparentIndex: false,
      headerBg: { backgroundColor: '#ffffff' },
    },
  ])(
    'merges transparent index and opaque child routes consistently on $os (glass=$glass)',
    ({ glass, headerBg, os, transparentIndex }) => {
      for (const tab of [
        'agents',
        'plugins',
        'skills',
        'drawings',
        'library',
        'mini-apps',
        'devices',
        'more',
      ] as const) {
        const stack = renderStackLayout(tab, { glass, os });
        expect(typeof stack.screenOptions).toBe('function');

        const indexOptions = resolveScreenOptions(stack, 'index');
        expect(indexOptions).toMatchObject({
          contentStyle: { backgroundColor: '#ffffff' },
          headerBackVisible: false,
          headerShadowVisible: false,
          headerStyle: headerBg,
          headerTransparent: transparentIndex,
        });

        // Cross-tab entry disables the native stack swipe-back gesture on any route.
        const crossTabOptions = resolveScreenOptions(stack, 'index', { crossTabEntry: true });
        expect(crossTabOptions.gestureEnabled).toBe(false);
      }

      // Multi-screen module stacks keep child routes opaque while root `index` stays transparent under Liquid Glass.
      for (const [tab, childRoute] of [
        ['agents', '[agentId]/edit'],
        ['agents', 'new'],
        ['plugins', 'mcp/[serverId]'],
        ['plugins', 'ssh/[profileId]'],
        ['skills', 'templates/[templateId]'],
        ['skills', 'browse'],
        ['devices', 'scan'],
        ['devices', 'pair'],
        ['devices', '[connectionId]'],
      ] as const) {
        const stack = renderStackLayout(tab, { glass, os });
        const childOptions = resolveScreenOptions(stack, childRoute);
        expect(childOptions).toMatchObject({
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
