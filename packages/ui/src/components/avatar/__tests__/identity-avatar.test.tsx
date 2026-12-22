import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { IdentityAvatar } from '../identity-avatar';

const mockAvatar = jest.fn(({ children }: { children?: React.ReactNode }) => children);
const mockFallback = jest.fn((_props: unknown) => null);
const mockAvatarImage = jest.fn((_props: unknown) => null);

jest.mock('../components/avatar', () => {
  const Avatar = Object.assign((props: { children?: React.ReactNode }) => mockAvatar(props), {
    Fallback: (props: unknown) => mockFallback(props),
    Image: (props: unknown) => mockAvatarImage(props),
  });

  return { Avatar };
});

describe('IdentityAvatar', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => jest.clearAllMocks());

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('crops a supplied photo without rendering a fallback', () => {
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
    expect(mockFallback).not.toHaveBeenCalled();
  });

  test('uses the emoji in preference to a name initial without a photo', () => {
    render(<IdentityAvatar accessibilityLabel="Profile avatar" emoji="🍒" initial="A" />);

    expect(mockFallback).toHaveBeenCalledWith(expect.objectContaining({ children: '🍒' }));
    expect(mockAvatarImage).not.toHaveBeenCalled();
  });

  test('forwards bare mode to Avatar when requested', () => {
    render(<IdentityAvatar accessibilityLabel="Bare avatar" bare emoji="🍒" />);

    expect(mockAvatar).toHaveBeenCalledWith(expect.objectContaining({ bare: true }));
  });

  function render(element: React.ReactElement) {
    act(() => {
      renderer = create(element);
    });
  }
});
