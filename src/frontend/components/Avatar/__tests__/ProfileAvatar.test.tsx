import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ProfileAvatarImage, ProfileEditableAvatar } from '..';

const mockIdentity = jest.fn((_props: object) => null);
jest.mock('@cherrystudio/ui/components', () => ({
  IdentityAvatar: (props: object) => mockIdentity(props),
}));
jest.mock('@/frontend/hooks/useAvatar', () => ({ useAvatar: () => 'profile-avatar-source' }));

describe('ProfileAvatar', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => jest.clearAllMocks());

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('renders the stored profile image through CherryUI Avatar', () => {
    render(<ProfileAvatarImage accessibilityLabel="Profile avatar" size={36} />);

    expect(mockIdentity).toHaveBeenCalledWith({
      accessibilityLabel: 'Profile avatar',
      size: 36,
      source: 'profile-avatar-source',
    });
  });
  test.each(['camera', 'pencil'] as const)(
    'associates the %s action with the active profile image',
    (icon) => {
      render(<ProfileEditableAvatar accessibilityLabel="Edit avatar" icon={icon} size={100} />);
      expect(mockIdentity).toHaveBeenCalledWith({
        accessibilityLabel: 'Edit avatar',
        size: 100,
        editIcon: icon,
        source: 'profile-avatar-source',
      });
    },
  );
  function render(element: React.ReactElement) {
    act(() => {
      renderer = create(element);
    });
  }
});
