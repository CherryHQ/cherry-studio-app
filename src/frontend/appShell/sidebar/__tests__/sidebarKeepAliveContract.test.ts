import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const repoRoot = resolve(__dirname, '../../../../..');

function readRepoFile(relativePath: string) {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8');
}

describe('app keep-alive and sidebar render isolation contract', () => {
  test('MainTabsNavigator keeps visited root tabs attached', () => {
    const source = readRepoFile(
      'src/frontend/appShell/navigationShell/MainTabsNavigator/MainTabsNavigator.tsx',
    );
    expect(source).toContain('detachInactiveScreens={false}');
  });

  test('Sidebar keeps the overlay mounted after initial warmup', () => {
    const source = readRepoFile('src/frontend/appShell/sidebar/components/Sidebar.tsx');
    expect(source).toContain('DeferredOverlaySidebar');
    expect(source).toContain('const [mounted, setMounted] = useState(() => !coverVisible);');
    expect(source).toContain('OverlaySidebarPresenceProvider');
  });

  test('SidebarRecents and SidebarConversationList memoize rows and list headers', () => {
    const recents = readRepoFile('src/frontend/appShell/sidebar/components/SidebarRecents.tsx');
    expect(recents).toContain('export const SidebarRecents = memo(');
    expect(recents).toContain('const header = useMemo(');
    expect(recents).toContain('const recentsHeader = useMemo(');
    expect(recents).toContain('const localListHeader = useMemo(');

    const list = readRepoFile(
      'src/frontend/appShell/sidebar/components/SidebarConversationList.tsx',
    );
    expect(list).toContain('export const SidebarConversationList = memo(');
    expect(list).toContain('const SidebarAgentGroup = memo(');
    expect(list).toContain('const disclosure = useMemo(');
  });
});
