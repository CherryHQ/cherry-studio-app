import { resolveNavigationDestination } from 'expo-router/build/global-state/resolveNavigationDestination';
import type { RouterRegistryEntry } from 'expo-router/build/global-state/routerRegistry';
import type { RouteNode } from 'expo-router/build/Route';
import {
  CommonActions,
  isActionHandled,
  type NavigationAction,
  type NavigationState,
  type ParamListBase,
  RouterActionHandling,
  StackActions,
  type StackNavigationState,
  StackRouter,
  TabActions,
  TabRouter,
} from 'expo-router/react-navigation';

import { mainTabsRouterOverride } from '../mainTabsRouter';

const tabRouter = TabRouter({ backBehavior: 'history', initialRouteName: '(chat)' });
const router = { ...tabRouter, ...mainTabsRouterOverride(tabRouter) };
const stackRouter = StackRouter({ initialRouteName: 'index' });
type TabsState = Parameters<typeof router.getStateForAction>[0];
type StackState = StackNavigationState<ParamListBase>;

const routeNames = ['(chat)', 'agents', 'skills', 'more', 'plugins'];
const routerOptions = { routeNames, routeGetIdList: {} };
const chatRoute = { key: 'chat-key', name: '(chat)' };
const moreRoute = { key: 'more-key', name: 'more' };
const pluginsRoute = { key: 'plugins-key', name: 'plugins' };

function createTabsState(routes: TabsState['routes']): TabsState {
  return {
    key: 'main-tabs',
    type: 'tab',
    stale: false,
    index: routes.length - 1,
    routeKeySeq: routes.length,
    routeNames,
    routes,
    history: routes.map(({ key }) => ({ key, type: 'route' })),
  };
}

function createModuleStack(key: string, child?: string): StackState {
  const names = child ? ['index', child] : ['index'];
  const parentChain = key.replace(/^navigator:/, '');
  return {
    key,
    type: 'stack',
    stale: false,
    index: names.length - 1,
    routeKeySeq: names.length,
    routeNames: names,
    routes: names.map((name, index) => ({ key: `${name}:${parentChain}-${index}`, name })),
  };
}

function createColdAgentsStack(name: 'new' | '[agentId]/edit' = 'new'): NavigationState {
  return {
    key: 'navigator:0-0-0-1',
    stale: false,
    index: 0,
    routeKeySeq: 1,
    routeNames: ['index', '[agentId]/edit', 'new'],
    routes: [
      {
        key: `${name}:0-0-0-1-0`,
        name,
        params: name === 'new' ? { startChat: 'true' } : { agentId: 'agent-1' },
      },
    ],
  };
}

const agentsIndex = { key: 'index:0-0-0-1-1', name: 'index' };

function createRouteNode(route: string, children: RouteNode[] = []): RouteNode {
  return {
    children,
    contextKey: children.length ? `./${route}/_layout.tsx` : `./${route}.tsx`,
    dynamic: null,
    loadRoute: () => ({}),
    route,
    type: children.length ? 'layout' : 'route',
  };
}

function reduce(state: TabsState, action: NavigationAction): TabsState {
  const result = router.getStateForAction(state, action, routerOptions);
  if (!isActionHandled(result)) {
    throw new Error(`Expected ${action.type} to be handled`);
  }
  return result.state;
}

