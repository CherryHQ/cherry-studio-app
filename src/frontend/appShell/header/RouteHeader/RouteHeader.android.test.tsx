import type { ReactElement } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PaneChromeProvider } from '@/frontend/appShell/layout';
import { type SidebarToggle, SidebarToggleContext } from '@/frontend/appShell/sidebar/toggle';

import { RouteHeader } from './RouteHeader';
import { RouteHeaderProvider } from './RouteHeaderProvider';

type MockNavigationState = {
  index: number;
  routeNames?: string[];
  routes?: { name: string }[];
};

let mockNavigationIndex = 0;
let mockNavigationRoutes: Omit<MockNavigationState, 'index'> = {};

jest.mock('expo-router', () => {
  const React = jest.requireActual('react');

  return {
    Stack: {
      Screen: (props: { options: Record<string, unknown> }) =>
        React.createElement('StackScreen', props),
    },
    useNavigation: () => ({ dispatch: jest.fn() }),
    useRouter: () => ({ back: jest.fn() }),
  };
});

jest.mock('expo-router/react-navigation', () => ({
  DrawerActions: { openDrawer: () => ({ type: 'OPEN_DRAWER' }) },
  useNavigationState: (selector: (state: MockNavigationState) => unknown) =>
    selector({ index: mockNavigationIndex, ...mockNavigationRoutes }),
}));

jest.mock('@cherrystudio/app-icons/icons/arrow-left', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/menu', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/x', () => () => null);

jest.mock('../components/HeaderAction', () => {
  const React = jest.requireActual('react');

  return {
    HeaderAction: ({ action }: { action: unknown }) =>
      React.createElement('HeaderAction', { action }),
  };
});

jest.mock('../components/HeaderChrome', () =>
  jest.requireActual('../components/HeaderChrome/HeaderChrome.android'),
);

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: { count: number }) => (values ? `${key}:${values.count}` : key),
  }),
}));

