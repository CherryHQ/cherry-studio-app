import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const repoRoot = resolve(__dirname, '../../../../..');

function readRepoFile(relativePath: string) {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8');
}

function stripComments(source: string) {
  return source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
}

describe('app keep-alive and sidebar render isolation contract', () => {
  test('MainTabsNavigator keeps visited root tabs mounted through memoized KeepAliveTabDeck', () => {
    const navigator = stripComments(
      readRepoFile('src/frontend/appShell/navigationShell/MainTabsNavigator/MainTabsNavigator.tsx'),
    );
    expect(navigator).toContain('KeepAliveTabDeck');
    expect(navigator).toContain('visitedKeys');
    expect(navigator).not.toMatch(/<Tabs\b/);

    const deck = stripComments(
      readRepoFile('packages/ui/src/layout/tab-deck/keep-alive-tab-deck.tsx'),
    );
    expect(deck).toContain('memo(');
    expect(deck).toContain('opacity: 0');
    expect(deck).toContain('pointerEvents');
    expect(deck).toContain('importantForAccessibility');
    expect(deck).not.toMatch(/display:\s*['"]none['"]/);
  });

  test('Sidebar keeps the overlay mounted after initial warmup', () => {
    const source = stripComments(
      readRepoFile('src/frontend/appShell/sidebar/components/Sidebar.tsx'),
    );
    expect(source).toContain('DeferredOverlaySidebar');
    expect(source).toContain('const [mounted, setMounted] = useState(() => !coverVisible);');
    expect(source).toContain('OverlaySidebarPresenceProvider');
  });

  test('SidebarRecents, SidebarDesktopSource, and SidebarConversationList memoize rows and headers', () => {
    const recents = stripComments(
      readRepoFile('src/frontend/appShell/sidebar/components/SidebarRecents.tsx'),
    );
    expect(recents).toContain('export const SidebarRecents = memo(');
    expect(recents).toContain('const RemoteSidebarList = memo(');
    expect(recents).toContain('const header = useMemo(');
    expect(recents).toContain('const recentsHeader = useMemo(');
    expect(recents).toContain('const localListHeader = useMemo(');

    const desktopSource = stripComments(
      readRepoFile('src/frontend/appShell/sidebar/components/SidebarDesktopSource.tsx'),
    );
    expect(desktopSource).toContain('export const SidebarDesktopSource = memo(');
    expect(desktopSource).toContain('const remoteHeader = useMemo(');

    const list = stripComments(
      readRepoFile('src/frontend/appShell/sidebar/components/SidebarConversationList.tsx'),
    );
    expect(list).toContain('export const SidebarConversationList = memo(');
    expect(list).toContain('const SidebarAgentGroup = memo(');
    expect(list).toContain('const disclosure = useMemo(');
  });
});
