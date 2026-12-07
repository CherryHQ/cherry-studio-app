import { Surface } from '@cherrystudio/ui/components';
import { createContext, type ReactNode } from 'react';
import { Pressable } from 'react-native-gesture-handler';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SidebarFooter } from '../SidebarFooter';
import { SidebarProfileButton } from '../SidebarProfileButton';

const mockDestinationContext = createContext<string | undefined>(undefined);
const mockOpenSettings = jest.fn();
const mockSelection = { progress: { get: () => 1 }, exit: jest.fn(), requestDelete: jest.fn() };
const mockSelectionSnapshot = {
  isSelecting: true,
  isDeleting: false,
  selectedIds: new Set(['s1']),
};

jest.mock('@cherrystudio/app-icons/icons/trash-2', () => () => null);
jest.mock('@cherrystudio/ui/components', () => ({
  Surface: ({ children }: { children: ReactNode }) => children,
  Spinner: () => null,
}));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('react-native-gesture-handler', () => ({ Pressable: jest.fn(() => null) }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  useAnimatedStyle: (style: () => object) => style(),
}));
jest.mock('uniwind', () => ({
  useUniwind: () => ({ theme: 'dark' }),
  useResolveClassNames: () => ({}),
}));
jest.mock('@/frontend/appShell/navigationShell/state', () => ({
  useOptionalNavigationShellLayout: () => undefined,
}));
jest.mock('@/frontend/hooks/useThemeColor', () => ({ useThemeColor: () => 'black' }));
jest.mock('../../context', () => ({
  useSidebarActions: () => ({ openSettings: mockOpenSettings }),
}));
jest.mock('../../hooks/useDockMetrics', () => ({
  useDockMetrics: () => ({ bottomPadding: 0, insetEnd: 0, insetStart: 0 }),
}));
jest.mock('../../hooks/useSidebarDestination', () => ({
  useSidebarDestination: () =>
    jest.requireActual<typeof import('react')>('react').use(mockDestinationContext),
}));
jest.mock('../../SidebarSelectionProvider', () => ({
  useSidebarSelection: () => mockSelection,
  useSidebarSelectionSnapshot: (select: (state: typeof mockSelectionSnapshot) => unknown) =>
    select(mockSelectionSnapshot),
}));
jest.mock('../SidebarProfileButton', () => ({ SidebarProfileButton: () => null }));

describe('SidebarFooter', () => {
  let renderer: ReactTestRenderer;
  const footer = <SidebarFooter covered={false} dockHeight={48} onDockHeightChange={jest.fn()} />;
  const atDestination = (destination?: string) => (
    <mockDestinationContext.Provider value={destination}>{footer}</mockDestinationContext.Provider>
  );

  beforeEach(() => {
    act(() => {
      renderer = create(atDestination());
    });
  });

  afterEach(() => {
    act(() => renderer.unmount());
  });

  it.each([
    ['sidebar-cancel-selection', 'pill'],
    ['sidebar-delete-selected', 'circle'],
  ])('wraps %s in an interactive %s Surface', (testID, shape) => {
    const surfaces = renderer.root.findAllByType(Surface);
    const surface = surfaces.find((entry) => entry.props.shape === shape);

    expect(surface?.props.interactive).toBe(true);
    expect(surface?.findByType(Pressable).props.testID).toBe(testID);
  });

  it('updates the profile selection when the destination changes without rendering the selection controls again', () => {
    expect(renderer.root.findByType(SidebarProfileButton).props.selected).toBe(false);
    jest.mocked(Pressable).mockClear();

    act(() => renderer.update(atDestination('settings')));

    expect(renderer.root.findByType(SidebarProfileButton).props.selected).toBe(true);
    expect(Pressable).not.toHaveBeenCalled();
  });
});
