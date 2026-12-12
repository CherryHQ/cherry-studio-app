import { KeyboardSpacer } from '@cherrystudio/ui/layout';
import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

let mockHeight = 0;
let mockProgress = 0;

jest.mock('react-native-keyboard-controller', () => ({
  useReanimatedKeyboardAnimation: () => ({
    height: { get: () => mockHeight },
    progress: { get: () => mockProgress },
  }),
}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  useAnimatedStyle: (read: () => object) => read,
}));

it('reserves only the live keyboard lift in addition to the existing dock inset', () => {
  let renderer: ReactTestRenderer;
  act(() => {
    renderer = create(<KeyboardSpacer bottomInset={34} />);
  });
  const read = renderer!.root.findByType(View).props.style;
  expect(read().height).toBe(0);
  mockHeight = -150;
  mockProgress = 0.5;
  expect(read().height).toBe(139);
  mockHeight = -300;
  mockProgress = 1;
  expect(read().height).toBe(278);
  mockHeight = 0;
  mockProgress = 0;
  expect(read().height).toBe(0);
  act(() => renderer.unmount());
});
