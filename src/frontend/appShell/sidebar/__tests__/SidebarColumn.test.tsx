import { createContext, useState } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SidebarColumnProvider, useSidebarColumn } from '../SidebarColumn';

type Route = 'chat' | 'more' | 'secondary';
const mockRoute = createContext<Route>('chat');
const mockSetCollapsed = jest.fn();

jest.mock('@/frontend/appShell/navigation/chat', () => ({
  useIsChatFocused: () => jest.requireActual('react').useContext(mockRoute) === 'chat',
}));
jest.mock('@/frontend/appShell/navigationShell/state', () => ({
  useOptionalNavigationShellLayout: () => ({
    isDrawerOverlayEligible: jest.requireActual('react').useContext(mockRoute) !== 'secondary',
  }),
}));
jest.mock('@/frontend/appShell/layout', () => ({
  useCanDockSidebar: () => false,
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
  act(() => navigate('more'));
  expect(readColumn.mock.calls).toEqual([[{ kind: 'overlay' }]]);

  act(() => navigate('secondary'));
  expect(readColumn.mock.calls).toEqual([[{ kind: 'overlay' }], [{ kind: 'inactive' }]]);
  act(() => renderer.unmount());
});
