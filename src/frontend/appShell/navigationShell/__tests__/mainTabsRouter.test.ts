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

import {
  mainModuleStackRouterOverride,
  mainTabsRouterOverride,
  getCrossTabReturnKey,
} from '../mainTabsRouter';

const tabRouter = TabRouter({ backBehavior: 'history', initialRouteName: '(chat)' });
const router = { ...tabRouter, ...mainTabsRouterOverride(tabRouter) };
const stackRouter = StackRouter({ initialRouteName: 'index' });
const moduleStackRouter = { ...stackRouter, ...mainModuleStackRouterOverride(stackRouter) };
type TabsState = Parameters<typeof router.getStateForAction>[0];
type StackState = StackNavigationState<ParamListBase>;

const routeNames = ['(chat)', 'agents', 'skills', 'more', 'plugins'];
const routerOptions = { routeNames, routeGetIdList: {} };
const chatRoute = { key: '(chat):0', name: '(chat)' };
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

function reduceModuleStack(state: StackState, action: NavigationAction) {
  return moduleStackRouter.getStateForAction(state, action, {
    routeNames: state.routeNames,
    routeGetIdList: {
      '[agentId]/edit': ({ params }) =>
        typeof params?.agentId === 'string' ? params.agentId : undefined,
    },
  });
}

const stackEntry: RouterRegistryEntry = {
  reduce: (state, action) => reduceModuleStack(state as StackState, action),
  getStateForRouteFocus: (state, key) =>
    moduleStackRouter.getStateForRouteFocus(state as StackState, key),
  shouldActionChangeFocus: moduleStackRouter.shouldActionChangeFocus,
};

const tabsEntry: RouterRegistryEntry = {
  reduce: (state, action) => router.getStateForAction(state as TabsState, action, routerOptions),
  getStateForRouteFocus: (state, key) => router.getStateForRouteFocus(state as TabsState, key),
  shouldActionChangeFocus: router.shouldActionChangeFocus,
};

const tabsNode = createRouteNode('(tabs)', [
  createRouteNode(
    '(chat)',
    ['index', 'remote'].map((name) => createRouteNode(name)),
  ),
  createRouteNode(
    'agents',
    ['index', 'new', '[agentId]/edit'].map((name) => createRouteNode(name)),
  ),
  createRouteNode(
    'skills',
    ['index', 'library', '[skillId]'].map((name) => createRouteNode(name)),
  ),
]);

function createChatWithAgents(mountAgents = true): TabsState {
  const chat = { key: '(chat):0-0-0-0', name: '(chat)' };
  const agents = {
    key: 'agents:0-0-0-1',
    name: 'agents',
    state: {
      ...createModuleStack('navigator:0-0-0-1'),
      routeNames: ['index', 'new', '[agentId]/edit'],
    },
  };
  const state = createTabsState(mountAgents ? [chat, agents] : [chat]);
  return { ...state, key: 'navigator:0-0-0', index: 0, history: state.history?.slice(0, 1) };
}

function resolveDestination(
  options: Parameters<typeof resolveNavigationDestination>[0],
): NonNullable<ReturnType<typeof resolveNavigationDestination>> {
  const action = resolveNavigationDestination(options);
  if (!action) throw new Error('Expected navigation destination to resolve');
  return action;
}

function pushModuleScreen(
  state: TabsState,
  tab: string,
  screen: string,
  params?: Record<string, string>,
): TabsState {
  const action = resolveDestination({
    action: { type: 'PUSH', payload: {} },
    navigationState: state,
    registry: createTabsRegistry(state),
    routeNode: tabsNode,
    targetState: { routes: [{ name: tab, state: { routes: [{ name: screen, params }] } }] },
  });
  if (action.target === state.key) return reduce(state, action);

  const tabRoute = state.routes[state.index];
  const result = reduceModuleStack(getModuleStack(state, tab), action);
  if (!isActionHandled(result)) throw new Error(`Expected ${screen} to be pushed`);
  const routes = state.routes.slice();
  routes[state.index] = { ...tabRoute, state: result.state };
  return { ...state, routes };
}