describe('RouteHeader.android', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = undefined;
    mockNavigationIndex = 0;
    mockNavigationRoutes = {};
  });

  it('uses the route root action and switches child screens to back', async () => {
    await renderRouteHeader(<RouteHeader title="Root" />, 'drawer');

    expect(getLeadingAction().accessibilityLabel).toBe('navigation.openMenu');

    mockNavigationIndex = 1;
    await renderRouteHeader(<RouteHeader title="Child" />, 'drawer');

    expect(getLeadingAction().accessibilityLabel).toBe('navigation.back');

    await renderRouteHeader(<RouteHeader title="Viewer" />, 'close');

    expect(getLeadingAction().accessibilityLabel).toBe('common.close');
  });

  it('opens the sidebar when Remote Chat is the root screen', async () => {
    mockNavigationRoutes = {
      routeNames: ['index', 'remote'],
      routes: [{ name: 'remote' }],
    };
    await renderRouteHeader(<RouteHeader title="Remote Chat" />, 'drawer', undefined, [
      'index',
      'remote',
    ]);

    expect(getLeadingActions().map((action) => action.testID)).toEqual([
      'main-header-open-sidebar',
    ]);
  });

  it.each([
    { rootAction: 'drawer', sidebar: { action: 'open', setCollapsed: jest.fn() } },
    { rootAction: 'drawer', sidebar: null },
    { rootAction: 'none', sidebar: null },
  ] as const)(
    'shows back on a cold-entered child with $rootAction and sidebar $sidebar',
    async ({ rootAction, sidebar }) => {
      mockNavigationRoutes = {
        routeNames: ['index', '[agentId]/edit', 'new'],
        routes: [{ name: '[agentId]/edit' }],
      };
      await renderRouteHeader(<RouteHeader title="Edit Agent" />, rootAction, sidebar);

      expect(getLeadingAction().testID).toBe('route-header-back');

      mockNavigationRoutes.routes = [{ name: 'index' }];
      await renderRouteHeader(<RouteHeader title="Agents" />, rootAction, sidebar);

      expect(getLeadingActions().map((action) => action.testID)).toEqual(
        rootAction === 'drawer' && sidebar ? ['main-header-open-sidebar'] : [],
      );
    },
  );

  it('hides and shows a wide column from the same sidebar button', async () => {
    const setCollapsed = jest.fn();

    await renderRouteHeader(<RouteHeader title="Agents" />, 'drawer', {
      action: 'hide',
      setCollapsed,
    });
    expect(getLeadingAction().accessibilityLabel).toBe('navigation.hideMenu');
    getLeadingAction().onPress();
    expect(setCollapsed).toHaveBeenLastCalledWith(true);

    await renderRouteHeader(<RouteHeader title="Agents" />, 'drawer', {
      action: 'show',
      setCollapsed,
    });
    expect(getLeadingAction().accessibilityLabel).toBe('navigation.showMenu');
    getLeadingAction().onPress();
    expect(setCollapsed).toHaveBeenLastCalledWith(false);
  });

  it('leads with nothing where the column has no button, and keeps an intercepted back', async () => {
    await renderRouteHeader(<RouteHeader title="Agents" />, 'drawer', null);

    const headerLeft = getOptions().headerLeft as () => ReactElement<{ actions: unknown[] }>;
    expect(headerLeft().props.actions).toEqual([]);

    const onBack = jest.fn();
    await renderRouteHeader(<RouteHeader onBack={onBack} title="Agents" />, 'drawer');

    expect(getLeadingAction().accessibilityLabel).toBe('navigation.back');
    getLeadingAction().onPress();
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('clears custom title and right actions when later states omit them', async () => {
    await renderRouteHeader(
      <RouteHeader
        rightActions={[{ key: 'edit', label: 'Edit', onPress: jest.fn(), type: 'label' }]}
        title="Config"
        titleElement={<Text>Tabs</Text>}
      />,
    );

    expect(getOptions().headerRight).toEqual(expect.any(Function));
    expect(getOptions().headerTitle).toEqual(expect.any(Function));
    expect(getOptions().headerTitleAlign).toBe('center');
    expect(getOptions().title).toBe('');

    await renderRouteHeader(
      <RouteHeader
        rightActions={[{ key: 'save', label: 'Save', onPress: jest.fn(), type: 'label' }]}
        title="Config"
      />,
    );

    expect(getOptions().headerRight).toEqual(expect.any(Function));
    expect(getOptions().headerTitle).toBeUndefined();
    expect(getOptions().headerTitleAlign).toBe('center');
    expect(getOptions().title).toBe('Config');

    await renderRouteHeader(<RouteHeader title="Config" />);

    expect(getOptions().headerRight).toBeUndefined();
    expect(getOptions().headerTitle).toBeUndefined();
    expect(getOptions().title).toBe('Config');
  });

  it('renders a toolbar menu action with its declared items', async () => {
    const menuItems = [{ id: 'add', label: 'Add model', onPress: jest.fn() }];
    const MoreIcon = () => null;

    await renderRouteHeader(
      <RouteHeader
        rightActions={[
          {
            accessibilityLabel: 'More',
            icon: MoreIcon,
            items: menuItems,
            key: 'more',
            type: 'menu',
          },
        ]}
        title="Models"
      />,
    );

    const headerRight = getOptions().headerRight as () => ReactElement<{
      actions: readonly { items?: readonly unknown[] }[];
    }>;
    expect(headerRight().props.actions[0]?.items).toBe(menuItems);
  });

  it('replaces page chrome with one selection exit and restores it when selection ends', async () => {
    const exitSelection = jest.fn();
    const pageProps = {
      rightActions: [
        { key: 'create', label: 'Create', onPress: jest.fn(), type: 'label' as const },
      ],
      title: 'Models',
      titleElement: <Text>Tabs</Text>,
    };

    await renderRouteHeader(
      <RouteHeader {...pageProps} selection={{ onExit: exitSelection, selectedCount: 2 }} />,
      'drawer',
    );

    expect(getOptions().title).toBe('common.selection.count:2');
    expect(getOptions().headerTitle).toBeUndefined();
    expect(getOptions().headerRight).toBeUndefined();
    expect(getLeadingAction().accessibilityLabel).toBe('common.cancel');
    getLeadingAction().onPress();
    expect(exitSelection).toHaveBeenCalledTimes(1);

    await renderRouteHeader(<RouteHeader {...pageProps} />, 'drawer');

    expect(getLeadingAction().accessibilityLabel).toBe('navigation.openMenu');
    expect(getOptions().headerTitle).toEqual(expect.any(Function));
    expect(getOptions().headerRight).toEqual(expect.any(Function));
  });

  it('renders inline in a pane, leading with the pane exit unless the page declares a back step', async () => {
    const paneExit = {
      accessibilityLabel: 'common.close',
      icon: () => null,
      key: 'pane-exit',
      onPress: jest.fn(),
      type: 'icon' as const,
    };
    const folderUp = jest.fn();
    const inPane = (element: ReactElement) => (
      <PaneChromeProvider leadingAction={paneExit}>{element}</PaneChromeProvider>
    );

    await renderRouteHeader(inPane(<RouteHeader title="Files" />), 'drawer');

    expect(renderer!.root.findAllByType('StackScreen')).toHaveLength(0);
    expect(getInlineActions()[0]).toBe(paneExit);

    await renderRouteHeader(inPane(<RouteHeader onBack={folderUp} title="Folder" />), 'drawer');

    const back = getInlineActions()[0]!;
    expect(back.accessibilityLabel).toBe('navigation.back');
    back.onPress();
    expect(folderUp).toHaveBeenCalledTimes(1);
  });

  it('places the pane control before the page actions', async () => {
    const paneExit = {
      key: 'pane-exit',
      label: 'Back',
      onPress: jest.fn(),
      type: 'label' as const,
    };
    const expand = { key: 'expand', label: 'Expand', onPress: jest.fn(), type: 'label' as const };
    const share = { key: 'share', label: 'Share', onPress: jest.fn(), type: 'label' as const };

    await renderRouteHeader(
      <PaneChromeProvider headerAction={expand} leadingAction={paneExit}>
        <RouteHeader rightActions={[share]} title="Report.pdf" />
      </PaneChromeProvider>,
      'close',
    );

    expect(getInlineActions()).toEqual([paneExit, expand, share]);
  });

  it('hides the leading action when rootAction is none at route root and restores back for stack children', async () => {
    mockNavigationIndex = 0;
    await renderRouteHeader(<RouteHeader title="Devices" />, 'none');
    expect(
      (getOptions().headerLeft as () => ReactElement<{ actions: unknown[] }>)().props.actions,
    ).toEqual([]);

    mockNavigationIndex = 1;
    await renderRouteHeader(<RouteHeader title="Device Details" />, 'none');
    expect(getLeadingAction().accessibilityLabel).toBe('navigation.back');
    mockNavigationIndex = 0;
  });

  function getInlineActions() {
    return renderer!.root
      .findAllByType('HeaderAction' as never)
      .map(
        (node) =>
          (node.props as { action: { accessibilityLabel?: string; onPress: () => void } }).action,
      );
  }

  async function renderRouteHeader(
    element: ReactElement,
    rootAction: 'back' | 'close' | 'drawer' | 'none' = 'back',
    sidebar: SidebarToggle | null = { action: 'open', setCollapsed: jest.fn() },
    rootRouteNames?: readonly string[],
  ) {
    await act(async () => {
      const tree = (
        <SidebarToggleContext value={sidebar ?? undefined}>
          <RouteHeaderProvider rootAction={rootAction} rootRouteNames={rootRouteNames}>
            {element}
          </RouteHeaderProvider>
        </SidebarToggleContext>
      );

      if (renderer) {
        renderer.update(tree);
      } else {
        renderer = create(tree);
      }
    });
  }

  function getLeadingActions() {
    const headerLeft = getOptions().headerLeft as () => ReactElement<{
      actions: readonly { accessibilityLabel?: string; onPress: () => void; testID?: string }[];
    }>;
    return headerLeft().props.actions;
  }

  function getLeadingAction() {
    const action = getLeadingActions()[0];

    if (!action) {
      throw new Error('RouteHeader leading action was not rendered.');
    }

    return action;
  }

  function getOptions(): Record<string, unknown> {
    if (!renderer) {
      throw new Error('RouteHeader renderer was not created.');
    }
    return renderer.root.findByType('StackScreen').props.options;
  }
});
