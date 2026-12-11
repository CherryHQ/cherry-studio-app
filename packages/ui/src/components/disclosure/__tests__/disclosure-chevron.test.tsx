import { withTiming } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DisclosureChevron } from '../disclosure-chevron';

jest.mock('@cherrystudio/app-icons/icons/chevron-right', () => () => null);

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  Easing: { bezier: () => 'bezier', linear: 'linear' },
  ReduceMotion: { System: 'system' },
  useAnimatedStyle: (factory: () => object) => factory(),
  useSharedValue: (initialValue: number) =>
    jest.requireActual('react').useRef({ get: () => initialValue, set: jest.fn() }).current,
  withTiming: jest.fn((value: number) => value),
}));

describe('DisclosureChevron', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    jest.clearAllMocks();
    renderer = undefined;
  });

  it.each([false, true])('animates only after expanded changes from %s', (initialExpanded) => {
    act(() => {
      renderer = create(<DisclosureChevron expanded={initialExpanded} />);
    });
    expect(withTiming).not.toHaveBeenCalled();

    act(() => renderer!.update(<DisclosureChevron expanded={!initialExpanded} />));
    expect(withTiming).toHaveBeenCalledTimes(1);
    expect(withTiming).toHaveBeenLastCalledWith(initialExpanded ? 0 : 90, expect.any(Object));

    act(() => renderer!.update(<DisclosureChevron expanded={initialExpanded} />));
    expect(withTiming).toHaveBeenCalledTimes(2);
    expect(withTiming).toHaveBeenLastCalledWith(initialExpanded ? 90 : 0, expect.any(Object));
  });
});
