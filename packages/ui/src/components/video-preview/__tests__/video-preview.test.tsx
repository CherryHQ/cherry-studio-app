import { createRef } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { VideoPreview, type VideoPreviewHandle } from '..';

const mockEvents = new Map<string, (event?: unknown) => void>();
const mockPlayer = {
  status: 'readyToPlay',
  play: jest.fn(),
  pause: jest.fn(),
  currentTime: 0,
  duration: 6,
  muted: false,
};
const mockNative = jest.fn();
jest.mock('expo', () => ({
  requireOptionalNativeModule: () => mockNative(),
  useEvent: () => ({ status: mockPlayer.status }),
  useEventListener: (_: unknown, event: string, handler: () => void) =>
    mockEvents.set(event, handler),
}));
jest.mock('expo-video', () => ({
  VideoView: require('react-native').View,
  useVideoPlayer: (_: string, init: (player: typeof mockPlayer) => void) => {
    init(mockPlayer);
    return mockPlayer;
  },
}));

const props = {
  uri: 'file:///documents/a.mp4',
  accessibilityLabel: 'clip',
  fallback: <Text>Unavailable</Text>,
};
let renderer: ReactTestRenderer;
afterEach(() => {
  act(() => renderer.unmount());
  mockEvents.clear();
  jest.clearAllMocks();
});
test('keeps the native player out of unsupported clients and rejects non-local input', () => {
  mockNative.mockReturnValue(null);
  act(() => {
    renderer = create(<VideoPreview {...props} />);
  });
  expect(renderer.root.findByType(Text).props.children).toBe('Unavailable');
  mockNative.mockReturnValue({});
  act(() => {
    renderer.update(<VideoPreview {...props} uri="https://example.org/a.mp4" />);
  });
  expect(renderer.root.findByType(Text).props.children).toBe('Unavailable');
  expect(mockEvents.size).toBe(0);
});
test('seeks each clip instance and advances only once at a coincident trim and media end', async () => {
  mockNative.mockReturnValue({});
  const segment = { id: 'one', inMs: 2100, outMs: 4800, muted: true, onEnd: jest.fn() };
  await act(async () => {
    renderer = create(<VideoPreview {...props} segment={segment} />);
  });
  expect(mockPlayer.currentTime).toBe(2.1);
  expect(mockPlayer.muted).toBe(true);
  expect(mockPlayer.play).toHaveBeenCalledTimes(1);
  mockEvents.get('timeUpdate')?.({ currentTime: 4.7 });
  expect(segment.onEnd).not.toHaveBeenCalled();
  mockEvents.get('timeUpdate')?.({ currentTime: 4.8 });
  mockEvents.get('playToEnd')?.();
  expect(segment.onEnd).toHaveBeenCalledTimes(1);
  act(() => {
    renderer.update(<VideoPreview {...props} segment={{ ...segment, id: 'two' }} />);
  });
  expect(mockPlayer.play).toHaveBeenCalledTimes(2);
});

test('resumes a suspended segment in place and freezes to a valid presentation time', async () => {
  mockNative.mockReturnValue({});
  const ref = createRef<VideoPreviewHandle>();
  const segment = { id: 'cut', inMs: 1000, outMs: 6000, muted: false, onEnd: jest.fn() };
  await act(async () => {
    renderer = create(<VideoPreview {...props} segment={segment} ref={ref} />);
  });
  mockPlayer.currentTime = 3.26;
  act(() => renderer.update(<VideoPreview {...props} segment={segment} suspended ref={ref} />));
  expect(mockPlayer.pause).toHaveBeenCalled();
  act(() => renderer.update(<VideoPreview {...props} segment={segment} ref={ref} />));
  expect(ref.current?.freeze()).toBe(3260);
  mockPlayer.currentTime = 6;
  expect(ref.current?.freeze()).toBe(5999);
});
