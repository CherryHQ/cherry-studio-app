import { createContext, type ReactNode, useContext } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SidebarBody } from '../SidebarBody';

const mockDestinationContext = createContext<string | undefined>(undefined);
const mockOpenScheduledTasks = jest.fn();
const mockUseSidebarDestination = jest.fn(() => useContext(mockDestinationContext));

let mockChatSource: {
  source: 'local' | 'remote' | 'team';
  remoteTarget: { connectionId?: string };
} = {
  source: 'local',
  remoteTarget: {},
};
let mockRecentsRenderCount = 0;

jest.mock('@cherrystudio/app-icons/icons/clock', () => () => null);
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    Drawer: {
      Body: ({ children }: { children: (renderViewport: () => ReactNode) => ReactNode }) =>
        children(() => null),
      Navigation: (props: Record<string, unknown>) => createElement('DrawerNavigation', props),
    },
  };
});
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@/frontend/appShell/layout', () => ({
  useChatHeaderHeight: () => 56,
}));
jest.mock('@/frontend/appShell/navigation/chat', () => ({
  useChatSource: () => mockChatSource,
}));
jest.mock('@/frontend/appShell/navigationShell/state', () => ({
  useOptionalNavigationShellLayout: () => ({ shellMode: 'compact-dock' }),
}));
jest.mock('../../context', () => ({
  useSidebarActions: () => ({ openScheduledTasks: mockOpenScheduledTasks }),
}));
jest.mock('../../hooks/useSidebarDestination', () => ({
  useSidebarDestination: () => mockUseSidebarDestination(),
}));
jest.mock('../../SidebarSelectionProvider', () => ({
  useSidebarSelection: () => ({ progress: { value: 0 } }),
  useSidebarSelectionSnapshot: () => false,
}));
jest.mock('../SidebarRecents', () => {
  const { createElement } = jest.requireActual('react');
  return {
    SidebarRecents: ({ navigationRow }: { navigationRow?: ReactNode }) => {
      mockRecentsRenderCount += 1;
      return createElement('SidebarRecents', null, navigationRow);
    },
  };
});

describe('SidebarBody', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockChatSource = { source: 'local', remoteTarget: {} };
    mockRecentsRenderCount = 0;
  });

  afterEach(() => {
    act(() => {
      renderer?.unmount();
    });
    renderer = undefined;
  });

  it('does not subscribe to sidebar destination changes in local mode', () => {
    const body = <SidebarBody dockHeight={64} />;
    act(() => {
      renderer = create(
        <mockDestinationContext.Provider value={undefined}>{body}</mockDestinationContext.Provider>,
      );
    });

    expect(mockUseSidebarDestination).not.toHaveBeenCalled();
    expect(mockRecentsRenderCount).toBe(1);

    act(() => {
      renderer!.update(
        <mockDestinationContext.Provider value="settings">{body}</mockDestinationContext.Provider>,
      );
    });

    expect(mockUseSidebarDestination).not.toHaveBeenCalled();
    expect(mockRecentsRenderCount).toBe(1);
  });

  it('isolates scheduled-tasks destination updates from SidebarRecents in remote mode', () => {
    mockChatSource = { source: 'remote', remoteTarget: { connectionId: 'pc-1' } };
    const body = <SidebarBody dockHeight={64} />;

    act(() => {
      renderer = create(
        <mockDestinationContext.Provider value={undefined}>{body}</mockDestinationContext.Provider>,
      );
    });

    expect(mockRecentsRenderCount).toBe(1);
    expect(renderer!.root.findByProps({ testID: 'sidebar-scheduled-tasks' }).props.isSelected).toBe(
      false,
    );

    act(() => {
      renderer!.update(
        <mockDestinationContext.Provider value="scheduled-tasks">
          {body}
        </mockDestinationContext.Provider>,
      );
    });

    expect(mockRecentsRenderCount).toBe(1);
    expect(renderer!.root.findByProps({ testID: 'sidebar-scheduled-tasks' }).props.isSelected).toBe(
      true,
    );
  });
});
