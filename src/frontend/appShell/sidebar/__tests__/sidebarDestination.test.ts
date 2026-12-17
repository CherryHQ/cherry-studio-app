import { resolveSidebarDestination } from '../sidebarDestination';

describe('resolveSidebarDestination', () => {
  test.each([
    ['/agents', 'agents'],
    ['/agents/a1/edit', 'agents'],
    ['/devices', 'devices'],
    ['/devices/d1', 'devices'],
    ['/more', 'more'],
    ['/scheduled-tasks/pc', 'scheduled-tasks'],
    ['/scheduled-tasks/pc/task/session', 'scheduled-tasks'],
    ['/drawings', 'paintings'],
    ['/paintings', 'paintings'],
    ['/plugins/github', 'plugins'],
    ['/mcp/s1', 'mcp'],
    ['/mini-apps', 'miniApps'],
    ['/tools/ocr', 'builtinTools'],
    ['/ssh/p1', 'ssh'],
    ['/skills', 'skills'],
    ['/agent-market/t1', 'agentMarket'],
    ['/trash', 'library'],
    ['/settings/provider/catalog', 'settings'],
  ] as const)('selects the entry that owns %s', (pathname, destination) => {
    expect(resolveSidebarDestination(pathname)).toBe(destination);
  });

  test('selects nothing for a conversation or an unrelated page', () => {
    for (const pathname of ['/', '/remote', '/agentsx', '/files/f1']) {
      expect(resolveSidebarDestination(pathname)).toBeUndefined();
    }
  });
});
