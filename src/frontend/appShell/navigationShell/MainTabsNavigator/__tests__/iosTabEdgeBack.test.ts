import {
  IOS_EDGE_BACK_PEEK_MAX_OFFSET,
  orderMoreContainerRoutes,
  resolveEdgeBackVisualOffset,
  resolveIosTabEdgeBack,
  shouldCommitEdgeBack,
} from '../iosTabEdgeBack';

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

describe('orderMoreContainerRoutes', () => {
  it('places More before visited unpinned routes so More paints beneath sliding modules', () => {
    const visitedKeys = new Set(['chat-key', 'plugins-key', 'skills-key', 'more-key']);
    const ordered = orderMoreContainerRoutes(baseRoutes, 'more', dockStackRoutes, visitedKeys);
    expect(ordered.map((r) => r.name)).toEqual(['more', 'plugins', 'skills']);
  });
});

describe('edge-back physics helpers', () => {
  it('commits on sufficient distance or swipe velocity', () => {
    expect(shouldCommitEdgeBack(130, 0, 390, true)).toBe(true);
    expect(shouldCommitEdgeBack(100, 0, 390, true)).toBe(false);
    expect(shouldCommitEdgeBack(30, 550, 390, true)).toBe(true);
    expect(shouldCommitEdgeBack(10, 650, 390, true)).toBe(false);

    expect(shouldCommitEdgeBack(98, 0, 390, false)).toBe(true);
    expect(shouldCommitEdgeBack(60, 0, 390, false)).toBe(false);
    expect(shouldCommitEdgeBack(30, 520, 390, false)).toBe(true);
  });

  it('clamps 1:1 translation for underlay reveals and applies bounded rubber-band peek otherwise', () => {
    expect(resolveEdgeBackVisualOffset(-20, 390, true)).toBe(0);
    expect(resolveEdgeBackVisualOffset(150, 390, true)).toBe(150);
    expect(resolveEdgeBackVisualOffset(450, 390, true)).toBe(390);

    expect(resolveEdgeBackVisualOffset(-20, 390, false)).toBe(0);
    const peekMid = resolveEdgeBackVisualOffset(80, 390, false);
    const peekLarge = resolveEdgeBackVisualOffset(400, 390, false);
    expect(peekMid).toBeGreaterThan(0);
    expect(peekLarge).toBeGreaterThan(peekMid);
    expect(peekLarge).toBeLessThan(IOS_EDGE_BACK_PEEK_MAX_OFFSET);
  });
});
