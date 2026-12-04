import type { Href } from 'expo-router';
import {
  CommonActions,
  isActionHandled,
  type NavigationAction,
  type ParamListBase,
  StackActions,
  type StackNavigationState,
  StackRouter,
  TabActions,
} from 'expo-router/react-navigation';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  type MainNavigatorHandler,
  NavigationShellActionsContext,
  type NavigationShellActions,
} from '../state';
import {
  type MainStackNavigationLike,
  planMainNavigation,
  useRegisterMainNavigator,
} from '../useRegisterMainNavigator';

const mockDispatch = jest.fn<void, [NavigationAction]>();
const mockRouter = {
  dismiss: jest.fn(),
  dismissTo: jest.fn(),
  push: jest.fn(),
  replace: jest.fn(),
};
let mockState: ReturnType<MainStackNavigationLike['getState']>;
let mockShellState: ReturnType<MainStackNavigationLike['getState']>;
const mockParentDispatch = jest.fn();
let registeredHandler: MainNavigatorHandler | null = null;

function Harness({ navigation }: { navigation: MainStackNavigationLike }) {
  useRegisterMainNavigator(navigation);
  return null;
}

function makeMainWithTabs(
  tabsState: Record<string, unknown>,
  extraMainRoutes: Record<string, unknown>[] = [],
) {
  const routes = [{ key: 'tabs-route', name: '(tabs)', state: tabsState }, ...extraMainRoutes];
  return {
    index: routes.length - 1,
    key: 'stack-main',
    routeNames: ['(tabs)', 'scheduled-tasks', 'trash', 'paintings/index'],
    routes,
    stale: false,
    type: 'stack',
  } as NonNullable<ReturnType<MainStackNavigationLike['getState']>>;
}

function wrapInDrawer(mainState: Record<string, unknown> | undefined) {
  return {
    index: 0,
    key: 'drawer-1',
    routeNames: ['(main)'],
    routes: [{ key: 'main-route', name: '(main)', state: mainState }],
    stale: false,
    type: 'drawer',
  } as ReturnType<MainStackNavigationLike['getState']>;
}

