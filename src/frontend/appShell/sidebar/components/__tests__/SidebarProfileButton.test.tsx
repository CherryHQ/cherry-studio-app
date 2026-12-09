import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useCloud } from '@/frontend/hooks/useCloud';

import { SidebarProfileButton } from '../SidebarProfileButton';

const mockCloudRefresh = jest.fn().mockResolvedValue(undefined);
const mockPrepareAccountNavigation = jest.fn();
const mockOpenSettingsSubpage = jest.fn();
let mockPresence: 'closed' | 'open' | 'persistent' = 'open';
let lastAccountAvatarMenuProps: Record<string, unknown> | undefined;

jest.mock('@/frontend/appShell/cloud', () => {
  const { createElement } = jest.requireActual('react');
  return {
    AccountAvatarMenu: (props: Record<string, unknown>) => {
      lastAccountAvatarMenuProps = props;
      return createElement('AccountAvatarMenu', props);
    },
  };
});

jest.mock('@/frontend/hooks/useCloud', () => ({
  useCloud: jest.fn(() => ({ cloud: { refresh: mockCloudRefresh } })),
}));

jest.mock('../../hooks/useSidebarPresence', () => ({
  useSidebarPresence: () => mockPresence,
}));

jest.mock('../../context', () => ({
  useSidebarActions: () => ({
    openSettingsSubpage: mockOpenSettingsSubpage,
    prepareAccountNavigation: mockPrepareAccountNavigation,
  }),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockPresence = 'open';
  lastAccountAvatarMenuProps = undefined;
});

test('forwards sidebar presence and refreshes Cloud only when persistent', () => {
  mockPresence = 'closed';
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<SidebarProfileButton disabled={false} />);
  });
  expect(useCloud).toHaveBeenCalledWith({ enabled: false });
  expect(lastAccountAvatarMenuProps).toMatchObject({
    active: false,
    disabled: false,
    onBeforeNavigate: mockPrepareAccountNavigation,
    onOpenSettingsSubpage: mockOpenSettingsSubpage,
    preferredAlign: 'start',
    source: 'sidebar',
    testID: 'sidebar-account-menu',
  });
  expect(mockCloudRefresh).not.toHaveBeenCalled();

  mockPresence = 'open';
  act(() => renderer.update(<SidebarProfileButton disabled />));
  expect(lastAccountAvatarMenuProps).toMatchObject({ active: true, disabled: true });
  expect(mockCloudRefresh).not.toHaveBeenCalled();

  mockPresence = 'persistent';
  act(() => renderer.update(<SidebarProfileButton disabled={false} />));
  expect(mockCloudRefresh).toHaveBeenCalledWith('if-stale');
  act(() => renderer.unmount());
});
