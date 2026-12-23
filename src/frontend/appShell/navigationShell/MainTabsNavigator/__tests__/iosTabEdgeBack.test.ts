import { resolveIosTabEdgeBack, resolveIosTabTransitionMode } from '../iosTabEdgeBack';

const dockStackRoutes = new Set(['(chat)', 'agents', 'more']);

const baseRoutes = [
  { key: 'chat-key', name: '(chat)' },
  { key: 'agents-key', name: 'agents' },
  { key: 'plugins-key', name: 'plugins' },
  { key: 'skills-key', name: 'skills' },
  { key: 'more-key', name: 'more' },
];

describe('resolveIosTabEdgeBack', () => {
  it('disables edge-back on top-level pinned tabs and More so drawer swipe stays active', () => {
    for (const focusedName of ['(chat)', 'agents', 'more']) {
      const focusedRoute = baseRoutes.find((r) => r.name === focusedName)!;
      const mode = resolveIosTabEdgeBack({
        dockStackRoutes,
        focusedRoute,
        hasLocalEdgeBack: false,
        history: [
          { key: 'chat-key', type: 'route' },
          { key: focusedRoute.key, type: 'route' },
        ],
        isShellNavVisible: true,
        routes: baseRoutes,
        shellMode: 'compact-dock',
        visitedKeys: new Set(['chat-key', 'agents-key', 'more-key']),
      });

      expect(mode).toEqual({ kind: 'disabled' });
    }
  });

  it('enables tab-back with More underlay reveal when an unpinned module is opened from More', () => {
    const mode = resolveIosTabEdgeBack({
      dockStackRoutes,
      focusedRoute: {
        key: 'plugins-key',
        name: 'plugins',
        state: { index: 0, routes: [{ key: 'plugins-index', name: 'index' }], type: 'stack' },
      },
      hasLocalEdgeBack: false,
      history: [
        { key: 'chat-key', type: 'route' },
        { key: 'more-key', type: 'route' },
        { key: 'plugins-key', type: 'route' },
      ],
      isShellNavVisible: true,
      routes: baseRoutes,
      shellMode: 'compact-dock',
      visitedKeys: new Set(['chat-key', 'more-key', 'plugins-key']),
    });

    expect(mode).toEqual({ kind: 'tab-back', revealRouteKey: 'more-key' });
  });

  it('enables tab-back without More reveal when an unpinned module is opened directly from chat', () => {
    const mode = resolveIosTabEdgeBack({
      dockStackRoutes,
      focusedRoute: { key: 'plugins-key', name: 'plugins' },
      hasLocalEdgeBack: false,
      history: [
        { key: 'chat-key', type: 'route' },
        { key: 'plugins-key', type: 'route' },
      ],
      isShellNavVisible: true,
      routes: baseRoutes,
      shellMode: 'compact-dock',
      visitedKeys: new Set(['chat-key', 'plugins-key']),
    });

    expect(mode).toEqual({ kind: 'tab-back', revealRouteKey: null });
  });

  it('defers to nested native stack when inside a child route of an unpinned module', () => {
    const mode = resolveIosTabEdgeBack({
      dockStackRoutes,
      focusedRoute: {
        key: 'plugins-key',
        name: 'plugins',
        state: {
          index: 1,
          routes: [
            { key: 'plugins-index', name: 'index' },
            { key: 'plugins-detail', name: '[pluginId]/index' },
          ],
          type: 'stack',
        },
      },
      hasLocalEdgeBack: false,
      history: [
        { key: 'chat-key', type: 'route' },
        { key: 'more-key', type: 'route' },
        { key: 'plugins-key', type: 'route' },
      ],
      isShellNavVisible: true,
      routes: baseRoutes,
      shellMode: 'compact-dock',
      visitedKeys: new Set(['chat-key', 'more-key', 'plugins-key']),
    });

    expect(mode).toEqual({ kind: 'disabled' });
  });

  it('restores edge-back for warm cross-tab pushed screens on pinned or unpinned tabs', () => {
    const mode = resolveIosTabEdgeBack({
      dockStackRoutes,
      focusedRoute: {
        key: 'agents-key',
        name: 'agents',
        state: {
          crossTabReturnEntries: [{ key: 'agents-edit', ownRoute: true }],
          index: 1,
          routes: [
            { key: 'agents-index', name: 'index' },
            { key: 'agents-edit', name: '[agentId]/edit' },
          ],
          type: 'stack',
        },
      },
      hasLocalEdgeBack: false,
      history: [
        { key: 'chat-key', type: 'route' },
        { key: 'agents-key', type: 'route' },
      ],
      isShellNavVisible: true,
      routes: baseRoutes,
      shellMode: 'compact-dock',
      visitedKeys: new Set(['chat-key', 'agents-key']),
    });

    expect(mode).toEqual({ kind: 'tab-back', revealRouteKey: null });
  });

  it('restores edge-back for cold cross-tab non-root entries while keeping cold remote chat disabled', () => {
    const coldAgentNew = resolveIosTabEdgeBack({
      dockStackRoutes,
      focusedRoute: {
        key: 'agents-key',
        name: 'agents',
        state: {
          index: 0,
          routes: [{ key: 'agents-new', name: 'new' }],
          type: 'stack',
        },
      },
      hasLocalEdgeBack: false,
      history: [
        { key: 'chat-key', type: 'route' },
        { key: 'agents-key', type: 'route' },
      ],
      isShellNavVisible: true,
      routes: baseRoutes,
      shellMode: 'compact-dock',
      visitedKeys: new Set(['chat-key', 'agents-key']),
    });
    expect(coldAgentNew).toEqual({ kind: 'tab-back', revealRouteKey: null });

    const coldRemoteChat = resolveIosTabEdgeBack({
      dockStackRoutes,
      focusedRoute: {
        key: 'chat-key',
        name: '(chat)',
        state: {
          index: 0,
          routes: [{ key: 'chat-remote', name: 'remote' }],
          type: 'stack',
        },
      },
      hasLocalEdgeBack: false,
      history: [{ key: 'chat-key', type: 'route' }],
      isShellNavVisible: true,
      routes: baseRoutes,
      shellMode: 'compact-dock',
      visitedKeys: new Set(['chat-key']),
    });
    expect(coldRemoteChat).toEqual({ kind: 'disabled' });

    const coldTeamChat = resolveIosTabEdgeBack({
      dockStackRoutes,
      focusedRoute: {
        key: 'chat-key',
        name: '(chat)',
        state: {
          index: 0,
          routes: [{ key: 'chat-team', name: 'team' }],
          type: 'stack',
        },
      },
      hasLocalEdgeBack: false,
      history: [
        { key: 'agents-key', type: 'route' },
        { key: 'chat-key', type: 'route' },
      ],
      isShellNavVisible: true,
      routes: baseRoutes,
      shellMode: 'compact-dock',
      visitedKeys: new Set(['agents-key', 'chat-key']),
    });
    expect(coldTeamChat).toEqual({ kind: 'disabled' });
  });

  it('prioritizes focused local-handler over tab-back and keeps wide-rail tab-back disabled', () => {
    const localHandlerMode = resolveIosTabEdgeBack({
      dockStackRoutes,
      focusedRoute: { key: 'plugins-key', name: 'plugins' },
      hasLocalEdgeBack: true,
      history: [
        { key: 'more-key', type: 'route' },
        { key: 'plugins-key', type: 'route' },
      ],
      isShellNavVisible: true,
      routes: baseRoutes,
      shellMode: 'compact-dock',
      visitedKeys: new Set(['more-key', 'plugins-key']),
    });
    expect(localHandlerMode).toEqual({ kind: 'local-handler' });

    const wideRailUnpinned = resolveIosTabEdgeBack({
      dockStackRoutes,
      focusedRoute: { key: 'plugins-key', name: 'plugins' },
      hasLocalEdgeBack: false,
      history: [
        { key: 'chat-key', type: 'route' },
        { key: 'plugins-key', type: 'route' },
      ],
      isShellNavVisible: false,
      routes: baseRoutes,
      shellMode: 'wide-rail',
      visitedKeys: new Set(['chat-key', 'plugins-key']),
    });
    expect(wideRailUnpinned).toEqual({ kind: 'disabled' });
  });
});

