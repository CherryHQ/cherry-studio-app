import { Platform, StyleSheet, TextInput, View } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ComposerEditor, ComposerEditorAccessories } from '../components/composer-editor';
import type { useComposerExpansion } from '../components/composer-expansion';

const mockTiming = jest.fn((target: number, _motion: object) => target);
let mockExpansion: ReturnType<typeof useComposerExpansion> = null;

jest.mock('@cherrystudio/app-icons/icons/maximize-2', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/minimize-2', () => () => null);
jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View },
    Easing: { bezier: () => 'settle' },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { System: 'system' },
    interpolate: (value: number, _input: number[], [from, to]: [number, number]) =>
      from + (to - from) * value,
    useDerivedValue: (read: () => unknown) => ({ get: read }),
    useAnimatedReaction: jest.fn(),
    useAnimatedStyle: (read: () => object) => ({ read }),
    useSharedValue: (initial: number) => {
      const cell = React.useRef(initial);
      return {
        get: () => cell.current,
        set: (next: number) => {
          cell.current = next;
        },
      };
    },
    withTiming: (target: number, motion: object) => mockTiming(target, motion),
  };
});

jest.mock('../components/composer-expansion', () => ({
  composerExpansionAccessorySlot: 40,
  useComposerExpansion: () => mockExpansion,
}));

