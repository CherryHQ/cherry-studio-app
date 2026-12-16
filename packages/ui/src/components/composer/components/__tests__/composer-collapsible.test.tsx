import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { duration, easing } from '../../../../motion';
import { ComposerCollapsible } from '../composer-collapsible';

const mockReducedMotion = { value: false };
const mockWithDelay = jest.fn((_delay: number, value: number) => value);
const mockWithTiming = jest.fn(
  (value: number, _config?: object, _finish?: (completed: boolean) => void) => value,
);
jest.mock('react-native-worklets', () => ({ scheduleOnRN: (callback: () => void) => callback() }));

jest.mock('../../../../motion-preferences', () => ({
  useLiveReducedMotion: () => mockReducedMotion.value,
}));
jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual('react-native');

  return {
    __esModule: true,
    default: { View },
    Easing: { bezier: () => 'bezier' },
    cancelAnimation: jest.fn(),
    useAnimatedStyle: (factory: () => object) => factory(),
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
    withDelay: (delay: number, value: number) => mockWithDelay(delay, value),
    withTiming: (...args: unknown[]) => mockWithTiming(...(args as [number])),
  };
});

// `Composer.Collapsible` reads no context, so unlike its siblings it stands on
// its own — that is the point of it being a plain container.
describe('Composer.Collapsible', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockReducedMotion.value = false;
    jest.clearAllMocks();
  });

  function render(children: React.ReactNode, onClosed?: () => void) {
    act(() => {
      renderer = create(
        <ComposerCollapsible onClosed={onClosed} testID="row">
          {children}
        </ComposerCollapsible>,
      );
    });

    return renderer!;
  }

  function update(tree: ReactTestRenderer, children: React.ReactNode, onClosed?: () => void) {
    act(() => {
      tree.update(
        <ComposerCollapsible onClosed={onClosed} testID="row">
          {children}
        </ComposerCollapsible>,
      );
    });
  }

  // A testID matches both the component that declares it and the host view it
  // renders; the innermost one is the one carrying the resolved props.
  function row(tree: ReactTestRenderer) {
    const matches = tree.root.findAllByProps({ testID: 'row' });

    return matches[matches.length - 1]!;
  }

  it('renders what it is given', () => {
    const tree = render(<Text>Searching the web</Text>);

    expect(tree.root.findAllByType(Text)).toHaveLength(1);
    expect(row(tree).props.pointerEvents).toBe('auto');
  });

  it('keeps the last frame on screen so the collapse has something to shrink', () => {
    const tree = render(<Text>Searching the web</Text>);

    update(tree, null);

    // The caller has already stopped passing it; without the held frame this
    // would be an empty box animating down to nothing.
    expect(tree.root.findAllByType(Text)).toHaveLength(1);
    expect(row(tree).props.accessibilityElementsHidden).toBe(true);
    expect(row(tree).props.importantForAccessibility).toBe('no-hide-descendants');
    expect(row(tree).props.pointerEvents).toBe('none');
  });

  it('releases the closing tree only if that collapse is still current', () => {
    const onClosed = jest.fn();
    const tree = render(<Text>First</Text>, onClosed);
    update(tree, null, onClosed);
    const firstClose = mockWithTiming.mock.calls.at(-1)?.[2];
    expect(firstClose).toBeDefined();
    update(tree, <Text>Second</Text>, onClosed);
    act(() => firstClose!(true));
    expect(tree.root.findByType(Text).props.children).toBe('Second');
    expect(onClosed).not.toHaveBeenCalled();

    update(tree, null, onClosed);
    const secondClose = mockWithTiming.mock.calls.at(-1)?.[2];
    act(() => secondClose!(true));
    expect(tree.root.findAllByType(Text)).toHaveLength(0);
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it('calls the latest onClosed once the collapse animation finishes', () => {
    const onClosed = jest.fn();
    const latestOnClosed = jest.fn();
    const tree = render(<Text>Body</Text>, onClosed);

    update(tree, null, onClosed);
    const finishClose = mockWithTiming.mock.calls.at(-1)?.[2];
    expect(finishClose).toBeDefined();
    expect(onClosed).not.toHaveBeenCalled();

    mockWithTiming.mockClear();
    update(tree, null, latestOnClosed);
    expect(mockWithTiming).not.toHaveBeenCalled();
    expect(latestOnClosed).not.toHaveBeenCalled();

    act(() => finishClose!(true));
    expect(onClosed).not.toHaveBeenCalled();
    expect(latestOnClosed).toHaveBeenCalledTimes(1);
  });

  it('treats a false child as collapsed, not as content', () => {
    // `{cond && <x />}` yields false rather than null, and a row that renders it
    // as content would sit there at full height showing nothing.
    const tree = render(false);

    expect(row(tree).props.pointerEvents).toBe('none');
  });

  it('reopens with the new content rather than the held frame', () => {
    const tree = render(<Text>Searching the web</Text>);

    update(tree, null);
    update(tree, <Text>Reading 3 sources</Text>);

    const [text] = tree.root.findAllByType(Text);

    expect(text?.props.children).toBe('Reading 3 sources');
  });

  // Structural rather than behavioural, because the failure it guards is
  // invisible to a renderer that never lays anything out: measured in flow, the
  // content of a row that starts collapsed never lays out at all, `onLayout`
  // never fires, and the row stays shut forever while every other test passes.
  it('measures its content out of flow so a closed row can still report a height', () => {
    const tree = render(<Text>Searching the web</Text>);
    const measured = tree.root.findAll((node) => typeof node.props.onLayout === 'function');

    expect(measured[measured.length - 1]?.props.className).toContain('absolute');
  });

  it('delays the opening fade once, resizes without refading, and fades early on close', () => {
    const tree = render(null);
    update(tree, <Text>Delayed</Text>);
    expect(mockWithTiming).not.toHaveBeenCalled();

    const measured = tree.root.findAll((node) => typeof node.props.onLayout === 'function').at(-1);
    act(() => measured!.props.onLayout({ nativeEvent: { layout: { height: 48 } } }));

    const { settle } = easing;
    const heightTiming = { duration: duration.base, easing: settle, reduceMotion: 'never' };
    expect(mockWithTiming).toHaveBeenNthCalledWith(1, 1, {
      duration: duration.fast - 40,
      easing: settle,
      reduceMotion: 'never',
    });
    expect(mockWithDelay).toHaveBeenCalledWith(50, 1);
    expect(mockWithTiming).toHaveBeenNthCalledWith(2, 48, heightTiming, expect.any(Function));

    act(() => measured!.props.onLayout({ nativeEvent: { layout: { height: 72 } } }));
    expect(mockWithTiming).toHaveBeenNthCalledWith(3, 72, heightTiming, expect.any(Function));
    expect(mockWithDelay).toHaveBeenCalledTimes(1);
    expect(row(tree).props.style.opacity).toBe(1);

    update(tree, null);
    expect(mockWithTiming).toHaveBeenNthCalledWith(4, 0, {
      duration: duration.instant,
      easing: settle,
      reduceMotion: 'never',
    });
    expect(mockWithTiming).toHaveBeenNthCalledWith(5, 0, heightTiming, expect.any(Function));

    update(tree, <Text>Reopened</Text>);
    expect(mockWithDelay).toHaveBeenCalledTimes(2);
    expect(mockWithTiming).toHaveBeenLastCalledWith(72, heightTiming, expect.any(Function));
  });

  it('reports active transition state until completion or unmount', () => {
    const onAnimatingChange = jest.fn();
    const onClosed = jest.fn();
    act(() => {
      renderer = create(
        <ComposerCollapsible onAnimatingChange={onAnimatingChange} onClosed={onClosed} testID="row">
          <Text>Body</Text>
        </ComposerCollapsible>,
      );
    });
    const measured = renderer!.root
      .findAll((node) => typeof node.props.onLayout === 'function')
      .at(-1);
    act(() => measured!.props.onLayout({ nativeEvent: { layout: { height: 48 } } }));
    expect(onAnimatingChange).toHaveBeenNthCalledWith(1, true);

    const finishOpen = mockWithTiming.mock.calls.at(-1)?.[2];
    act(() => finishOpen!(true));
    expect(onAnimatingChange).toHaveBeenNthCalledWith(2, false);

    act(() => {
      renderer!.update(
        <ComposerCollapsible onAnimatingChange={onAnimatingChange} onClosed={onClosed} testID="row">
          {null}
        </ComposerCollapsible>,
      );
    });
    expect(onAnimatingChange).toHaveBeenNthCalledWith(3, true);
    const finishClose = mockWithTiming.mock.calls.at(-1)?.[2];
    act(() => renderer!.unmount());
    renderer = undefined;
    expect(onAnimatingChange).toHaveBeenNthCalledWith(4, false);
    act(() => finishClose!(true));
    expect(onClosed).not.toHaveBeenCalled();
  });

  it('lands on the final size instead of animating when motion is reduced', () => {
    mockReducedMotion.value = true;

    const onClosed = jest.fn();
    const tree = render(<View />, onClosed);
    const measured = tree.root.findAll((node) => typeof node.props.onLayout === 'function').at(-1);
    act(() => measured!.props.onLayout({ nativeEvent: { layout: { height: 48 } } }));
    update(tree, <View />, onClosed);
    expect(row(tree).props.style).toEqual({ height: 'auto', opacity: 1 });
    expect(onClosed).not.toHaveBeenCalled();

    update(tree, null, onClosed);
    expect(row(tree).props.style).toEqual({ height: 0, opacity: 0 });
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(mockWithDelay).not.toHaveBeenCalled();

    expect(mockWithTiming).not.toHaveBeenCalled();
  });

  it('keeps settled open in normal flow without clipping nested/streaming resizes or 1-frame collapse', () => {
    const onAnimatingChange = jest.fn();
    const onClosed = jest.fn();
    act(() => {
      renderer = create(
        <ComposerCollapsible
          animateOnMount={false}
          onAnimatingChange={onAnimatingChange}
          onClosed={onClosed}
          testID="row"
        >
          <Text>Translated</Text>
        </ComposerCollapsible>,
      );
    });
    const tree = renderer!;
    const measuredBeforeLayout = tree.root
      .findAll((node) => typeof node.props.onLayout === 'function')
      .at(-1)!;
    // Always attaches the animated clip style from render 1 (`height: 'auto'`) so Fabric never drops height.
    expect(measuredBeforeLayout.props.className).toBeUndefined();
    expect(row(tree).props.style).toEqual({ height: 'auto', opacity: 1 });
    expect(mockWithTiming).not.toHaveBeenCalled();
    expect(mockWithDelay).not.toHaveBeenCalled();
    expect(onAnimatingChange).not.toHaveBeenCalled();

    act(() => measuredBeforeLayout.props.onLayout({ nativeEvent: { layout: { height: 48 } } }));
    const measuredAfterLayout = tree.root
      .findAll((node) => typeof node.props.onLayout === 'function')
      .at(-1)!;
    expect(measuredAfterLayout.props.className).toBeUndefined();
    expect(row(tree).props.style).toEqual({ height: 'auto', opacity: 1 });

    // Resizes while settled open (streaming text or nested disclosures) stay in normal flow with zero withTiming restarts.
    act(() => measuredAfterLayout.props.onLayout({ nativeEvent: { layout: { height: 72 } } }));
    expect(mockWithTiming).not.toHaveBeenCalled();
    expect(mockWithDelay).not.toHaveBeenCalled();
    expect(onAnimatingChange).not.toHaveBeenCalled();

    // Collapsing starts smoothly from the latest measured height and stays in normal flow until settled.
    const { settle } = easing;
    const heightTiming = { duration: duration.base, easing: settle, reduceMotion: 'never' };
    act(() => {
      tree.update(
        <ComposerCollapsible
          animateOnMount={false}
          onAnimatingChange={onAnimatingChange}
          onClosed={onClosed}
          testID="row"
        >
          {null}
        </ComposerCollapsible>,
      );
    });
    // Mid-close reopen retargets to the latest measured height (72) even if onLayout does not refire.
    act(() => {
      tree.update(
        <ComposerCollapsible
          animateOnMount={false}
          onAnimatingChange={onAnimatingChange}
          onClosed={onClosed}
          testID="row"
        >
          <Text>Reopened Mid-Close</Text>
        </ComposerCollapsible>,
      );
    });
    expect(mockWithDelay).toHaveBeenCalledWith(50, 1);
    expect(mockWithTiming).toHaveBeenLastCalledWith(72, heightTiming, expect.any(Function));

    // Completing open removes absolute while holding height=72 on that commit, then releases to 'auto' in useLayoutEffect.
    const finishMidReopen = mockWithTiming.mock.calls.at(-1)?.[2];
    act(() => finishMidReopen!(true));
    expect(
      tree.root.findAll((node) => typeof node.props.onLayout === 'function').at(-1)?.props
        .className,
    ).toBeUndefined();
    expect(row(tree).props.style).toEqual({ height: 72, opacity: 1 });
    act(() => {
      tree.update(
        <ComposerCollapsible
          animateOnMount={false}
          onAnimatingChange={onAnimatingChange}
          onClosed={onClosed}
          testID="row"
        >
          <Text>Reopened Mid-Close</Text>
        </ComposerCollapsible>,
      );
    });
    expect(row(tree).props.style).toEqual({ height: 'auto', opacity: 1 });

    // Full collapse -> onClosed -> reopen still animates cleanly.
    act(() => {
      tree.update(
        <ComposerCollapsible
          animateOnMount={false}
          onAnimatingChange={onAnimatingChange}
          onClosed={onClosed}
          testID="row"
        >
          {null}
        </ComposerCollapsible>,
      );
    });
    const finishClose = mockWithTiming.mock.calls.at(-1)?.[2];
    expect(finishClose).toBeDefined();
    act(() => finishClose!(true));
    expect(onClosed).toHaveBeenCalledTimes(1);

    mockWithTiming.mockClear();
    mockWithDelay.mockClear();
    act(() => {
      tree.update(
        <ComposerCollapsible
          animateOnMount={false}
          onAnimatingChange={onAnimatingChange}
          onClosed={onClosed}
          testID="row"
        >
          <Text>Reopened</Text>
        </ComposerCollapsible>,
      );
    });
    const measuredReopen = tree.root
      .findAll((node) => typeof node.props.onLayout === 'function')
      .at(-1)!;
    act(() => measuredReopen.props.onLayout({ nativeEvent: { layout: { height: 56 } } }));
    expect(mockWithDelay).toHaveBeenCalledWith(50, 1);
    expect(mockWithTiming).toHaveBeenLastCalledWith(56, heightTiming, expect.any(Function));
  });

  it('collapses cleanly when closed before initial measurement with animateOnMount false', () => {
    const onClosed = jest.fn();
    act(() => {
      renderer = create(
        <ComposerCollapsible animateOnMount={false} onClosed={onClosed} testID="row">
          <Text>Translated</Text>
        </ComposerCollapsible>,
      );
    });
    const tree = renderer!;

    act(() => {
      tree.update(
        <ComposerCollapsible animateOnMount={false} onClosed={onClosed} testID="row">
          {null}
        </ComposerCollapsible>,
      );
    });
    expect(mockWithTiming).toHaveBeenNthCalledWith(1, 0, {
      duration: duration.instant,
      easing: easing.settle,
      reduceMotion: 'never',
    });
    expect(mockWithTiming).toHaveBeenNthCalledWith(
      2,
      0,
      { duration: duration.base, easing: easing.settle, reduceMotion: 'never' },
      expect.any(Function),
    );
    const finishClose = mockWithTiming.mock.calls.at(-1)?.[2];
    expect(finishClose).toBeDefined();
    act(() => finishClose!(true));
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(tree.root.findAllByType(Text)).toHaveLength(0);
  });
});
