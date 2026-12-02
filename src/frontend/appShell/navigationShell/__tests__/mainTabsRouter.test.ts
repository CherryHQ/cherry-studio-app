import {
  CommonActions,
  isActionHandled,
  type NavigationAction,
  type NavigationState,
  RouterActionHandling,
  StackActions,
  TabRouter,
} from 'expo-router/react-navigation';

import { mainTabsRouterOverride } from '../mainTabsRouter';

const tabRouter = TabRouter({ backBehavior: 'history', initialRouteName: '(chat)' });
const router = { ...tabRouter, ...mainTabsRouterOverride(tabRouter) };
type TabsState = Parameters<typeof router.getStateForAction>[0];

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

function createModuleStack(key: string, child: string): NavigationState {
  return {
    key,
    type: 'stack',
    stale: false,
    index: 1,
    routeKeySeq: 2,
    routeNames: ['index', child],
    routes: [
      { key: `${key}-index`, name: 'index' },
      { key: `${key}-${child}`, name: child },
    ],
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
});