describe('Composer.Editor', () => {
  let renderer: ReactTestRenderer;
  let visible: boolean;
  const keyboard = { get: () => visible } as SharedValue<boolean>;
  const renderEditor = (active: boolean, restingTrailingActionCount = 1) => (
    <ComposerEditor
      active={active}
      activeSignal={keyboard}
      expandLabel="Expand"
      field={<TextInput />}
      restingTrailingActionCount={restingTrailingActionCount}
    />
  );
  const fieldFrame = () =>
    renderer.root
      .findAllByType(View)
      .map((view) => view.props.style?.read?.())
      .find((style) => style?.left !== undefined && style?.right !== undefined);
  const editorHeight = () =>
    renderer.root
      .findAllByType(View)
      .map((view) => view.props.style?.read?.())
      .find((style) => style?.height !== undefined && style.left === undefined)?.height;
  beforeEach(() => {
    visible = false;
    mockExpansion = null;
    mockTiming.mockReset().mockImplementation((target) => target);
    act(() => {
      renderer = create(renderEditor(false));
    });
  });
  afterEach(() => act(() => renderer.unmount()));

  it('keeps the resting field clear of both trailing actions without adding a leading slot', () => {
    expect(fieldFrame()).toMatchObject({ left: 40, right: 40 });
    act(() => renderer.update(renderEditor(false, 2)));
    expect(fieldFrame()).toMatchObject({ left: 40, right: 80 });
  });

  it('opens and closes from the keyboard even while React still renders the previous state', () => {
    mockTiming.mockReturnValue(0.5);
    visible = true;
    expect(fieldFrame()).toMatchObject({ left: 0, right: 0 });
    act(() => renderer.update(renderEditor(true)));
    visible = false;
    expect(fieldFrame()).toMatchObject({ left: 40, right: 40 });
    visible = true;
    expect(fieldFrame()).toMatchObject({ left: 0, right: 0 });
  });

  it('fits the measured draft after keyboard dismissal and shrinks again when it fits on one line', () => {
    const measure = (height: number) => {
      const field = renderer.root.findAllByType(View).find((view) => view.props.onLayout);
      act(() => field!.props.onLayout({ nativeEvent: { layout: { height } } }));
    };
    visible = true;
    measure(80);
    expect(fieldFrame()).toMatchObject({ height: 80, left: 0, right: 0 });
    expect(fieldFrame()?.bottom).toBeUndefined();
    expect(editorHeight()).toBe(122);
    expect(mockTiming).not.toHaveBeenCalledWith(80, expect.anything());
    visible = false;
    expect(fieldFrame()).toMatchObject({ height: 80, left: 40, right: 40 });
    expect(editorHeight()).toBe(80);
    // The narrower resting field may wrap onto more lines.
    measure(104);
    expect(fieldFrame()).toMatchObject({ height: 104, left: 40, right: 40 });
    expect(editorHeight()).toBe(104);
    measure(200);
    expect(fieldFrame()).toMatchObject({ height: 132, left: 40, right: 40 });
    expect(editorHeight()).toBe(132);
    measure(20);
    expect(fieldFrame()).toMatchObject({ height: 32, left: 40, right: 40 });
    expect(editorHeight()).toBe(32);
  });

  it('snaps morphFrame height on Android instead of interpolating per frame', () => {
    const originalOS = Platform.OS;
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    try {
      act(() => renderer.update(renderEditor(false)));
      mockTiming.mockReturnValue(0.5);
      visible = true;
      expect(editorHeight()).toBe(74);
      expect(fieldFrame()?.bottom).toBeUndefined();
      visible = false;
      expect(editorHeight()).toBe(32);
    } finally {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: originalOS });
    }
  });

  it('preserves pixel-grid-aligned fractional layout heights and ignores non-finite values', () => {
    const measure = (height: number) => {
      const field = renderer.root.findAllByType(View).find((view) => view.props.onLayout);
      act(() => field!.props.onLayout({ nativeEvent: { layout: { height } } }));
    };
    const fractionalHeight = 48.29090881347656; // 166 px at dpr 3.4375
    measure(fractionalHeight);
    expect(editorHeight()).toBe(fractionalHeight);
    measure(Number.NaN);
    expect(editorHeight()).toBe(fractionalHeight);
    measure(Number.POSITIVE_INFINITY);
    expect(editorHeight()).toBe(fractionalHeight);
    measure(20);
    expect(editorHeight()).toBe(32);
    measure(200);
    expect(editorHeight()).toBe(132);
  });

  it('holds static expanded layout and applies GPU translateY offsets throughout presentation', () => {
    const cell = <T,>(initial: T) => {
      let current = initial;
      return {
        get: () => current,
        set: (next: T | ((prev: T) => T)) => {
          current = typeof next === 'function' ? (next as (prev: T) => T)(current) : next;
        },
      } as SharedValue<T>;
    };
    const progress = cell(0);
    const accessoryLift = cell(-40);
    const sheetOffset = cell(320);
    const extraHeight = cell(0);
    const hasAccessoriesRow = cell(false);
    const accessoriesCompactHeight = cell(0);
    const accessoriesLiveHeight = cell(0);
    mockExpansion = {
      state: { isExpanded: false, isPresented: false },
      actions: { expand: jest.fn(), collapse: jest.fn(), resizeContent: jest.fn() },
      meta: {
        accessoriesCompactHeight,
        accessoriesLiveHeight,
        accessoryLift,
        compactDockHeight: cell(150),
        contentInset: cell(150),
        dockLift: cell(0),
        editorMorphing: cell(false),
        extraBottomOffset: cell(0),
        extraHeight,
        hasAccessoriesRow,
        keyboardTrackingEnabled: cell(true),
        progress,
        sheetOffset,
      },
    };
    visible = true;

    const renderWithAccessories = () => (
      <>
        <ComposerEditorAccessories collapseLabel="Collapse" testID="composer-collapse">
          <View testID="attachments" />
        </ComposerEditorAccessories>
        <ComposerEditor
          active
          activeSignal={keyboard}
          expandLabel="Expand"
          field={<TextInput />}
          testID="composer-expand"
        >
          <View testID="toolbar-child" />
        </ComposerEditor>
      </>
    );

    act(() => {
      renderer = create(renderWithAccessories());
    });
    expect(hasAccessoriesRow.get()).toBe(true);
    const expandButtons = () =>
      renderer.root.findAll(
        (node) => node.type === View && node.props.testID === 'composer-expand',
      );
    const expansionSpacers = () =>
      renderer.root.findAll(
        (node) => node.type === View && node.props.testID === 'composer-expansion-spacer',
      );
    expect(expandButtons()).toHaveLength(1);
    expect(expansionSpacers()).toHaveLength(0);

    // Begin expanding: layout switches once to full expanded geometry via mounted spacer; GPU offsets start at compact positions.
    mockExpansion.state = { isExpanded: true, isPresented: true };
    extraHeight.set(420);
    progress.set(0.5);
    accessoryLift.set(-20);
    sheetOffset.set(160);
    act(() => renderer.update(renderWithAccessories()));

    expect(expandButtons()).toHaveLength(0);
    expect(expansionSpacers()).toHaveLength(1);
    expect(expansionSpacers()[0].props.style.read()).toEqual({ height: 420 });
    expect(fieldFrame()).toEqual({ bottom: 42, height: undefined, left: 0, right: 0 });
    expect(editorHeight()).toBeLessThan(120);
    const accessoriesRow = renderer.root
      .findAllByType(View)
      .find(
        (view) =>
          StyleSheet.flatten(view.props.style)?.minHeight === 40 &&
          view.props.className === 'relative',
      );
    expect(StyleSheet.flatten(accessoriesRow?.props.style)).toMatchObject({
      minHeight: 40,
      paddingRight: 40,
    });

    const toolbarAnimatedView = renderer.root
      .findAllByType(View)
      .find(
        (view) =>
          typeof view.props.style?.read === 'function' &&
          view.props.className === 'absolute right-0 bottom-0 left-0 flex-row items-center gap-2',
      );
    expect(toolbarAnimatedView?.props.style.read()).toEqual({
      transform: [{ translateY: -160 }],
    });
    sheetOffset.set(0);
    expect(toolbarAnimatedView?.props.style.read()).toEqual({
      transform: [{ translateY: 0 }],
    });

    const fieldAnimatedView = renderer.root
      .findAllByType(View)
      .find(
        (view) =>
          Array.isArray(view.props.style) && typeof view.props.style[1]?.read === 'function',
      );
    expect(fieldAnimatedView?.props.style[1].read()).toEqual({
      transform: [{ translateY: -20 }],
    });

    // While presented, the conditional spacer provides extraHeight while morphFrame stays compact.
    expect(expansionSpacers()).toHaveLength(1);

    // Mid-collapse (isExpanded=false, isPresented=true): keep expanded layout & keep expand trigger hidden.
    mockExpansion.state = { isExpanded: false, isPresented: true };
    act(() => renderer.update(renderWithAccessories()));
    expect(expandButtons()).toHaveLength(0);
    expect(expansionSpacers()).toHaveLength(1);
    expect(
      renderer.root
        .findAllByType(View)
        .find((view) => StyleSheet.flatten(view.props.style)?.minHeight === 40),
    ).toBeDefined();

    // Collapse finishes: unmounts spacer synchronously even before extraHeight clears, keeping compact height & showing expand trigger.
    mockExpansion.state = { isExpanded: false, isPresented: false };
    act(() => renderer.update(renderWithAccessories()));
    expect(expansionSpacers()).toHaveLength(0);
    expect(editorHeight()).toBeLessThan(120);
    expect(fieldFrame()).toEqual({ bottom: undefined, height: 32, left: 0, right: 0 });
    extraHeight.set(0);
    expect(expandButtons()).toHaveLength(1);
  });
});
