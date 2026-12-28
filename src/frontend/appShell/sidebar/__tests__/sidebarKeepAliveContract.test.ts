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
  test('MainTabsNavigator detaches inactive root tabs on Android while preserving JS state', () => {
    const source = stripComments(
      readRepoFile('src/frontend/appShell/navigationShell/MainTabsNavigator/MainTabsNavigator.tsx'),
    );
    expect(source).toMatch(/<Tabs\b[^>]*\bdetachInactiveScreens=\{Platform\.OS === 'android'\}/s);
  });

  test('Sidebar keeps the overlay mounted after initial warmup', () => {
    const source = stripComments(
      readRepoFile('src/frontend/appShell/sidebar/components/Sidebar/index.tsx'),
    );
    expect(source).toContain('DeferredOverlaySidebar');
    expect(source).toContain('const [mounted, setMounted] = useState(() => !coverVisible);');
    expect(source).toContain('OverlaySidebarPresenceProvider');
  });

  test('SidebarRecents, SidebarDesktopSource, and SidebarConversationList memoize rows and headers', () => {
    const recents = stripComments(
      readRepoFile('src/frontend/appShell/sidebar/components/SidebarRecents/index.tsx'),
    );
    expect(recents).toContain('export const SidebarRecents = memo(');
    expect(recents).toContain('const RemoteSidebarList = memo(');
    expect(recents).toContain('const header = useMemo(');
    expect(recents).toContain('const recentsHeader = useMemo(');
    expect(recents).toContain('const localListHeader = useMemo(');

    const desktopSource = stripComments(
      readRepoFile('src/frontend/appShell/sidebar/components/SidebarDesktopSource/index.tsx'),
    );
    expect(desktopSource).toContain('export const SidebarDesktopSource = memo(');
    expect(desktopSource).toContain('const remoteHeader = useMemo(');

    const list = stripComments(
      readRepoFile('src/frontend/appShell/sidebar/components/SidebarConversationList/index.tsx'),
    );
    expect(list).toContain('export const SidebarConversationList = memo(');
    expect(list).toContain('const SidebarAgentGroup = memo(');
    expect(list).toContain('const disclosure = useMemo(');
  });
});