describe('resolveIosTabTransitionMode', () => {
  const pluginsIndex = { index: 0, routes: [{ key: 'p-i', name: 'index' }], type: 'stack' };
  const pluginsRestored = {
    index: 1,
    routes: [
      { key: 'p-i', name: 'index' },
      { key: 'p-d', name: '[pluginId]/index' },
    ],
    type: 'stack',
  };

  it('uses horizontal push/pop slides between More and unpinned modules in compact/vertical-rail postures', () => {
    expect(
      resolveIosTabTransitionMode({
        dockStackRoutes,
        fromRoute: { key: 'more-key', name: 'more' },
        moreStackRoute: 'more',
        shellMode: 'compact-dock',
        toRoute: { key: 'plugins-key', name: 'plugins', state: pluginsIndex },
      }),
    ).toBe('push');

    expect(
      resolveIosTabTransitionMode({
        dockStackRoutes,
        fromRoute: { key: 'plugins-key', name: 'plugins', state: pluginsIndex },
        moreStackRoute: 'more',
        shellMode: 'vertical-rail',
        toRoute: { key: 'more-key', name: 'more' },
        updatedFromState: pluginsIndex,
      }),
    ).toBe('pop');
  });

  it('returns instant when exiting nested state was synchronously mutated on back', () => {
    expect(
      resolveIosTabTransitionMode({
        dockStackRoutes,
        fromRoute: { key: 'plugins-key', name: 'plugins', state: pluginsIndex },
        moreStackRoute: 'more',
        shellMode: 'compact-dock',
        toRoute: { key: 'more-key', name: 'more' },
        updatedFromState: pluginsRestored,
      }),
    ).toBe('instant');

    expect(
      resolveIosTabTransitionMode({
        dockStackRoutes,
        fromRoute: { key: 'agents-key', name: 'agents', state: pluginsRestored },
        moreStackRoute: 'more',
        shellMode: 'compact-dock',
        toRoute: { key: 'chat-key', name: '(chat)' },
        updatedFromState: pluginsIndex,
      }),
    ).toBe('instant');
  });

  it('distinguishes unpinned mini-apps hub from pinned mini-app runners when a single mini-app is pinned', () => {
    const miniAppDockRoutes = new Set(['(chat)', 'agents', 'mini-apps', 'more']);
    const hubState = { index: 0, routes: [{ key: 'ma-hub', name: 'index' }], type: 'stack' };
    const pinnedRunnerState = {
      index: 0,
      routes: [{ key: 'ma-run', name: 'pinned/[appId]' }],
      type: 'stack',
    };

    expect(
      resolveIosTabTransitionMode({
        dockStackRoutes: miniAppDockRoutes,
        fromRoute: { key: 'more-key', name: 'more' },
        isMiniAppsHubPinned: false,
        moreStackRoute: 'more',
        shellMode: 'compact-dock',
        toRoute: { key: 'ma-key', name: 'mini-apps', state: hubState },
      }),
    ).toBe('push');
    expect(
      resolveIosTabTransitionMode({
        dockStackRoutes: miniAppDockRoutes,
        fromRoute: { key: 'ma-key', name: 'mini-apps', state: hubState },
        isMiniAppsHubPinned: false,
        moreStackRoute: 'more',
        shellMode: 'compact-dock',
        toRoute: { key: 'more-key', name: 'more' },
        updatedFromState: hubState,
      }),
    ).toBe('pop');
    expect(
      resolveIosTabEdgeBack({
        dockStackRoutes: miniAppDockRoutes,
        focusedRoute: { key: 'ma-key', name: 'mini-apps', state: hubState },
        hasLocalEdgeBack: false,
        history: [
          { key: 'chat-key', type: 'route' },
          { key: 'more-key', type: 'route' },
          { key: 'ma-key', type: 'route' },
        ],
        isMiniAppsHubPinned: false,
        isShellNavVisible: true,
        routes: [
          { key: 'chat-key', name: '(chat)' },
          { key: 'more-key', name: 'more' },
          { key: 'ma-key', name: 'mini-apps', state: hubState },
        ],
        shellMode: 'compact-dock',
        visitedKeys: new Set(['chat-key', 'more-key', 'ma-key']),
      }),
    ).toEqual({ kind: 'tab-back', revealRouteKey: 'more-key' });

    expect(
      resolveIosTabTransitionMode({
        dockStackRoutes: miniAppDockRoutes,
        fromRoute: { key: 'more-key', name: 'more' },
        isMiniAppsHubPinned: false,
        moreStackRoute: 'more',
        shellMode: 'compact-dock',
        toRoute: { key: 'ma-key', name: 'mini-apps', state: pinnedRunnerState },
      }),
    ).toBe('fade');
    expect(
      resolveIosTabEdgeBack({
        dockStackRoutes: miniAppDockRoutes,
        focusedRoute: { key: 'ma-key', name: 'mini-apps', state: pinnedRunnerState },
        hasLocalEdgeBack: false,
        history: [
          { key: 'chat-key', type: 'route' },
          { key: 'ma-key', type: 'route' },
        ],
        isMiniAppsHubPinned: false,
        isShellNavVisible: true,
        routes: [
          { key: 'chat-key', name: '(chat)' },
          { key: 'ma-key', name: 'mini-apps', state: pinnedRunnerState },
        ],
        shellMode: 'compact-dock',
        visitedKeys: new Set(['chat-key', 'ma-key']),
      }),
    ).toEqual({ kind: 'disabled' });
  });

  it('uses fade for peer switches, unpinned-to-chat, pinned-from-more, and wide-rail mode', () => {
    for (const [fromRoute, toRoute, shellMode] of [
      [{ key: 'chat-key', name: '(chat)' }, { key: 'agents-key', name: 'agents' }, 'compact-dock'],
      [{ key: 'agents-key', name: 'agents' }, { key: 'more-key', name: 'more' }, 'compact-dock'],
      [{ key: 'more-key', name: 'more' }, { key: 'agents-key', name: 'agents' }, 'compact-dock'],
      [
        { key: 'plugins-key', name: 'plugins' },
        { key: 'chat-key', name: '(chat)' },
        'compact-dock',
      ],
      [{ key: 'more-key', name: 'more' }, { key: 'plugins-key', name: 'plugins' }, 'wide-rail'],
      [{ key: 'plugins-key', name: 'plugins' }, { key: 'more-key', name: 'more' }, 'wide-rail'],
    ] as const) {
      expect(
        resolveIosTabTransitionMode({
          dockStackRoutes,
          fromRoute,
          moreStackRoute: 'more',
          shellMode,
          toRoute,
          updatedFromState: undefined,
        }),
      ).toBe('fade');
    }
  });
});
