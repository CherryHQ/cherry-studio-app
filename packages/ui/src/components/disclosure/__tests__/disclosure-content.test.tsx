import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { useAnimatedStyle } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DisclosureContent } from '../disclosure-content';

let mockReducedMotion = false;
const mockWithTiming = jest.fn(
  (value: number, _config: object, _finish?: (finished: boolean) => void) => value,
);

jest.mock('react-native-worklets', () => ({ scheduleOnRN: (callback: () => void) => callback() }));
jest.mock('../../../motion-preferences', () => ({ useLiveReducedMotion: () => mockReducedMotion }));

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  Easing: { bezier: () => 'bezier', linear: 'linear' },
  cancelAnimation: jest.fn(),
  useAnimatedStyle: jest.fn((factory: () => object) => factory()),
  ReduceMotion: { Never: 'never' },
  useSharedValue: (initial: unknown) =>
    jest.requireActual('react').useRef({
      get() {
        return this.value;
      },
      set(next: unknown) {
        this.value = next;
      },
      value: initial,
    }).current,
  withDelay: (_delay: number, value: number) => value,
  withTiming: (value: number, config: object, finish?: (finished: boolean) => void) =>
    mockWithTiming(value, config, finish),
}));

describe('DisclosureContent', () => {
  let renderer: ReactTestRenderer | undefined;
  const onClosed = jest.fn();

  function renderContent(children: ReactNode) {
    const content = (
      <DisclosureContent animateOnMount={false} onClosed={onClosed} testID="disclosure">
        {children}
      </DisclosureContent>
    );
    act(() => {
      if (renderer) renderer.update(content);
      else renderer = create(content);
    });
  }

  function measure(height: number) {
    const body = renderer!.root.findAllByType(View).find((node) => node.props.onLayout);
    act(() => body!.props.onLayout({ nativeEvent: { layout: { height } } }));
  }

  afterEach(() => {
    act(() => renderer?.unmount());
    jest.clearAllMocks();
    mockReducedMotion = false;
    renderer = undefined;
  });

  it('renders once for each settled open children update', () => {
    renderContent(<Text>First chunk</Text>);
    jest.mocked(useAnimatedStyle).mockClear();

    renderContent(<Text>Second chunk</Text>);
    expect(useAnimatedStyle).toHaveBeenCalledTimes(1);
    expect(renderer!.root.findByType(Text).props.children).toBe('Second chunk');

    renderContent(<Text>Third chunk</Text>);
    expect(useAnimatedStyle).toHaveBeenCalledTimes(2);
    expect(renderer!.root.findByType(Text).props.children).toBe('Third chunk');
    expect(mockWithTiming).not.toHaveBeenCalled();
  });

  it('keeps the latest open subtree mounted until the collapse reaches zero', () => {
    const nested = (label: string) => (
      <DisclosureContent animateOnMount={false} testID="nested">
        <Text>{label}</Text>
      </DisclosureContent>
    );
    renderContent(nested('First chunk'));
    renderContent(nested('Latest chunk'));
    measure(72);
    const body = renderer!.root.findByType(Text);

    renderContent(null);
    expect(renderer!.root.findByType(Text)).toBe(body);
    expect(body.props.children).toBe('Latest chunk');
    expect(onClosed).not.toHaveBeenCalled();
    expect(mockWithTiming).toHaveBeenLastCalledWith(0, expect.any(Object), expect.any(Function));

    const finishClose = mockWithTiming.mock.lastCall![2]!;
    act(() => finishClose(true));
    expect(renderer!.root.findAllByType(Text)).toHaveLength(0);
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it('finishes a collapse once if Reduce Motion turns on before the animation ends', () => {
    renderContent(<Text>Editor</Text>);
    measure(72);
    renderContent(null);
    const finishClose = mockWithTiming.mock.lastCall![2]!;

    mockReducedMotion = true;
    renderContent(null);
    expect(renderer!.root.findAllByType(Text)).toHaveLength(0);
    expect(onClosed).toHaveBeenCalledTimes(1);

    act(() => finishClose(true));
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it('skips Reanimated hooks while collapsed before first expansion, then animates open cleanly', () => {
    renderContent(null);
    expect(useAnimatedStyle).not.toHaveBeenCalled();

    renderContent(<Text>Revealed</Text>);
    expect(useAnimatedStyle).toHaveBeenCalledTimes(1);
    measure(72);
    expect(mockWithTiming).toHaveBeenLastCalledWith(72, expect.any(Object), expect.any(Function));
  });

  it('shows live content immediately on reversal and ignores the interrupted close', () => {
    renderContent(<Text>Old content</Text>);
    measure(72);
    renderContent(null);
    const finishClose = mockWithTiming.mock.lastCall![2]!;

    renderContent(<Text>Reopened content</Text>);
    expect(renderer!.root.findByType(Text).props.children).toBe('Reopened content');
    expect(mockWithTiming).toHaveBeenLastCalledWith(72, expect.any(Object), expect.any(Function));

    act(() => finishClose(true));
    expect(onClosed).not.toHaveBeenCalled();
    expect(renderer!.root.findByType(Text).props.children).toBe('Reopened content');
  });
});
