import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { IdentityAvatar } from '../identity-avatar';

const mockAvatar = jest.fn(({ children }: { children?: React.ReactNode }) => children);
const mockAvatarBadge = jest.fn(({ children }: { children?: React.ReactNode }) => children);
const mockAvatarImage = jest.fn((_props: unknown) => null);
const mockCameraIcon = jest.fn((_props: unknown) => null);
const mockPencilIcon = jest.fn((_props: unknown) => null);

jest.mock('@cherrystudio/app-icons/icons/camera', () => (props: unknown) => mockCameraIcon(props));
jest.mock('@cherrystudio/app-icons/icons/pencil', () => (props: unknown) => mockPencilIcon(props));

jest.mock('../components/avatar', () => {
  const Avatar = Object.assign((props: { children?: React.ReactNode }) => mockAvatar(props), {
    Badge: (props: { children?: React.ReactNode }) => mockAvatarBadge(props),
    Image: (props: unknown) => mockAvatarImage(props),
  });

  return { Avatar };
});

jest.mock('../../../utils/use-theme-color', () => ({
  useThemeColor: () => '#123456',
}));

describe('IdentityAvatar', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => jest.clearAllMocks());

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('crops a supplied photo without an edit badge', () => {
    render(
      <IdentityAvatar
        source={{ uri: 'file:///profile.png' }}
        accessibilityLabel="Profile avatar"
        size={36}
      />,
    );

    expect(mockAvatar).toHaveBeenCalledWith(
      expect.objectContaining({ accessibilityLabel: 'Profile avatar', size: 36 }),
    );
    expect(mockAvatarImage).toHaveBeenCalledWith(
      expect.objectContaining({
        cachePolicy: 'memory-disk',
        contentFit: 'cover',
        source: { uri: 'file:///profile.png' },
      }),
    );
    expect(mockAvatarBadge).not.toHaveBeenCalled();
  });

  test.each([
    ['camera', mockCameraIcon, mockPencilIcon],
    ['pencil', mockPencilIcon, mockCameraIcon],
  ] as const)('composes the %s edit badge outside the avatar face', (icon, expected, other) => {
    render(<IdentityAvatar accessibilityLabel="Change avatar" editIcon={icon} size={100} />);

    expect(mockAvatarBadge).toHaveBeenCalledWith(
      expect.objectContaining({
        className: 'right-0 bottom-0 border border-border bg-card',
        placement: 'bottom-end',
        style: { borderRadius: 16, height: 32, width: 32 },
      }),
    );
    expect(expected).toHaveBeenCalledWith({ color: '#123456', size: 16 });
    expect(other).not.toHaveBeenCalled();
  });

  function render(element: React.ReactElement) {
    act(() => {
      renderer = create(element);
    });
  }
});