describe('mainTabsRouterOverride', () => {
  it('dismisses agents to chat with the agentId and keeps the agents root mounted', () => {
    const agentsStack = createModuleStack('stack-agents', 'new');
    const agentsRoute = { key: 'agents-key', name: 'agents', state: agentsStack };
    const state = createTabsState([chatRoute, agentsRoute]);
    const action = StackActions.popTo('(chat)');
    const chatState = { routes: [{ name: 'index', params: { agentId: 'agent-1' } }] };

    const nextState = reduce(state, {
      ...action,
      target: state.key,
      payload: {
        ...action.payload,
        state: { ...chatState, __internal__routerActionState: true },
      },
    });

    expect(nextState.index).toBe(0);
    expect(nextState.routes[0]).toEqual({ ...chatRoute, state: chatState });
    expect(nextState.routes[1]).toEqual({
      ...agentsRoute,
      state: { ...agentsStack, index: 0, routes: agentsStack.routes.slice(0, 1) },
    });
    expect(nextState.history).toEqual([{ key: chatRoute.key, type: 'route' }]);
    expect(state.index).toBe(1);
    expect(state.history).toEqual([
      { key: chatRoute.key, type: 'route' },
      { key: agentsRoute.key, type: 'route' },
    ]);
    expect(state.routes[0]?.state).toBeUndefined();
    expect(state.routes[1]?.state).toBe(agentsStack);
    expect(agentsStack.index).toBe(1);
    expect(agentsStack.routes.map(({ name }) => name)).toEqual(['index', 'new']);
  });

  it('dismisses cold-entry agents/new to chat and restores the agents index', () => {
    const agentsStack = createColdAgentsStack();
    const state = {
      ...createTabsState([chatRoute, { key: 'agents-key', name: 'agents', state: agentsStack }]),
      history: undefined,
    };

    const nextState = reduce(state, { ...StackActions.popTo('(chat)'), target: state.key });

    expect(nextState.routes[nextState.index]).toBe(chatRoute);
    expect(nextState.history).toEqual([{ key: chatRoute.key, type: 'route' }]);
    expect(nextState.routes[1]?.state).toEqual({
      ...agentsStack,
      index: 0,
      routes: [agentsIndex],
      routeKeySeq: 2,
    });
  });

  it.each(['new', '[agentId]/edit'] as const)(
    'goes back to chat and restores the agents index after cold entry on %s',
    (name) => {
      const agentsStack = createColdAgentsStack(name);
      const state = createTabsState([
        chatRoute,
        { key: 'agents-key', name: 'agents', state: agentsStack },
      ]);

      const nextState = reduce(state, CommonActions.goBack());

      expect(nextState.routes[nextState.index]).toBe(chatRoute);
      expect(nextState.history).toEqual([{ key: chatRoute.key, type: 'route' }]);
      expect(nextState.routes[1]?.state).toEqual({
        ...agentsStack,
        routes: [agentsIndex],
        routeKeySeq: 2,
      });
    },
  );

  it('restores the agents index when the dock switches away from cold-entry agents/new', () => {
    const agentsStack = createColdAgentsStack();
    const state = createTabsState([
      chatRoute,
      { key: 'agents-key', name: 'agents', state: agentsStack },
    ]);

    const nextState = reduce(state, TabActions.replace('skills'));

    expect(nextState.routes[nextState.index]?.name).toBe('skills');
    expect(nextState.routes[1]?.state).toEqual({
      ...agentsStack,
      routes: [agentsIndex],
      routeKeySeq: 2,
    });
  });

  it.each([CommonActions.goBack(), TabActions.replace('skills')])(
    'keeps the mounted agents detail stack when leaving via $type',
    (action) => {
      const agentsStack = createModuleStack('stack-agents', '[agentId]/edit');
      const state = createTabsState([
        chatRoute,
        { key: 'agents-key', name: 'agents', state: agentsStack },
      ]);

      const nextState = reduce(state, action);

      expect(nextState.routes[nextState.index]?.name).not.toBe('agents');
      expect(nextState.routes[1]?.state).toBe(agentsStack);
    },
  );

  it('returns to the unsaved cold-entry agents/new form after pushing the skills library', () => {
    const agentsStack = createColdAgentsStack();
    const agentsRoute = { key: 'agents:0-0-0-1', name: 'agents', state: agentsStack };
    const state = { ...createTabsState([chatRoute, agentsRoute]), key: 'navigator:0-0-0' };
    const action = resolveNavigationDestination({
      action: { type: 'PUSH', payload: {} },
      navigationState: state,
      registry: new Map(),
      routeNode: createRouteNode('(tabs)', [
        createRouteNode('skills', [createRouteNode('index'), createRouteNode('library')]),
      ]),
      targetState: { routes: [{ name: 'skills', state: { routes: [{ name: 'library' }] } }] },
    });

    const skills = reduce(state, action);
    expect(skills.routes[skills.index]).toMatchObject({
      name: 'skills',
      state: { index: 0, routes: [{ name: 'library' }] },
    });
    expect(skills.routes[1]).toBe(agentsRoute);

    const back = reduce(skills, CommonActions.goBack());
    expect(back.routes[back.index]).toBe(agentsRoute);
  });

  it('dismisses the skills library to chat with the composer handoff', () => {
    const skillsStack = createModuleStack('stack-skills', 'library');
    const state = createTabsState([
      chatRoute,
      { key: 'skills-key', name: 'skills', state: skillsStack },
    ]);
    const action = StackActions.popTo('(chat)');
    const chatState = { routes: [{ name: 'index', params: { composerHandoff: 'handoff-1' } }] };

    const nextState = reduce(state, {
      ...action,
      payload: {
        ...action.payload,
        state: { ...chatState, __internal__routerActionState: true },
      },
    });

    expect(nextState.index).toBe(0);
    expect(nextState.routes[0]?.state).toEqual(chatState);
    expect(nextState.routes[1]?.state).toEqual({
      ...skillsStack,
      index: 0,
      routes: skillsStack.routes.slice(0, 1),
    });
  });

  it('dismisses plugins back to more and keeps plugins mounted', () => {
    const state = createTabsState([chatRoute, moreRoute, pluginsRoute]);

    const nextState = reduce(state, StackActions.popTo('more'));

    expect(nextState.index).toBe(1);
    expect(nextState.routes[1]?.key).toBe(moreRoute.key);
    expect(nextState.routes[2]).toBe(pluginsRoute);
    expect(nextState.history).toEqual([
      { key: chatRoute.key, type: 'route' },
      { key: moreRoute.key, type: 'route' },
    ]);
  });

  it('leaves POP_TO unhandled when it targets another navigator', () => {
    const state = createTabsState([chatRoute, pluginsRoute]);
    const action = { ...StackActions.popTo('(chat)'), target: 'other-navigator' };

    expect(router.getStateForAction(state, action, routerOptions)).toBe(
      RouterActionHandling.Unhandled,
    );
  });

  it('seeds declared-route history for a cold-start plugins deep link and goes back once to chat', () => {
    const coldState = { ...createTabsState([chatRoute, pluginsRoute]), history: undefined };
    const state = router.getStateForDeclaredRoutes(coldState, routeNames);

    expect(coldState.history).toBeUndefined();
    expect(state.history).toEqual([
      { key: chatRoute.key, type: 'route' },
      { key: pluginsRoute.key, type: 'route' },
    ]);

    const back = CommonActions.goBack();
    const nextState = reduce(state, back);
    expect(nextState.index).toBe(0);
    expect(nextState.history).toEqual([{ key: chatRoute.key, type: 'route' }]);
    expect(router.getStateForAction(nextState, back, routerOptions)).toBe(
      RouterActionHandling.Unhandled,
    );
  });

  it('goes back to chat from a cold-start deep link before declared routes are read', () => {
    const state = { ...createTabsState([chatRoute, pluginsRoute]), history: undefined };

    const nextState = reduce(state, CommonActions.goBack());

    expect(nextState.index).toBe(0);
    expect(nextState.history).toEqual([{ key: chatRoute.key, type: 'route' }]);
  });

  it('goes back through more before chat after regular navigation to plugins', () => {
    const chat = createTabsState([chatRoute]);
    const more = reduce(chat, CommonActions.navigate('more'));
    const plugins = reduce(more, CommonActions.navigate('plugins'));
    const back = CommonActions.goBack();

    const backToMore = reduce(plugins, back);
    expect(backToMore.routes[backToMore.index]?.name).toBe('more');

    const backToChat = reduce(backToMore, back);
    expect(backToChat.routes[backToChat.index]).toBe(chatRoute);
    expect(backToChat.history).toEqual([{ key: chatRoute.key, type: 'route' }]);
  });

  it.each([
    { name: 'plugins', detail: '[pluginId]', params: {} },
    { name: 'skills', detail: '[skillId]', params: { agentId: 'agent-1' } },
  ])(
    'opens /$name at the mounted index and goes back to more in one action',
    ({ name, detail, params }) => {
      const chat = { key: '(chat):0-0-0-0', name: '(chat)' };
      const more = {
        key: 'more:0-0-0-1',
        name: 'more',
        state: createModuleStack('navigator:0-0-0-1'),
      };
      const stack = createModuleStack('navigator:0-0-0-2', detail);
      const [root, ...details] = stack.routes;
      const destination = {
        key: `${name}:0-0-0-2`,
        name,
        state: {
          ...stack,
          routes: [
            { ...root, params: name === 'skills' ? { sessionId: 'session-0' } : undefined },
            ...details,
          ],
        },
      };
      const state = {
        ...createTabsState([chat, more, destination]),
        key: 'navigator:0-0-0',
        index: 1,
        history: createTabsState([chat, more]).history,
      };
      const stackOptions = { routeNames: destination.state.routeNames, routeGetIdList: {} };
      const stackEntry: RouterRegistryEntry = {
        reduce: (state, action) =>
          stackRouter.getStateForAction(
            state as StackState,
            action as Parameters<typeof stackRouter.getStateForAction>[1],
            { routeNames: state.routeNames, routeGetIdList: {} },
          ),
        getStateForRouteFocus: (state, key) =>
          stackRouter.getStateForRouteFocus(state as StackState, key),
        shouldActionChangeFocus: stackRouter.shouldActionChangeFocus,
      };
      const registry = new Map<string, RouterRegistryEntry>([
        [
          state.key,
          {
            reduce: (state, action) =>
              router.getStateForAction(state as TabsState, action, routerOptions),
            getStateForRouteFocus: (state, key) =>
              router.getStateForRouteFocus(state as TabsState, key),
            shouldActionChangeFocus: router.shouldActionChangeFocus,
          },
        ],
        [destination.state.key, stackEntry],
        [more.state.key, stackEntry],
      ]);
      const routeNode = createRouteNode('(tabs)', [
        createRouteNode('(chat)', [createRouteNode('index')]),
        createRouteNode('more', [createRouteNode('index')]),
        createRouteNode('plugins', [createRouteNode('index'), createRouteNode('[pluginId]')]),
        createRouteNode('skills', [createRouteNode('index'), createRouteNode('[skillId]')]),
      ]);
      const resolved = resolveNavigationDestination({
        action: { type: 'PUSH', payload: {} },
        navigationState: state,
        registry,
        routeNode,
        targetState: { routes: [{ name, state: { routes: [{ name: 'index', params }] } }] },
      });
      expect(resolved.target).toBe(state.key);
      expect(resolved.payload.state?.routes.map((route) => route.name)).toEqual([
        'index',
        detail,
        'index',
      ]);

      const nextState = reduce(state, resolved);
      const focused = nextState.routes[nextState.index];
      expect(focused?.key).toBe(destination.key);
      expect(focused?.state).toMatchObject({
        index: 0,
        routeKeySeq: 3,
      });
      expect(focused?.state?.routes).toEqual([{ key: root.key, name: 'index', params }]);
      expect(nextState.history).toEqual(
        [chat, more, destination].map(({ key }) => ({ key, type: 'route' })),
      );

      const back = CommonActions.goBack();
      expect(stackRouter.getStateForAction(focused?.state as StackState, back, stackOptions)).toBe(
        RouterActionHandling.Unhandled,
      );
      const backToMore = reduce(nextState, back);
      expect(backToMore.routes[backToMore.index]).toBe(more);
    },
  );
});