function createTabsRegistry(state: TabsState) {
  const registry = new Map([[state.key, tabsEntry]]);
  for (const { state: stack } of state.routes) {
    if (stack?.stale === false) registry.set(stack.key, stackEntry);
  }
  return registry;
}

function getModuleStack(tabs: TabsState, name: string): StackState {
  const stack = tabs.routes.find((route) => route.name === name)?.state;
  if (stack?.stale !== false) throw new Error(`Expected the ${name} stack to be mounted`);
  return stack as StackState;
}

function createSkillLibraryOverAgents() {
  const chatStack = createModuleStack('stack-chat', 'remote');
  const agentsStack = createModuleStack('stack-agents', '[agentId]/edit');
  const tabs = createTabsState([
    { ...chatRoute, state: chatStack },
    { key: 'agents-key', name: 'agents', state: agentsStack },
  ]);
  return pushModuleScreen(tabs, 'skills', 'library');
}

describe('mainTabsRouterOverride', () => {
  it.each([
    { type: 'NAVIGATE', payload: { name: '(chat)', pop: true } },
    { type: 'NAVIGATE', payload: { name: '(chat)' } },
    TabActions.replace('(chat)'),
  ])('clears intervening tab history on $type to chat', (action) => {
    const state = createSkillLibraryOverAgents();

    const next = reduce(state, action);

    expect(next.routes[next.index]?.key).toBe(chatRoute.key);
    expect(next.history).toEqual([{ type: 'route', key: chatRoute.key }]);
    expect(getModuleStack(next, '(chat)')).toBe(getModuleStack(state, '(chat)'));
    expect(getModuleStack(next, 'agents').routes).toEqual(
      getModuleStack(state, 'agents').routes.slice(0, 1),
    );
    expect(getModuleStack(next, 'skills').routes.map(({ name }) => name)).toEqual(['index']);
  });

  it('dismisses outer Settings to Remote Chat and resets the intervening agents tab', () => {
    const chatStack = createModuleStack('stack-chat', 'remote');
    const agentsStack = createModuleStack('stack-agents', '[agentId]/edit');
    const tabs = createTabsState([
      { ...chatRoute, state: chatStack },
      { key: 'agents-key', name: 'agents', state: agentsStack },
    ]);
    const main = createModuleStack('stack-main');
    const mainState = {
      ...main,
      routeNames: ['(tabs)'],
      routes: [{ ...main.routes[0]!, name: '(tabs)', state: tabs }],
    };
    const shell = createModuleStack('stack-shell', 'settings');
    const shellState = {
      ...shell,
      routeNames: ['(main)', 'settings'],
      routes: [{ ...shell.routes[0]!, name: '(main)', state: mainState }, shell.routes[1]!],
    };
    const registry = createTabsRegistry(tabs);
    registry.set(shellState.key, stackEntry);
    registry.set(mainState.key, stackEntry);
    const remoteParams = { sessionId: 'remote-session-1' };
    const chatTarget = {
      name: '(chat)',
      state: { routes: [{ name: 'remote', params: remoteParams }] },
    };
    const tabsTarget = { name: '(tabs)', state: { routes: [chatTarget] } };
    const action = resolveDestination({
      action: { type: 'NAVIGATE', payload: { pop: true } },
      navigationState: shellState,
      registry,
      routeNode: createRouteNode('shell', [
        createRouteNode('(main)', [tabsNode]),
        createRouteNode('settings'),
      ]),
      targetState: { routes: [{ name: '(main)', state: { routes: [tabsTarget] } }] },
    });
    const result = reduceModuleStack(shellState, action);
    if (!isActionHandled(result)) throw new Error('Expected Settings to be dismissed');

    expect(result.state.routes.map(({ name }) => name)).toEqual(['(main)']);
    const nextTabs = result.state.routes[0]?.state?.routes[0]?.state as TabsState;
    expect(nextTabs.history).toEqual([{ type: 'route', key: chatRoute.key }]);
    expect(getModuleStack(nextTabs, 'agents').routes).toEqual(agentsStack.routes.slice(0, 1));
    const nextChat = getModuleStack(nextTabs, '(chat)');
    expect(nextTabs.routes[nextTabs.index]?.key).toBe(chatRoute.key);
    expect(nextChat.routes[nextChat.index]).toMatchObject({
      key: chatStack.routes[1]?.key,
      name: 'remote',
      params: remoteParams,
    });
  });

  it('dismisses to local chat with a single index after entering Remote Chat cold', () => {
    const chatStack = createModuleStack('stack-chat', 'remote');
    const state = createTabsState([
      { ...chatRoute, state: { ...chatStack, index: 0, routes: chatStack.routes.slice(1) } },
      moreRoute,
    ]);
    const action = resolveDestination({
      action: { type: 'NAVIGATE', payload: { pop: true } },
      navigationState: state,
      registry: createTabsRegistry(state),
      routeNode: tabsNode,
      targetState: { routes: [{ name: '(chat)', state: { routes: [{ name: 'index' }] } }] },
    });

    const nextChat = getModuleStack(reduce(state, action), '(chat)');

    expect(nextChat.index).toBe(0);
    expect(nextChat.routes.map(({ name }) => name)).toEqual(['index']);
  });

  it('navigates from agents to local chat without pop:true, clears tab history, and leaves GO_BACK unhandled', () => {
    const chatStack = createModuleStack('stack-chat');
    const agentsStack = createModuleStack('stack-agents');
    const params = { agentId: 'agent-1' };
    const state = createTabsState([
      { ...chatRoute, state: chatStack },
      { key: 'agents-key', name: 'agents', state: agentsStack },
    ]);
    const action = resolveDestination({
      action: { type: 'NAVIGATE', payload: {} },
      navigationState: state,
      registry: createTabsRegistry(state),
      routeNode: tabsNode,
      targetState: { routes: [{ name: '(chat)', state: { routes: [{ name: 'index', params }] } }] },
    });
    expect(action.type).toBe('NAVIGATE');
    expect(action.payload).not.toHaveProperty('pop', true);

    const next = reduce(state, action);

    expect(next.index).toBe(0);
    expect(next.history).toEqual([{ type: 'route', key: chatRoute.key }]);
    expect(getModuleStack(next, '(chat)')).toMatchObject({
      index: 0,
      routes: [{ ...chatStack.routes[0], params }],
    });
    expect(getModuleStack(next, 'agents')).toBe(agentsStack);
    expect(router.getStateForAction(next, CommonActions.goBack(), routerOptions)).toBe(
      RouterActionHandling.Unhandled,
    );
  });

  it('navigates from agents to local chat after Remote Chat without pop:true and does not return to agents on GO_BACK', () => {
    const chatStack = createModuleStack('stack-chat', 'remote');
    const agentsStack = createModuleStack('stack-agents');
    const params = { agentId: 'agent-1' };
    const state = createTabsState([
      { ...chatRoute, state: chatStack },
      { key: 'agents-key', name: 'agents', state: agentsStack },
    ]);
    const action = resolveDestination({
      action: { type: 'NAVIGATE', payload: {} },
      navigationState: state,
      registry: createTabsRegistry(state),
      routeNode: tabsNode,
      targetState: { routes: [{ name: '(chat)', state: { routes: [{ name: 'index', params }] } }] },
    });
    expect(action.type).toBe('NAVIGATE');
    expect(action.payload).not.toHaveProperty('pop', true);

    const next = reduce(state, action);

    expect(next.index).toBe(0);
    expect(next.history).toEqual([{ type: 'route', key: chatRoute.key }]);
    expect(getModuleStack(next, '(chat)')).toMatchObject({
      index: 0,
      routes: [{ ...chatStack.routes[0], params }],
    });
    expect(router.getStateForAction(next, CommonActions.goBack(), routerOptions)).toBe(
      RouterActionHandling.Unhandled,
    );
  });

  it('replaces the skills library with local chat and delivers the composer handoff at index', () => {
    const state = createSkillLibraryOverAgents();
    const chatStack = getModuleStack(state, '(chat)');
    const params = { agentId: 'agent-1', composerHandoff: 'handoff-1' };
    const action = resolveDestination({
      action: { type: 'REPLACE', payload: {} },
      navigationState: state,
      registry: createTabsRegistry(state),
      routeNode: tabsNode,
      targetState: { routes: [{ name: '(chat)', state: { routes: [{ name: 'index', params }] } }] },
    });
    expect(action.payload.state?.routes.map(({ name }) => name)).toEqual([
      'index',
      'remote',
      'index',
    ]);

    const next = reduce(state, action);

    expect(next.routes[next.index]?.key).toBe(chatRoute.key);
    expect(next.history).toEqual([{ type: 'route', key: chatRoute.key }]);
    expect(getModuleStack(next, '(chat)')).toMatchObject({
      index: 0,
      routes: [{ ...chatStack.routes[0], params }],
    });
    for (const name of ['agents', 'skills']) {
      const stack = getModuleStack(next, name);
      expect(stack.index).toBe(0);
      expect(stack.routes.map((route) => route.name)).toEqual(['index']);
    }
  });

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
    const action = resolveDestination({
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

  it.each([StackActions.popTo('more'), { type: 'NAVIGATE', payload: { name: 'more', pop: true } }])(
    'dismisses plugins back to more and keeps plugins mounted on $type',
    (action) => {
      const state = createTabsState([chatRoute, moreRoute, pluginsRoute]);

      const nextState = reduce(state, action);

      expect(nextState.index).toBe(1);
      expect(nextState.routes[1]?.key).toBe(moreRoute.key);
      expect(nextState.routes[2]).toBe(pluginsRoute);
      expect(nextState.history).toEqual([
        { key: chatRoute.key, type: 'route' },
        { key: moreRoute.key, type: 'route' },
      ]);
    },
  );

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

  it('keeps a single return to chat when a link opens a module root', () => {
    const current = createTabsState([chatRoute]);
    const linked = reduce(current, { type: 'NAVIGATE', payload: { name: 'plugins', pop: true } });
    expect(linked.routes[linked.index]?.name).toBe('plugins');
    const returned = reduce(linked, CommonActions.goBack());
    expect(returned.routes[returned.index]).toBe(chatRoute);
    expect(returned.history).toEqual(current.history);
  });

  it.each([false, true])(
    'preserves the chat return path for an incoming link (module mounted: %s)',
    (mounted) => {
      const state = createChatWithAgents(mounted);
      const chat = { ...state.routes[0]!, state: createModuleStack('stack-chat', 'remote') };
      const current = { ...state, routes: [chat, ...state.routes.slice(1)] };
      const action = resolveDestination({
        action: { type: 'NAVIGATE', payload: { pop: true } },
        navigationState: current,
        registry: createTabsRegistry(current),
        routeNode: tabsNode,
        targetState: { routes: [{ name: 'agents', state: { routes: [{ name: 'new' }] } }] },
      });
      let next = reduce(current, action);
      expect(next.routes[next.index]?.name).toBe('agents');
      const stack = getModuleStack(next, 'agents');
      expect(stack.routes[stack.index]?.name).toBe('new');
      const back = CommonActions.goBack();
      const local = reduceModuleStack(stack, back);
      expect(isActionHandled(local)).toBe(mounted);
      if (isActionHandled(local)) {
        const routes = next.routes.slice();
        routes[next.index] = { ...routes[next.index]!, state: local.state };
        next = { ...next, routes };
        expect(reduceModuleStack(local.state, back)).toBe(RouterActionHandling.Unhandled);
      }
      const returned = reduce(next, back);
      expect(returned.routes[returned.index]).toBe(chat);
      expect(returned.history).toEqual(state.history);
      expect(getModuleStack(returned, 'agents').routes.map((item) => item.name)).toEqual(['index']);
      expect(router.getStateForAction(returned, back, routerOptions)).toBe(
        RouterActionHandling.Unhandled,
      );
    },
  );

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

  it.each([true, false])(
    'returns to chat after pushing agents/new onto the mounted index (existing history: %s)',
    (hasHistory) => {
      const chat = createChatWithAgents();
      const root = getModuleStack(chat, 'agents').routes[0];
      const agents = pushModuleScreen(
        { ...chat, history: hasHistory ? chat.history : undefined },
        'agents',
        'new',
      );
      const stack = getModuleStack(agents, 'agents');
      expect(stack.routes.map((route) => route.name)).toEqual(['index', 'new']);
      expect(stack).toHaveProperty('crossTabReturnEntries', [
        { key: stack.routes[1]?.key, ownRoute: true },
      ]);

      const back = CommonActions.goBack();
      expect(reduceModuleStack(stack, back)).toBe(RouterActionHandling.Unhandled);
      expect(reduceModuleStack(stack, { ...back, target: stack.key })).toBe(
        RouterActionHandling.Unhandled,
      );

      const backToChat = reduce(agents, back);
      expect(backToChat.routes[backToChat.index]).toBe(chat.routes[0]);
      const restored = getModuleStack(backToChat, 'agents');
      expect(restored.index).toBe(0);
      expect(restored.routes).toEqual([root]);
      expect(restored.routes[0]).toBe(root);
      expect(restored).not.toHaveProperty('crossTabReturnEntries');
    },
  );

  it('restores the mounted agent editor below a cross-tab entry when going back to chat', () => {
    const agents = reduce(createChatWithAgents(), TabActions.jumpTo('agents'));
    const editor = pushModuleScreen(agents, 'agents', '[agentId]/edit', { agentId: 'agent-1' });
    const editorStack = getModuleStack(editor, 'agents');
    const chat = reduce(editor, TabActions.jumpTo('(chat)'));
    const form = pushModuleScreen(chat, 'agents', 'new');
    const formStack = getModuleStack(form, 'agents');
    expect(formStack.index).toBe(2);

    const back = CommonActions.goBack();
    expect(reduceModuleStack(formStack, back)).toBe(RouterActionHandling.Unhandled);

    const backToChat = reduce(form, back);
    expect(backToChat.routes[backToChat.index]?.name).toBe('(chat)');
    const restored = getModuleStack(backToChat, 'agents');
    expect(restored.index).toBe(editorStack.index);
    expect(restored.routes).toEqual(editorStack.routes);
    expect(restored.routes[1]).toBe(editorStack.routes[1]);
    expect(restored).not.toHaveProperty('crossTabReturnEntries');
  });

  it('backs through both callers of the same getId-reused agent editor in visit order', () => {
    const chat = createChatWithAgents();
    const params = { agentId: 'agent-1' };
    const firstEditor = pushModuleScreen(chat, 'agents', '[agentId]/edit', params);
    const firstStack = getModuleStack(firstEditor, 'agents');
    const editorKey = firstStack.routes[1]?.key;
    const marketplace = pushModuleScreen(firstEditor, 'skills', 'index');
    const secondEditor = pushModuleScreen(marketplace, 'agents', '[agentId]/edit', params);
    const secondStack = getModuleStack(secondEditor, 'agents');

    expect(secondStack.routes.map(({ key }) => key)).toEqual(
      firstStack.routes.map(({ key }) => key),
    );
    expect(firstStack).toHaveProperty('crossTabReturnEntries', [
      { key: editorKey, ownRoute: true },
    ]);
    expect(secondStack).toHaveProperty('crossTabReturnEntries', [
      { key: editorKey, ownRoute: true },
      { key: editorKey, ownRoute: false },
    ]);

    const back = CommonActions.goBack();
    expect(reduceModuleStack(secondStack, back)).toBe(RouterActionHandling.Unhandled);
    const backToMarketplace = reduce(secondEditor, back);
    expect(backToMarketplace.routes[backToMarketplace.index]?.name).toBe('skills');
    const retained = getModuleStack(backToMarketplace, 'agents');
    expect(retained.routes).toBe(secondStack.routes);
    expect(retained.index).toBe(secondStack.index);
    expect(retained).toHaveProperty('crossTabReturnEntries', [{ key: editorKey, ownRoute: true }]);

    const backToEditor = reduce(backToMarketplace, back);
    expect(backToEditor.routes[backToEditor.index]?.name).toBe('agents');
    expect(reduceModuleStack(getModuleStack(backToEditor, 'agents'), back)).toBe(
      RouterActionHandling.Unhandled,
    );
    const backToChat = reduce(backToEditor, back);
    expect(backToChat.routes[backToChat.index]?.name).toBe('(chat)');
    expect(getModuleStack(backToChat, 'agents')).toMatchObject({
      index: 0,
      routes: firstStack.routes.slice(0, 1),
    });
    expect(getModuleStack(backToChat, 'agents')).not.toHaveProperty('crossTabReturnEntries');
  });

  it.each([false, true])(
    'backs from skill detail through library, agent editor and marketplace (mounted agents: %s)',
    (mountAgents) => {
      const chat = createChatWithAgents(mountAgents);
      const marketplace = pushModuleScreen(chat, 'skills', 'index');
      const marketplaceIndex = getModuleStack(marketplace, 'skills').routes[0];
      const agentEdit = pushModuleScreen(marketplace, 'agents', '[agentId]/edit', {
        agentId: 'agent-1',
      });
      const agentsStack = getModuleStack(agentEdit, 'agents');
      expect(agentsStack.routes.map((route) => route.name)).toEqual(
        mountAgents ? ['index', '[agentId]/edit'] : ['[agentId]/edit'],
      );
      const library = pushModuleScreen(agentEdit, 'skills', 'library');
      expect(library.history?.map((item) => item.key)).toEqual([
        chat.routes[0]?.key,
        marketplace.routes[marketplace.index]?.key,
        agentEdit.routes[agentEdit.index]?.key,
        library.routes[library.index]?.key,
      ]);
      const libraryRoute = getModuleStack(library, 'skills').routes[1];
      const skill = pushModuleScreen(library, 'skills', '[skillId]', { skillId: 'skill-1' });
      const back = CommonActions.goBack();
      const backToLibrary = reduceModuleStack(getModuleStack(skill, 'skills'), back);
      if (!isActionHandled(backToLibrary)) throw new Error('Expected to go back to the library');

      expect(backToLibrary.state.index).toBe(1);
      expect(backToLibrary.state.routes).toEqual([marketplaceIndex, libraryRoute]);
      expect(backToLibrary.state).toHaveProperty('crossTabReturnEntries', [
        { key: libraryRoute?.key, ownRoute: true },
      ]);
      expect(reduceModuleStack(backToLibrary.state, back)).toBe(RouterActionHandling.Unhandled);

      const routes = skill.routes.slice();
      routes[skill.index] = { ...routes[skill.index]!, state: backToLibrary.state };
      const backToAgentEdit = reduce({ ...skill, routes }, back);
      expect(backToAgentEdit.routes[backToAgentEdit.index]?.name).toBe('agents');
      expect(getModuleStack(backToAgentEdit, 'agents')).toBe(agentsStack);
      const restoredSkills = getModuleStack(backToAgentEdit, 'skills');
      expect(restoredSkills.index).toBe(0);
      expect(restoredSkills.routes).toEqual([marketplaceIndex]);
      expect(restoredSkills.routes[0]).toBe(marketplaceIndex);
      expect(restoredSkills).not.toHaveProperty('crossTabReturnEntries');

      expect(reduceModuleStack(agentsStack, back)).toBe(RouterActionHandling.Unhandled);
      const backToMarketplace = reduce(backToAgentEdit, back);
      expect(backToMarketplace.routes[backToMarketplace.index]?.name).toBe('skills');
      const restoredAgents = getModuleStack(backToMarketplace, 'agents');
      expect(restoredAgents.index).toBe(0);
      expect(restoredAgents.routes).toEqual([
        mountAgents
          ? getModuleStack(chat, 'agents').routes[0]
          : expect.objectContaining({ name: 'index', key: expect.stringMatching(/^index:/) }),
      ]);
      expect(restoredAgents).not.toHaveProperty('crossTabReturnEntries');
    },
  );

  it.each([true, false])(
    'dismisses skills and the cold agents editor when popping to chat (chat in history: %s)',
    (hasChatHistory) => {
      const chat = createChatWithAgents(false);
      const marketplace = pushModuleScreen(chat, 'skills', 'index');
      const agentEdit = pushModuleScreen(marketplace, 'agents', '[agentId]/edit');
      const library = pushModuleScreen(agentEdit, 'skills', 'library');
      expect(getModuleStack(library, 'skills')).toHaveProperty('crossTabReturnEntries');

      const dismissed = reduce(
        { ...library, history: hasChatHistory ? library.history : library.history?.slice(1) },
        StackActions.popTo('(chat)'),
      );

      expect(dismissed.routes[dismissed.index]?.key).toBe(chat.routes[0]?.key);
      expect(dismissed.history).toEqual([{ key: chat.routes[0]?.key, type: 'route' }]);
      for (const tab of ['skills', 'agents']) {
        const stack = getModuleStack(dismissed, tab);
        expect(stack.index).toBe(0);
        expect(stack.routes.map((route) => route.name)).toEqual(['index']);
        expect(stack).not.toHaveProperty('crossTabReturnEntries');
      }
      expect(getModuleStack(dismissed, 'skills').routes[0]).toBe(
        getModuleStack(marketplace, 'skills').routes[0],
      );
    },
  );

  it.each(['POP_TO_TOP', 'RESET'])(
    'clears the cross-tab return marker when %s removes the entry',
    (actionType) => {
      const agents = pushModuleScreen(createChatWithAgents(), 'agents', 'new');
      const stack = getModuleStack(agents, 'agents');
      expect(stack).toHaveProperty('crossTabReturnEntries');
      const action =
        actionType === 'RESET'
          ? CommonActions.reset({ ...stack, index: 0, routes: stack.routes.slice(0, 1) })
          : StackActions.popToTop();

      const result = reduceModuleStack(stack, { ...action, target: stack.key });
      if (!isActionHandled(result)) throw new Error(`Expected ${actionType} to be handled`);
      expect(result.state.routes).toEqual(stack.routes.slice(0, 1));
      expect(result.state).not.toHaveProperty('crossTabReturnEntries');
    },
  );

  it('clears the cross-tab return marker on a dock replace and keeps the mounted detail', () => {
    const agents = pushModuleScreen(createChatWithAgents(), 'agents', 'new');
    const stack = getModuleStack(agents, 'agents');
    expect(stack).toHaveProperty('crossTabReturnEntries');

    const skills = reduce(agents, TabActions.replace('skills'));

    expect(skills.routes[skills.index]?.name).toBe('skills');
    const preserved = getModuleStack(skills, 'agents');
    expect(preserved.routes).toBe(stack.routes);
    expect(preserved.index).toBe(stack.index);
    expect(preserved).not.toHaveProperty('crossTabReturnEntries');
    expect(isActionHandled(reduceModuleStack(preserved, CommonActions.goBack()))).toBe(true);
  });

  it('keeps the older cross-tab entry when a local POP removes the latest entry', () => {
    const editor = pushModuleScreen(createChatWithAgents(), 'agents', '[agentId]/edit', {
      agentId: 'agent-1',
    });
    const marketplace = pushModuleScreen(editor, 'skills', 'index');
    const form = pushModuleScreen(marketplace, 'agents', 'new');
    const stack = getModuleStack(form, 'agents');
    const backToEditor = reduceModuleStack(stack, StackActions.pop());
    if (!isActionHandled(backToEditor)) throw new Error('Expected to pop the form');

    expect(backToEditor.state.index).toBe(1);
    expect(backToEditor.state.routes).toEqual(stack.routes.slice(0, 2));
    expect(backToEditor.state).toHaveProperty('crossTabReturnEntries', [
      { key: stack.routes[1]?.key, ownRoute: true },
    ]);
    expect(reduceModuleStack(backToEditor.state, CommonActions.goBack())).toBe(
      RouterActionHandling.Unhandled,
    );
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
          crossTabReturnEntries: details.map(({ key }) => ({ key, ownRoute: true })),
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
      const registry = new Map<string, RouterRegistryEntry>([
        [state.key, tabsEntry],
        [destination.state.key, stackEntry],
        [more.state.key, stackEntry],
      ]);
      const routeNode = createRouteNode('(tabs)', [
        createRouteNode('(chat)', [createRouteNode('index')]),
        createRouteNode('more', [createRouteNode('index')]),
        createRouteNode('plugins', [createRouteNode('index'), createRouteNode('[pluginId]')]),
        createRouteNode('skills', [createRouteNode('index'), createRouteNode('[skillId]')]),
      ]);
      const resolved = resolveDestination({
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
      expect(focused?.state).not.toHaveProperty('crossTabReturnEntries');
      expect(nextState.history).toEqual(
        [chat, more, destination].map(({ key }) => ({ key, type: 'route' })),
      );

      const back = CommonActions.goBack();
      expect(reduceModuleStack(focused?.state as StackState, back)).toBe(
        RouterActionHandling.Unhandled,
      );
      const backToMore = reduce(nextState, back);
      expect(backToMore.routes[backToMore.index]).toBe(more);
    },
  );

  it('preserves cross-tab return when the pushed route is replaced in place', () => {
    const chat = { key: '(chat):0-0-0-0', name: '(chat)' };
    const plugins = {
      key: 'plugins:0-0-0-1',
      name: 'plugins',
      state: {
        ...createModuleStack('navigator:0-0-0-1'),
        routeNames: ['index', 'ssh/[profileId]'],
      },
    };
    const state = {
      ...createTabsState([chat, plugins]),
      key: 'navigator:0-0-0',
      index: 0,
      history: [{ key: chat.key, type: 'route' as const }],
    };
    const registry = new Map<string, RouterRegistryEntry>([
      [state.key, tabsEntry],
      [plugins.state.key, stackEntry],
    ]);
    const routeNode = createRouteNode('(tabs)', [
      createRouteNode('(chat)', [createRouteNode('index')]),
      createRouteNode('plugins', [createRouteNode('index'), createRouteNode('ssh/[profileId]')]),
    ]);
    const pushAction = resolveDestination({
      action: { type: 'PUSH', payload: {} },
      navigationState: state,
      registry,
      routeNode,
      targetState: {
        routes: [
          {
            name: 'plugins',
            state: { routes: [{ name: 'ssh/[profileId]', params: { profileId: 'new' } }] },
          },
        ],
      },
    });
    const pushed = reduce(state, pushAction);
    const pushedPlugins = getModuleStack(pushed, 'plugins');
    const newProfileRoute = pushedPlugins.routes[pushedPlugins.index]!;
    expect(pushedPlugins).toHaveProperty('crossTabReturnEntries', [
      { key: newProfileRoute.key, ownRoute: true },
    ]);

    const replaceResult = reduceModuleStack(
      pushedPlugins,
      StackActions.replace('ssh/[profileId]', { profileId: 'saved-1' }),
    );
    if (!isActionHandled(replaceResult)) throw new Error('Expected replace action to be handled');
    const replacedPlugins = replaceResult.state;
    const savedProfileRoute = replacedPlugins.routes[replacedPlugins.index]!;
    expect(savedProfileRoute.key).not.toBe(newProfileRoute.key);
    expect(replacedPlugins).toHaveProperty('crossTabReturnEntries', [
      { key: savedProfileRoute.key, ownRoute: true },
    ]);

    const stateAfterReplace: TabsState = {
      ...pushed,
      routes: pushed.routes.map((route) =>
        route.name === 'plugins' ? { ...route, state: replacedPlugins } : route,
      ),
    };
    const back = CommonActions.goBack();
    expect(reduceModuleStack(replacedPlugins, back)).toBe(RouterActionHandling.Unhandled);
    const backToChat = reduce(stateAfterReplace, back);
    expect(backToChat.routes[backToChat.index]).toBe(chat);
  });
});

describe('getCrossTabReturnKey', () => {
  it('uses the most recent entry and clears it after returning', () => {
    const stack = createModuleStack('stack-agents', '[agentId]/edit');
    const editor = { key: stack.routes[1]!.key, ownRoute: false };
    const form = { key: 'new:agents-2', ownRoute: true };
    expect(getCrossTabReturnKey({ ...stack, crossTabReturnEntries: [editor, form] })).toBe(
      form.key,
    );
    expect(getCrossTabReturnKey({ ...stack, crossTabReturnEntries: [editor] })).toBe(editor.key);
    expect(getCrossTabReturnKey(stack)).toBeUndefined();
    expect(getCrossTabReturnKey(undefined)).toBeUndefined();
  });
});
