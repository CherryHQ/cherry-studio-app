import { createContext, useState } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SidebarColumnProvider, useSidebarColumn } from '../SidebarColumn';

type Route = 'chat' | 'more' | 'secondary';
const mockCanDock = createContext(false);
const mockRoute = createContext<Route>('chat');
const mockSetCollapsed = jest.fn();

const mockUseIsChatFocused = jest.fn(() => jest.requireActual('react').use(mockRoute) === 'chat');

jest.mock('@/frontend/appShell/navigation/chat', () => ({
  useIsChatFocused: (enabled = true) => enabled && mockUseIsChatFocused(),
}));
jest.mock('@/frontend/appShell/navigationShell/state', () => ({
  useOptionalNavigationShellLayout: () => ({ shellMode: 'compact-dock' }),
  useOptionalNavigationShellRoute: () => ({
    isDrawerOverlayEligible: jest.requireActual('react').useContext(mockRoute) !== 'secondary',
    isSettingsRoute: false,
  }),
}));
jest.mock('@/frontend/appShell/layout', () => ({
  useCanDockSidebar: () => jest.requireActual('react').useContext(mockCanDock),
  useWindowFoldRegion: () => null,
}));
jest.mock('@/frontend/data', () => ({ usePreference: () => [false, mockSetCollapsed] }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ left: 0, right: 0 }),
}));

test('keeps drawer consumers stable across compact root tabs and updates them on secondary pages', () => {
  const readColumn = jest.fn();
  function DrawerProbe() {
    readColumn(useSidebarColumn().column);
    return null;
  }
  const column = (
    <SidebarColumnProvider>
      <DrawerProbe />
    </SidebarColumnProvider>
  );
  let navigate!: (route: Route) => void;
  function Shell() {
    const [route, setRoute] = useState<Route>('chat');
    navigate = setRoute;
    return <mockRoute.Provider value={route}>{column}</mockRoute.Provider>;
  }

  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<Shell />);
  });
  expect(mockUseIsChatFocused).not.toHaveBeenCalled();

  act(() => navigate('more'));
  expect(mockUseIsChatFocused).not.toHaveBeenCalled();
  expect(readColumn.mock.calls).toEqual([[{ kind: 'overlay' }]]);

  act(() => navigate('secondary'));
  expect(readColumn.mock.calls).toEqual([[{ kind: 'overlay' }], [{ kind: 'inactive' }]]);
  act(() => renderer.unmount());
});

test('keeps the same conversation mounted as the sidebar docks and undocks', () => {
  const mounted = jest.fn(() => '周六');
  function Draft() {
    const [text] = useState(mounted);
    return <>{text}</>;
  }
  function Shell({ wide }: { wide: boolean }) {
    return (
      <mockCanDock.Provider value={wide}>
        <SidebarColumnProvider>
          <Draft />
        </SidebarColumnProvider>
      </mockCanDock.Provider>
    );
  }
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<Shell wide={false} />);
  });
  act(() => renderer.update(<Shell wide />));
  act(() => renderer.update(<Shell wide={false} />));
  expect(mounted).toHaveBeenCalledTimes(1);
  act(() => renderer.unmount());
});