describe('useRegisterMainNavigator', () => {
  let renderer: ReactTestRenderer;
  const actionsValue = {
    registerMainNavigator: (handler: MainNavigatorHandler | null) => {
      registeredHandler = handler;
    },
  } as unknown as NavigationShellActions;

  const navigation: MainStackNavigationLike = {
    dispatch: mockDispatch,
    getParent: () => ({ dispatch: mockParentDispatch, getState: () => mockShellState }),
    getState: () => mockState,
  };
  const chatTabsWithRemote = {
    history: [{ key: 'chat-key', type: 'route' }],
    index: 0,
    key: 'tabs-main',
    routes: [
      {
        key: 'chat-key',
        name: '(chat)',
        state: {
          index: 1,
          key: 'stack-chat',
          routes: [
            { key: 'chat-index', name: 'index' },
            { key: 'chat-remote', name: 'remote' },
          ],
          type: 'stack',
        },
      },
    ],
  };

  beforeEach(() => {
    jest.clearAllMocks();
    registeredHandler = null;
    mockShellState = undefined;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
  });

  it('returns fallback when main stack or nested (tabs) state is unavailable', () => {
    expect(planMainNavigation(undefined, 'files')).toEqual({ type: 'fallback' });

    const missingTabsState = {
      index: 0,
      key: 'stack-main',
      routeNames: ['(tabs)'],
      routes: [{ key: 'tabs-route', name: '(tabs)' }],
      stale: false,
      type: 'stack',
    } as NonNullable<ReturnType<MainStackNavigationLike['getState']>>;

    expect(planMainNavigation(missingTabsState, 'files')).toEqual({ type: 'fallback' });
  });

  it('jumps from (chat) to target tab and treats re-tapping chat root as noop', () => {
    const mainState = makeMainWithTabs({
      history: [{ key: 'chat-key', type: 'route' }],
      index: 0,
      key: 'tabs-main',
      routeNames: ['(chat)', 'library'],
      routes: [{ key: 'chat-key', name: '(chat)' }],
      stale: false,
      type: 'tab',
    });

    expect(planMainNavigation(mainState, 'chat')).toEqual({ type: 'noop' });
    expect(planMainNavigation(mainState, 'files')).toEqual({
      actions: [{ route: 'library', target: 'tabs-main', type: 'tabJumpTo' }],
      type: 'dispatch',
    });

    mockState = wrapInDrawer(mainState);
    act(() => {
      renderer = create(
        <NavigationShellActionsContext value={actionsValue}>
          <Harness navigation={navigation} />
        </NavigationShellActionsContext>,
      );
    });

    expect(registeredHandler).not.toBeNull();
    expect(registeredHandler?.('files', mockRouter, '/library' as Href)).toBe(true);
    expect(mockDispatch).toHaveBeenCalledWith({
      ...TabActions.jumpTo('library'),
      target: 'tabs-main',
    });
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it('returns false so provider falls back when (main) nested (tabs) state is not yet mounted', () => {
    mockState = {
      index: 0,
      key: 'drawer-1',
      routeNames: ['(main)'],
      routes: [{ key: 'main-route', name: '(main)' }],
      stale: false,
      type: 'drawer',
    } as ReturnType<MainStackNavigationLike['getState']>;

    act(() => {
      renderer = create(
        <NavigationShellActionsContext value={actionsValue}>
          <Harness navigation={navigation} />
        </NavigationShellActionsContext>,
      );
    });

    expect(registeredHandler?.('files', mockRouter, '/library' as Href)).toBe(false);
    expect(mockRouter.push).not.toHaveBeenCalled();
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it('preserves /remote when re-tapping the active chat tab', () => {
    expect(planMainNavigation(makeMainWithTabs(chatTabsWithRemote), 'chat')).toEqual({
      type: 'noop',
    });
  });

  const marketplaceIndex = { key: 'index:skills-1', name: 'index', params: { agentId: 'agent-1' } };

  it.each([
    {
      id: 'agents',
      entry: 'new',
      tab: 'agents',
      href: '/agents',
      routeNames: ['index', '[agentId]/edit', 'new'],
      routes: [{ key: 'new:agents-0', name: 'new' }],
      expectedIndex: { name: 'index' },
    },
    {
      id: 'marketplace',
      entry: 'library → index',
      tab: 'skills',
      href: '/skills',
      routeNames: ['index', 'library', '[skillId]'],
      routes: [{ key: 'library:skills-0', name: 'library' }, marketplaceIndex],
      expectedIndex: marketplaceIndex,
    },
    {
      id: 'marketplace',
      entry: 'library → [skillId]',
      tab: 'skills',
      href: '/skills',
      routeNames: ['index', 'library', '[skillId]'],
      routes: [
        { key: 'library:skills-0', name: 'library' },
        { key: '[skillId]:skills-1', name: '[skillId]' },
      ],
      expectedIndex: { name: 'index' },
    },
  ] satisfies {
    id: 'agents' | 'marketplace';
    entry: string;
    tab: string;
    href: Href;
    routeNames: string[];
    routes: StackNavigationState<ParamListBase>['routes'];
    expectedIndex: { name: string; key?: string };
  }[])(
    'resets cold-entry $id ($entry) to its root on re-tap, even with an outer source key',
    ({ id, tab, href, routeNames, routes, expectedIndex }) => {
      const stack: StackNavigationState<ParamListBase> = {
        index: routes.length - 1,
        key: `stack-${tab}`,
        routeKeySeq: routes.length,
        routeNames,
        routes,
        stale: false,
        type: 'stack',
      };
      const activeStack = {
        ...stack,
        crossTabReturnEntries: routes.slice(-1).map(({ key }) => ({ key, ownRoute: true })),
      };
      mockState = wrapInDrawer(
        makeMainWithTabs({
          index: 1,
          key: 'tabs-main',
          routeNames: ['(chat)', tab],
          routes: [
            { key: 'chat-key', name: '(chat)' },
            {
              key: `${tab}-key`,
              name: tab,
              state: activeStack,
            },
          ],
          stale: false,
          type: 'tab',
        }),
      );

      act(() => {
        renderer = create(
          <NavigationShellActionsContext value={actionsValue}>
            <Harness navigation={navigation} />
          </NavigationShellActionsContext>,
        );
      });

      expect(registeredHandler?.(id, mockRouter, href)).toBe(true);
      expect(mockDispatch).toHaveBeenCalledTimes(1);
      const expectedAction = {
        ...CommonActions.reset({ ...stack, index: 0, routes: [expectedIndex] }),
        target: stack.key,
      };
      expect(mockDispatch).toHaveBeenCalledWith(expectedAction);

      const [action] = mockDispatch.mock.calls[0]!;
      const result = StackRouter({ initialRouteName: 'index' }).getStateForAction(
        activeStack,
        { ...(action as typeof expectedAction), source: 'main-route' },
        { routeNames, routeGetIdList: {} },
      );
      if (!isActionHandled(result)) throw new Error('Expected the stack to handle RESET');

      expect(result.state.index).toBe(0);
      if ('key' in expectedIndex) {
        expect(result.state.routes).toEqual([expectedIndex]);
        expect(result.state.routes[0]).toBe(marketplaceIndex);
        expect(result.state.routeKeySeq).toBe(stack.routeKeySeq);
      } else {
        expect(result.state.routes).toEqual([
          { key: expect.stringMatching(/^index:/), name: 'index' },
        ]);
        expect(result.state.routeKeySeq).toBe(stack.routeKeySeq + 1);
      }
      expect(result.state).not.toHaveProperty('crossTabReturnEntries');
    },
  );

  it('pops only the main stack when tapping chat from /scheduled-tasks above /remote', () => {
    mockState = makeMainWithTabs(chatTabsWithRemote, [
      { key: 'scheduled-tasks-key', name: 'scheduled-tasks' },
    ]);

    act(() => {
      renderer = create(
        <NavigationShellActionsContext value={actionsValue}>
          <Harness navigation={navigation} />
        </NavigationShellActionsContext>,
      );
    });

    expect(registeredHandler?.('chat', mockRouter, '/')).toBe(true);
    expect(mockDispatch).toHaveBeenCalledTimes(1);
    expect(mockDispatch).toHaveBeenCalledWith({ ...StackActions.popToTop(), target: 'stack-main' });
  });

  it('pops child stack when re-tapping active tab and replaces laterally between non-chat tabs', () => {
    mockState = wrapInDrawer(
      makeMainWithTabs({
        history: [
          { key: 'chat-key', type: 'route' },
          { key: 'agents-key', type: 'route' },
        ],
        index: 1,
        key: 'tabs-main',
        routeNames: ['(chat)', 'agents', 'skills'],
        routes: [
          { key: 'chat-key', name: '(chat)' },
          {
            key: 'agents-key',
            name: 'agents',
            state: {
              index: 1,
              key: 'stack-agents',
              routeNames: ['index', '[agentId]/edit'],
              routes: [
                { key: 'agents-idx', name: 'index' },
                { key: 'agents-edit', name: '[agentId]/edit' },
              ],
              stale: false,
              type: 'stack',
            },
          },
        ],
        stale: false,
        type: 'tab',
      }),
    );

    act(() => {
      renderer = create(
        <NavigationShellActionsContext value={actionsValue}>
          <Harness navigation={navigation} />
        </NavigationShellActionsContext>,
      );
    });

    expect(registeredHandler?.('agents', mockRouter, '/agents' as Href)).toBe(true);
    expect(mockDispatch).toHaveBeenCalledWith({
      ...StackActions.popToTop(),
      target: 'stack-agents',
    });

    mockDispatch.mockClear();
    expect(registeredHandler?.('marketplace', mockRouter, '/skills' as Href)).toBe(true);
    expect(mockDispatch).toHaveBeenCalledWith({
      ...TabActions.replace('skills'),
      target: 'tabs-main',
    });
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it('returns cleanly to chat from 1-step, 2-step (more -> library), and cold-started tabs', () => {
    const oneStep = makeMainWithTabs({
      history: [
        { key: 'chat-key', type: 'route' },
        { key: 'agents-key', type: 'route' },
      ],
      index: 1,
      key: 'tabs-main',
      routes: [
        { key: 'chat-key', name: '(chat)' },
        { key: 'agents-key', name: 'agents' },
      ],
    });
    expect(planMainNavigation(oneStep, 'chat')).toEqual({
      actions: [{ count: 1, target: 'tabs-main', type: 'tabGoBack' }],
      type: 'dispatch',
    });

    const twoSteps = makeMainWithTabs({
      history: [
        { key: 'chat-key', type: 'route' },
        { key: 'more-key', type: 'route' },
        { key: 'lib-key', type: 'route' },
      ],
      index: 2,
      key: 'tabs-main',
      routes: [
        { key: 'chat-key', name: '(chat)' },
        { key: 'more-key', name: 'more' },
        { key: 'lib-key', name: 'library' },
      ],
    });
    expect(planMainNavigation(twoSteps, 'chat')).toEqual({
      actions: [{ count: 2, target: 'tabs-main', type: 'tabGoBack' }],
      type: 'dispatch',
    });

    const coldStarted = makeMainWithTabs({
      history: [{ key: 'agents-key', type: 'route' }],
      index: 0,
      key: 'tabs-main',
      routes: [{ key: 'agents-key', name: 'agents' }],
    });
    expect(planMainNavigation(coldStarted, 'chat')).toEqual({
      actions: [{ route: '(chat)', target: 'tabs-main', type: 'tabReplace' }],
      type: 'dispatch',
    });

    mockState = wrapInDrawer(twoSteps);
    act(() => {
      renderer = create(
        <NavigationShellActionsContext value={actionsValue}>
          <Harness navigation={navigation} />
        </NavigationShellActionsContext>,
      );
    });
    expect(registeredHandler?.('chat', mockRouter, '/' as Href)).toBe(true);
    expect(mockDispatch).toHaveBeenCalledTimes(2);
    expect(mockDispatch).toHaveBeenNthCalledWith(1, {
      ...CommonActions.goBack(),
      target: 'tabs-main',
    });
    expect(mockDispatch).toHaveBeenNthCalledWith(2, {
      ...CommonActions.goBack(),
      target: 'tabs-main',
    });
  });

  it('handles unpinned navigation history cleanly when returning to more or switching from library to plugins', () => {
    mockState = wrapInDrawer(
      makeMainWithTabs({
        history: [
          { key: 'chat-key', type: 'route' },
          { key: 'more-key', type: 'route' },
          { key: 'lib-key', type: 'route' },
        ],
        index: 2,
        key: 'tabs-main',
        routes: [
          { key: 'chat-key', name: '(chat)' },
          { key: 'more-key', name: 'more' },
          { key: 'lib-key', name: 'library' },
        ],
      }),
    );

    act(() => {
      renderer = create(
        <NavigationShellActionsContext value={actionsValue}>
          <Harness navigation={navigation} />
        </NavigationShellActionsContext>,
      );
    });

    expect(registeredHandler?.('plugins', mockRouter, '/plugins' as Href)).toBe(true);
    expect(mockDispatch).toHaveBeenCalledTimes(2);
    expect(mockDispatch).toHaveBeenNthCalledWith(1, {
      ...CommonActions.goBack(),
      target: 'tabs-main',
    });
    expect(mockDispatch).toHaveBeenNthCalledWith(2, {
      ...TabActions.replace('plugins'),
      target: 'tabs-main',
    });

    mockDispatch.mockClear();
    expect(registeredHandler?.('more', mockRouter, '/more' as Href)).toBe(true);
    expect(mockDispatch).toHaveBeenCalledTimes(1);
    expect(mockDispatch).toHaveBeenCalledWith({
      ...CommonActions.goBack(),
      target: 'tabs-main',
    });
  });

  it('updates (tabs) before popping (main) Stack overlays such as trash', () => {
    mockState = makeMainWithTabs(
      {
        history: [
          { key: 'chat-key', type: 'route' },
          { key: 'lib-key', type: 'route' },
        ],
        index: 1,
        key: 'tabs-main',
        routes: [
          { key: 'chat-key', name: '(chat)' },
          { key: 'lib-key', name: 'library' },
        ],
      },
      [{ key: 'trash-key', name: 'trash' }],
    );

    act(() => {
      renderer = create(
        <NavigationShellActionsContext value={actionsValue}>
          <Harness navigation={navigation} />
        </NavigationShellActionsContext>,
      );
    });

    expect(registeredHandler?.('files', mockRouter, '/library' as Href)).toBe(true);
    expect(mockDispatch).toHaveBeenCalledTimes(1);
    expect(mockDispatch).toHaveBeenCalledWith({
      ...StackActions.popToTop(),
      target: 'stack-main',
    });

    mockDispatch.mockClear();
    expect(registeredHandler?.('agents', mockRouter, '/agents' as Href)).toBe(true);
    expect(mockDispatch).toHaveBeenCalledTimes(2);
    expect(mockDispatch).toHaveBeenNthCalledWith(1, {
      ...TabActions.replace('agents'),
      target: 'tabs-main',
    });
    expect(mockDispatch).toHaveBeenNthCalledWith(2, {
      ...StackActions.popToTop(),
      target: 'stack-main',
    });

    mockDispatch.mockClear();
    expect(registeredHandler?.('chat', mockRouter, '/' as Href)).toBe(true);
    expect(mockDispatch).toHaveBeenCalledTimes(2);
    expect(mockDispatch).toHaveBeenNthCalledWith(1, {
      ...CommonActions.goBack(),
      target: 'tabs-main',
    });
    expect(mockDispatch).toHaveBeenNthCalledWith(2, {
      ...StackActions.popToTop(),
      target: 'stack-main',
    });
  });

  it('switches from Settings by preparing (tabs) before popping the outer shell stack', () => {
    const chatOnlyTabs = {
      history: [{ key: 'chat-key', type: 'route' }],
      index: 0,
      key: 'tabs-main',
      routes: [{ key: 'chat-key', name: '(chat)' }],
    };
    const drawingsTabs = {
      history: [
        { key: 'chat-key', type: 'route' },
        { key: 'drawings-key', type: 'route' },
      ],
      index: 1,
      key: 'tabs-main',
      routes: [
        { key: 'chat-key', name: '(chat)' },
        { key: 'drawings-key', name: 'drawings' },
      ],
    };
    mockState = makeMainWithTabs(drawingsTabs);
    mockShellState = {
      index: 1,
      key: 'stack-shell',
      routes: [
        { key: 'content', name: '(content)' },
        {
          key: 'settings',
          name: 'settings',
          state: { key: 'stack-settings', index: 1, routes: [] },
        },
      ],
    } as NonNullable<typeof mockShellState>;

    act(() => {
      renderer = create(
        <NavigationShellActionsContext value={actionsValue}>
          <Harness navigation={navigation} />
        </NavigationShellActionsContext>,
      );
    });

    expect(registeredHandler?.('settings', mockRouter, '/settings')).toBe(true);
    expect(mockParentDispatch).toHaveBeenCalledWith({
      ...StackActions.popToTop(),
      target: 'stack-settings',
    });
    expect(mockRouter.push).not.toHaveBeenCalled();

    expect(registeredHandler?.('agents', mockRouter, '/agents')).toBe(true);
    expect(mockDispatch).toHaveBeenCalledWith({
      ...TabActions.replace('agents'),
      target: 'tabs-main',
    });
    expect(mockParentDispatch).toHaveBeenLastCalledWith({
      ...StackActions.popToTop(),
      target: 'stack-shell',
    });
    expect(mockDispatch.mock.invocationCallOrder[0]).toBeLessThan(
      mockParentDispatch.mock.invocationCallOrder[1],
    );

    mockDispatch.mockClear();
    mockParentDispatch.mockClear();
    expect(registeredHandler?.('chat', mockRouter, '/')).toBe(true);
    expect(mockDispatch).toHaveBeenCalledWith({
      ...CommonActions.goBack(),
      target: 'tabs-main',
    });
    expect(mockParentDispatch).toHaveBeenLastCalledWith({
      ...StackActions.popToTop(),
      target: 'stack-shell',
    });

    mockDispatch.mockClear();
    mockParentDispatch.mockClear();
    mockState = makeMainWithTabs(chatOnlyTabs);
    expect(registeredHandler?.('files', mockRouter, '/library')).toBe(true);
    expect(mockDispatch).toHaveBeenCalledWith({
      ...TabActions.jumpTo('library'),
      target: 'tabs-main',
    });
    expect(mockParentDispatch).toHaveBeenLastCalledWith({
      ...StackActions.popToTop(),
      target: 'stack-shell',
    });

    mockState = undefined;
    expect(registeredHandler?.('files', mockRouter, '/library')).toBe(true);
    expect(mockRouter.dismissTo).toHaveBeenCalledWith('/library');

    mockShellState = { ...mockShellState, index: 0 };
    expect(registeredHandler?.('settings', mockRouter, '/settings')).toBe(true);
    expect(mockRouter.push).toHaveBeenCalledWith('/settings');
  });
});
