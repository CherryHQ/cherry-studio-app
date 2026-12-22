import { withSpring, withTiming } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useLiveReducedMotion } from '../../../motion-preferences';
import { DisclosureChevron, PanelChevron } from '../disclosure-chevron';

jest.mock('../../../motion-preferences', () => ({ useLiveReducedMotion: jest.fn(() => false) }));
jest.mock('@cherrystudio/app-icons/icons/chevron-down', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/chevron-right', () => () => null);

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  Easing: { bezier: () => 'bezier', linear: 'linear' },
  ReduceMotion: { System: 'system', Never: 'never' },
  useAnimatedStyle: (factory: () => object) => factory(),
  useSharedValue: (initialValue: number) =>
    jest.requireActual('react').useRef({ get: () => initialValue, set: jest.fn() }).current,
  withSpring: jest.fn((value: number) => value),
  withTiming: jest.fn((value: number) => value),
}));

describe('DisclosureChevron', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    jest.clearAllMocks();
    jest.mocked(useLiveReducedMotion).mockReturnValue(false);
    renderer = undefined;
  });

  it('rotates a panel indicator between closed and open positions', () => {
    act(() => {
      renderer = create(<PanelChevron expanded={false} />);
    });
    act(() => renderer!.update(<PanelChevron expanded />));
    expect(withSpring).toHaveBeenLastCalledWith(180, expect.any(Object));
    act(() => renderer!.update(<PanelChevron expanded={false} />));
    expect(withSpring).toHaveBeenLastCalledWith(0, expect.any(Object));
    expect(withTiming).not.toHaveBeenCalled();
  });

  it('skips the spring when opening a panel with reduced motion', () => {
    jest.mocked(useLiveReducedMotion).mockReturnValue(true);
    act(() => {
      renderer = create(<PanelChevron expanded={false} />);
    });
    act(() => renderer!.update(<PanelChevron expanded />));
    expect(withSpring).not.toHaveBeenCalled();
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
