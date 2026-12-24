import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SidebarProfileButton } from '../SidebarProfileButton';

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

test('forwards sidebar presence, disabled state, and navigation callbacks to AccountAvatarMenu', () => {
  mockPresence = 'closed';
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<SidebarProfileButton disabled={false} />);
  });
  expect(lastAccountAvatarMenuProps).toMatchObject({
    active: false,
    disabled: false,
    onBeforeNavigate: mockPrepareAccountNavigation,
    onOpenSettingsSubpage: mockOpenSettingsSubpage,
    preferredAlign: 'start',
    source: 'sidebar',
    subscribeTestID: 'sidebar-account-menu-subscribe',
    testID: 'sidebar-account-menu',
    triggerVariant: 'dock',
    usageTestID: 'sidebar-account-menu-usage',
  });

  mockPresence = 'open';
  act(() => renderer.update(<SidebarProfileButton disabled />));
  expect(lastAccountAvatarMenuProps).toMatchObject({ active: true, disabled: true });

  mockPresence = 'persistent';
  act(() => renderer.update(<SidebarProfileButton disabled={false} />));
  expect(lastAccountAvatarMenuProps).toMatchObject({ active: true, disabled: false });
  act(() => renderer.unmount());
});
