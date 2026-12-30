import { Platform, TextInput, View } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { duration, easing } from '../../../motion';
import {
  ComposerEditor,
  ComposerEditorAccessories,
  ComposerEditorSecondary,
  useComposerEditorInput,
} from '../components/composer-editor';
import type { useComposerExpansion } from '../components/composer-expansion';
import { ComposerFocusContext } from '../hooks/use-composer-context';

const mockReactions: (() => void)[] = [];
const mockTransitions: {
  complete?: (finished: boolean) => void;
  config?: unknown;
  target: number;
}[] = [];
const mockTiming = jest.fn(
  (target: number, config: unknown, complete?: (finished: boolean) => void) => {
    mockTransitions.push({ target, config, complete });
    return target;
  },
);
let mockExpansion: ReturnType<typeof useComposerExpansion> = null;

jest.mock('@cherrystudio/app-icons/icons/maximize-2', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/minimize-2', () => () => null);
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: jest.fn((callback: (...args: unknown[]) => void, ...args: unknown[]) =>
    callback(...args),
  ),
}));
jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const { View: MockView } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View: MockView },
    Easing: { bezier: () => 'sheet' },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { System: 'system' },
    interpolate: (value: number, [inStart, inEnd]: number[], [outStart, outEnd]: number[]) => {
      const ratio =
        inEnd === inStart ? 0 : Math.min(1, Math.max(0, (value - inStart) / (inEnd - inStart)));
      return outStart + (outEnd - outStart) * ratio;
    },
    useDerivedValue: (read: () => unknown) => ({ get: read }),
    useAnimatedRef: () => null,
    measure: () => null,
    useAnimatedReaction: <T,>(prepare: () => T, react: (value: T, previous: T | null) => void) => {
      const index = React.useRef<number | undefined>(undefined);
      const previous = React.useRef<T | null>(null);
      if (index.current === undefined) index.current = mockReactions.length;
      const evaluate = () => {
        const next = prepare();
        react(next, previous.current);
        previous.current = next;
      };
      mockReactions[index.current] = evaluate;
      evaluate();
    },
    useAnimatedStyle: (read: () => object) => ({ read }),
    useSharedValue: (initial: unknown) => {
      const cell = React.useRef(initial);
      const handle = React.useRef<{
        get: () => unknown;
        set: (next: unknown) => void;
      } | null>(null);
      if (!handle.current) {
        handle.current = {
          get: () => cell.current,
          set: (next: unknown) => {
            cell.current = typeof next === 'function' ? next(cell.current) : next;
          },
        };
      }
      return handle.current;
    },
    withTiming: (target: number, motion: object, complete?: (finished: boolean) => void) =>
      mockTiming(target, motion, complete),
  };
});

jest.mock('../components/composer-expansion', () => ({
  composerExpansionAccessorySlot: 40,
  useComposerExpansion: () => mockExpansion,
}));

function runReactions() {
  act(() => {
    for (const run of mockReactions) run?.();
  });
}

describe('Composer.Editor', () => {
  let renderer: ReactTestRenderer;
  let visible: boolean;
  const keyboard = { get: () => visible } as SharedValue<boolean>;
  const focus = {
    clearFieldFocusRect: jest.fn(),
    focusInput: jest.fn(),
    registerInput: jest.fn(),
    setFieldFocusRect: jest.fn(),
  };
  const renderEditor = (active: boolean, restingTrailingActionCount = 1) => (
    <ComposerFocusContext value={focus}>
      <ComposerEditor
        active={active}
        activeSignal={keyboard}
        expandLabel="Expand"
        field={<TextInput />}
        restingTrailingActionCount={restingTrailingActionCount}
      >
        <ComposerEditorSecondary>
          <View testID="secondary-tools" />
        </ComposerEditorSecondary>
      </ComposerEditor>
    </ComposerFocusContext>
  );
  const fieldFrame = () => {
    const view = renderer.root
      .findAllByType(View)
      .find(
        (candidate) =>
          candidate.props.collapsable === false &&
          typeof candidate.props.style?.read === 'function' &&
          candidate.props.style.read()?.left !== undefined,
      );
    return view?.props.style.read();
  };
  const measureField = (height: number) => {
    const field = renderer.root
      .findAllByType(View)
      .find((view) => view.props.onLayout && view.props.style?.[0]?.minHeight !== undefined);
    act(() => field!.props.onLayout({ nativeEvent: { layout: { height } } }));
  };
  const measureEditor = (height: number) => {
    const editor = renderer.root
      .findAllByType(View)
      .find((view) => view.props.onLayout && view.props.collapsable === false);
    act(() => editor!.props.onLayout({ nativeEvent: { layout: { height, y: 9 } } }));
  };
  const editorHeight = () =>
    renderer.root
      .findAllByType(View)
      .map((view) => view.props.style?.read?.())
      .find((style) => style?.height !== undefined && style.bottom === undefined)?.height;
  const fieldLift = () =>
    renderer.root
      .findAllByType(View)
      .find(
        (view) =>
          Array.isArray(view.props.style) &&
          view.props.style[0]?.minHeight !== undefined &&
          typeof view.props.style[1]?.read === 'function',
      )
      ?.props.style[1].read();
  const toolbarStyle = () =>
    renderer.root
      .findAllByType(View)
      .find(
        (view) =>
          typeof view.props.style?.read === 'function' &&
          view.props.className === 'absolute right-0 bottom-0 left-0 flex-row items-center gap-2',
      )
      ?.props.style.read();
  const secondaryStyle = () =>
    renderer.root
      .findAllByType(View)
      .find(
        (view) =>
          typeof view.props.style?.read === 'function' && view.props.className === 'min-w-0 shrink',
      )
      ?.props.style.read();

  beforeEach(() => {
    visible = false;
    mockExpansion = null;
    mockReactions.length = 0;
    mockTransitions.length = 0;
    mockTiming.mockReset().mockImplementation((target, config, complete) => {
      mockTransitions.push({ target, config, complete });
      return target;
    });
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

  it('opens and glides smoothly across keyboard transitions, holding target width until close settles', () => {
    mockTiming.mockImplementation((target, config, complete) => {
      mockTransitions.push({ target, config, complete });
      return 0.675;
    });

    visible = true;
    runReactions();
    expect(mockTransitions.at(-1)).toMatchObject({
      target: 1,
      config: { duration: duration.fast, easing: easing.sheet, reduceMotion: 'system' },
    });
    // Target width commits synchronously in React style on open while GPU translateX bridges
    // from resting left (40 -> 0) over [0.35, 1] so text clears the leading action.
    expect(fieldFrame()).toMatchObject({ left: 0, right: 0 });
    expect(fieldLift().transform[0].translateX).toBeCloseTo(20);
    expect(fieldLift().transform[1].translateY).toBe(0);

    act(() => renderer.update(renderEditor(true)));
    visible = false;
    runReactions();
    // While closing mid-flight (progress = 0.675), target width stays held and field glides back right.
    expect(fieldFrame()).toMatchObject({ left: 0, right: 0 });
    expect(fieldLift().transform[0].translateX).toBeCloseTo(20);
    expect(fieldLift().transform[1].translateY).toBe(0);

    // Reopening mid-flight ignores a stale closing completion and keeps the editing layout held.
    const staleClose = mockTransitions.findLast((t) => t.target === 0)!;
    visible = true;
    runReactions();
    act(() => staleClose.complete?.(true));
    expect(fieldFrame()).toMatchObject({ left: 0, right: 0 });

    // Completing a genuine close releases the held width atomically with zero translateX.
    mockTiming.mockImplementation((target, config, complete) => {
      mockTransitions.push({ target, config, complete });
      return target;
    });
    act(() => renderer.update(renderEditor(false)));
    visible = false;
    runReactions();
    act(() => mockTransitions.at(-1)?.complete?.(true));
    expect(fieldFrame()).toMatchObject({ left: 40, right: 40 });
    expect(fieldLift()).toEqual({ transform: [{ translateX: 0 }, { translateY: 0 }] });
  });

  it('fades secondary tools out before the field descends into the bottom row', () => {
    mockTiming.mockImplementation((target, config, complete) => {
      mockTransitions.push({ target, config, complete });
      return 0.25;
    });
    visible = true;
    runReactions();
    expect(secondaryStyle()).toEqual({
      opacity: 0,
      transform: [{ translateY: 9 }, { scale: 0.955 }],
    });

    mockTiming.mockImplementation((target, config, complete) => {
      mockTransitions.push({ target, config, complete });
      return 1;
    });
    visible = false;
    runReactions();
    visible = true;
    runReactions();
    expect(secondaryStyle()).toEqual({
      opacity: 1,
      transform: [{ translateY: 0 }, { scale: 1 }],
    });
  });

  it('fits the measured draft after keyboard dismissal and shrinks again when it fits on one line', () => {
    visible = true;
    runReactions();
    measureField(80);
    expect(fieldFrame()).toMatchObject({ height: 80, left: 0, right: 0 });
    expect(fieldFrame()?.bottom).toBeUndefined();
    expect(editorHeight()).toBe(122);
    expect(mockTiming).not.toHaveBeenCalledWith(80, expect.anything(), expect.anything());
    visible = false;
    runReactions();
    act(() => mockTransitions.at(-1)?.complete?.(true));
    expect(fieldFrame()).toMatchObject({ height: 80, left: 40, right: 40 });
    expect(editorHeight()).toBe(80);
    // The narrower resting field may wrap onto more lines.
    measureField(104);
    expect(fieldFrame()).toMatchObject({ height: 104, left: 40, right: 40 });
    expect(editorHeight()).toBe(104);
    measureField(200);
    expect(fieldFrame()).toMatchObject({ height: 132, left: 40, right: 40 });
    expect(editorHeight()).toBe(132);
    measureField(20);
    expect(fieldFrame()).toMatchObject({ height: 32, left: 40, right: 40 });
    expect(editorHeight()).toBe(32);
  });

  it('holds snapped morphFrame height on Android through open and close while driving GPU counter-shift', () => {
    const originalOS = Platform.OS;
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    try {
      act(() => renderer.update(renderEditor(false)));
      mockTiming.mockImplementation((target, config, complete) => {
        mockTransitions.push({ target, config, complete });
        return 0.5;
      });
      visible = true;
      runReactions();
      // Snaps height once to 74 instead of interpolating per frame; toolbar counters with -21pt GPU shift.
      expect(editorHeight()).toBe(74);
      expect(fieldFrame()?.bottom).toBeUndefined();
      expect(toolbarStyle()).toEqual({ transform: [{ translateY: -21 }] });

      // While closing mid-flight (progress = 0.5), height stays held at 74 so zero Yoga relayouts fire
      // and the GPU shift smoothly collapses the capsule without overlapping secondary controls.
      visible = false;
      runReactions();
      expect(editorHeight()).toBe(74);
      expect(toolbarStyle()).toEqual({ transform: [{ translateY: -21 }] });

      // Settled close releases height, horizontal bounds, and GPU counter-shifts together on the
      // UI thread even before React commits finishMorphClose, preventing a 1-frame pop.
      jest.mocked(scheduleOnRN).mockImplementationOnce(() => {});
      act(() => mockTransitions.at(-1)?.complete?.(true));
      expect(editorHeight()).toBe(32);
      expect(fieldFrame()).toMatchObject({ left: 40, right: 40 });
      expect(fieldLift()).toEqual({ transform: [{ translateX: 0 }, { translateY: 0 }] });
      expect(toolbarStyle()).toEqual({ transform: [{ translateY: 0 }] });
    } finally {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: originalOS });
    }
  });

  it('preserves pixel-grid-aligned fractional layout heights and ignores non-finite values', () => {
    const fractionalHeight = 48.29090881347656; // 166 px at dpr 3.4375
    measureField(fractionalHeight);
    expect(editorHeight()).toBe(fractionalHeight);
    measureField(Number.NaN);
    expect(editorHeight()).toBe(fractionalHeight);
    measureField(Number.POSITIVE_INFINITY);
    expect(editorHeight()).toBe(fractionalHeight);
    measureField(20);
    expect(editorHeight()).toBe(32);
    measureField(200);
    expect(editorHeight()).toBe(132);
  });

  function createExpansion(): NonNullable<ReturnType<typeof useComposerExpansion>> {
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
    const isPresentedSignal = cell(false);
    const accessoryLift = cell(-40);
    const sheetOffset = cell(320);
    const keyboardFlightDelta = cell(0);
    const extraHeight = cell(0);
    const hasAccessoriesRow = cell(false);
    const accessoriesCompactHeight = cell(0);
    const accessoriesLiveHeight = cell(0);
    return {
      state: { isExpanded: false, isPresented: false },
      actions: { expand: jest.fn(), collapse: jest.fn(), resizeContent: jest.fn() },
      meta: {
        accessoriesCompactHeight,
        accessoriesLiveHeight,
        accessoryLift,
        compactRef: Object.assign(jest.fn(), { current: null, observe: jest.fn() }),
        compactDockHeight: cell(150),
        contentInset: cell(150),
        dockLift: cell(0),
        editorMorphing: cell(false),
        pendingEditorGrowth: cell(0),
        editorMorphShift: cell(0),
        extraBottomOffset: cell(0),
        extraHeight,
        hasAccessoriesRow,
        isPresentedSignal,
        keyboardFlightDelta,
        keyboardTrackingEnabled: cell(true),
        progress,
        sheetOffset,
      },
    };
  }

  it.each([
    { os: 'android', source: 'keyboard', expected: 42 },
    { os: 'android', source: 'manual', expected: 0 },
    { os: 'ios', source: 'keyboard', expected: 0 },
  ] as const)('reports snapped growth for a $source opening on $os', ({ os, source, expected }) => {
    const platform = jest.replaceProperty(Platform, 'OS', os);
    try {
      mockExpansion = createExpansion();
      const { pendingEditorGrowth, contentInset, editorMorphing, isPresentedSignal } =
        mockExpansion.meta;
      act(() => renderer.update(renderEditor(false)));
      mockTiming.mockReturnValue(0.5);
      visible = source === 'keyboard';
      isPresentedSignal.set(source === 'manual');
      runReactions();
      expect(editorMorphing.get()).toBe(true);
      expect(pendingEditorGrowth.get()).toBe(expected);
      expect(contentInset.get()).toBe(150);

      visible = false;
      isPresentedSignal.set(false);
      runReactions();
      expect(pendingEditorGrowth.get()).toBe(0);
    } finally {
      platform.restore();
    }
  });

  it('does not reserve a second toolbar when an Android close is interrupted', () => {
    const platform = jest.replaceProperty(Platform, 'OS', 'android');
    try {
      mockExpansion = createExpansion();
      const { pendingEditorGrowth } = mockExpansion.meta;
      act(() => renderer.update(renderEditor(false)));
      mockTiming.mockReturnValue(0.5);
      visible = true;
      runReactions();
      expect(pendingEditorGrowth.get()).toBe(42);
      visible = false;
      runReactions();
      visible = true;
      runReactions();
      expect(pendingEditorGrowth.get()).toBe(0);
    } finally {
      platform.restore();
    }
  });

  it.each([
    { resting: [], delayed: [], expected: 0 },
    { resting: [67], delayed: [], expected: 42 },
    { resting: [67, 109], delayed: [], expected: 42 },
    { resting: [], delayed: [67], expected: 42 },
    { resting: [], delayed: [109], expected: 0 },
    { resting: [], delayed: [67, 109], expected: 0 },
  ])(
    'reserves only a missing Android toolbar after resting $resting and delayed editor heights $delayed',
    ({ resting, delayed, expected }) => {
      const platform = jest.replaceProperty(Platform, 'OS', 'android');
      try {
        mockExpansion = createExpansion();
        const { compactDockHeight, pendingEditorGrowth } = mockExpansion.meta;
        visible = true;
        act(() => renderer.update(renderEditor(true)));
        compactDockHeight.set(223);
        measureEditor(109);
        measureField(67);
        runReactions();
        visible = false;
        runReactions();
        act(() => renderer.update(renderEditor(false)));
        act(() => mockTransitions.at(-1)?.complete?.(true));
        expect(fieldFrame()).toMatchObject({ left: 40 });

        for (const height of resting) {
          compactDockHeight.set(height + 114);
          measureEditor(height);
          measureField(height);
          runReactions();
        }
        mockTiming.mockReturnValue(0.5);
        visible = true;
        runReactions();
        if (delayed.length) compactDockHeight.set(181);
        for (const height of delayed) {
          measureEditor(height);
          runReactions();
        }
        expect(pendingEditorGrowth.get()).toBe(expected);
      } finally {
        platform.restore();
      }
    },
  );

  it('accepts a status row replaced by the toolbar while Android is reopening', () => {
    const platform = jest.replaceProperty(Platform, 'OS', 'android');
    try {
      mockExpansion = createExpansion();
      const { compactDockHeight, pendingEditorGrowth } = mockExpansion.meta;
      act(() => renderer.update(renderEditor(false)));
      compactDockHeight.set(181);
      measureEditor(67);
      measureField(67);
      runReactions();
      mockTiming.mockReturnValue(0.5);
      jest.mocked(scheduleOnRN).mockImplementationOnce(() => {});
      visible = true;
      runReactions();
      expect(pendingEditorGrowth.get()).toBe(42);
      expect(fieldFrame()).toMatchObject({ left: 40 });

      // The toolbar replaces a 42-point status row. Only the editor changes height.
      act(() => renderer.update(renderEditor(true)));
      measureEditor(109);
      runReactions();
      expect(pendingEditorGrowth.get()).toBe(0);
    } finally {
      platform.restore();
    }
  });

  it.each([
    { before: 131, after: 89, editor: undefined, expected: 0 },
    { before: 131, after: 89.15, editor: undefined, expected: 0 },
    { before: 131, after: 110, editor: 152, expected: 0 },
    { before: 131, after: 90, editor: undefined, expected: 42 },
    { before: 32.38, after: 32, editor: undefined, expected: 42 },
  ])(
    'reconciles draft $before to $after and measured editor $editor on Android',
    ({ before, after, editor, expected }) => {
      const platform = jest.replaceProperty(Platform, 'OS', 'android');
      try {
        mockExpansion = createExpansion();
        const { compactDockHeight, pendingEditorGrowth } = mockExpansion.meta;
        act(() => renderer.update(renderEditor(false)));
        compactDockHeight.set(245);
        measureEditor(before);
        measureField(before);
        runReactions();
        mockTiming.mockReturnValue(0.5);
        visible = true;
        runReactions();
        expect(pendingEditorGrowth.get()).toBe(42);

        measureField(after);
        if (editor !== undefined) measureEditor(editor);
        runReactions();
        expect(pendingEditorGrowth.get()).toBe(expected);
        compactDockHeight.set(266);
        measureEditor(after + 42);
        runReactions();
        expect(pendingEditorGrowth.get()).toBe(0);
      } finally {
        platform.restore();
      }
    },
  );

  it('reserves the full toolbar if expansion interrupts the iOS keyboard transition', () => {
    const platform = jest.replaceProperty(Platform, 'OS', 'ios');
    try {
      mockExpansion = createExpansion();
      const { isPresentedSignal, extraHeight } = mockExpansion.meta;
      mockTiming.mockReturnValue(0.5);
      visible = true;
      act(() => renderer.update(renderEditor(true)));
      expect(editorHeight()).toBe(32 + 21);

      isPresentedSignal.set(true);
      extraHeight.set(420);
      expect(editorHeight() + extraHeight.get() - fieldFrame().height).toBe(42);
    } finally {
      platform.restore();
    }
  });

  it('adds the settled expansion space to a capped multiline draft and releases it on collapse', () => {
    mockExpansion = createExpansion();
    const { isPresentedSignal, extraHeight } = mockExpansion.meta;
    visible = true;
    act(() => renderer.update(renderEditor(true)));
    measureField(300);
    expect(fieldFrame().height).toBe(132);

    isPresentedSignal.set(true);
    extraHeight.set(420);
    expect(fieldFrame().height).toBe(552);
    extraHeight.set(720);
    expect(fieldFrame().height).toBe(852);
    isPresentedSignal.set(false);
    expect(fieldFrame().height).toBe(132);
  });

  it('holds static expanded layout, gates accessoryLift on presentation, and applies GPU offsets throughout', () => {
    mockExpansion = createExpansion();
    const {
      progress,
      isPresentedSignal,
      accessoryLift,
      sheetOffset,
      keyboardFlightDelta,
      extraHeight,
      hasAccessoriesRow,
    } = mockExpansion.meta;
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
      renderer.unmount();
    });
    mockReactions.length = 0;
    act(() => {
      renderer = create(renderWithAccessories());
    });
    expect(hasAccessoriesRow.get()).toBe(true);
    // Before isPresented commits, accessoryLift (-40) must NOT prematurely shift the compact field.
    expect(fieldLift()).toEqual({ transform: [{ translateX: 0 }, { translateY: 0 }] });

    const expandButtons = () =>
      renderer.root.findAll(
        (node) => node.type === View && node.props.testID === 'composer-expand',
      );
    const expansionSpacers = () =>
      renderer.root.findAll(
        (node) => node.type === View && node.props.testID === 'composer-expansion-spacer',
      );
    const accessoriesRowStyle = () =>
      renderer.root
        .findAllByType(View)
        .find(
          (view) =>
            view.props.className === 'relative' && typeof view.props.style?.read === 'function',
        )
        ?.props.style.read();
    expect(expandButtons()).toHaveLength(1);
    // Spacer stays mounted at height 0 so UI-thread presentation transitions never race Fabric mount/unmount.
    expect(expansionSpacers()).toHaveLength(1);
    expect(expansionSpacers()[0].props.style.read()).toEqual({ height: 0 });
    expect(accessoriesRowStyle()).toEqual({ minHeight: 0, paddingRight: 0 });

    // Begin expanding: layout switches atomically via UI-thread signals; GPU offsets start at compact positions.
    mockExpansion.state = { isExpanded: true, isPresented: true };
    isPresentedSignal.set(true);
    extraHeight.set(420);
    progress.set(0.5);
    accessoryLift.set(-20);
    sheetOffset.set(160);
    act(() => renderer.update(renderWithAccessories()));

    expect(expandButtons()).toHaveLength(0);
    expect(expansionSpacers()).toHaveLength(1);
    expect(expansionSpacers()[0].props.style.read()).toEqual({ height: 420 });
    expect(fieldFrame()).toEqual({ height: 452, left: 0, right: 0 });
    expect(editorHeight()).toBeLessThan(120);
    expect(accessoriesRowStyle()).toEqual({
      minHeight: 40,
      paddingRight: 40,
    });

    expect(toolbarStyle()).toEqual({
      transform: [{ translateY: -160 }],
    });
    keyboardFlightDelta.set(-100);
    expect(toolbarStyle()).toEqual({
      transform: [{ translateY: -210 }],
    });
    keyboardFlightDelta.set(0);
    sheetOffset.set(0);
    expect(toolbarStyle()).toEqual({
      transform: [{ translateY: 0 }],
    });

    expect(fieldLift()).toEqual({
      transform: [{ translateX: 0 }, { translateY: -20 }],
    });

    // While presented, the spacer provides extraHeight while morphFrame stays compact.
    expect(expansionSpacers()).toHaveLength(1);

    // Mid-collapse (isExpanded=false, isPresented=true): keep expanded layout & keep expand trigger hidden.
    mockExpansion.state = { isExpanded: false, isPresented: true };
    act(() => renderer.update(renderWithAccessories()));
    expect(expandButtons()).toHaveLength(0);
    expect(expansionSpacers()).toHaveLength(1);
    expect(accessoriesRowStyle()).toEqual({ minHeight: 40, paddingRight: 40 });

    // Collapse finishes on UI thread first: clearing isPresentedSignal + extraHeight resets all
    // expanded geometry and offsets together before React commits isPresented=false.
    isPresentedSignal.set(false);
    extraHeight.set(0);
    expect(expansionSpacers()[0].props.style.read()).toEqual({ height: 0 });
    expect(accessoriesRowStyle()).toEqual({ minHeight: 0, paddingRight: 0 });
    expect(fieldFrame()).toEqual({ height: 32, left: 0, right: 40 });
    expect(toolbarStyle()).toEqual({ transform: [{ translateY: 0 }] });

    mockExpansion.state = { isExpanded: false, isPresented: false };
    act(() => renderer.update(renderWithAccessories()));
    expect(expansionSpacers()).toHaveLength(1);
    expect(editorHeight()).toBeLessThan(120);
    expect(expandButtons()).toHaveLength(1);
  });

  it('keeps expand-button clearance on the UI-thread field frame without adding React paddingRight', () => {
    mockExpansion = createExpansion();
    let observedInput: ReturnType<typeof useComposerEditorInput> = null;
    function InputProbe() {
      observedInput = useComposerEditorInput(false);
      return <TextInput />;
    }

    act(() => {
      renderer.unmount();
    });
    mockReactions.length = 0;
    visible = true;
    act(() => {
      renderer = create(
        <ComposerFocusContext value={focus}>
          <ComposerEditor
            active
            activeSignal={keyboard}
            expandLabel="Expand"
            field={<InputProbe />}
          >
            <View testID="toolbar-child" />
          </ComposerEditor>
        </ComposerFocusContext>,
      );
    });

    // While active in compact mode with expansion available, clearance lives in fieldFrame.right
    // rather than React input paddingRight so releasing the morph never doubles the right inset.
    expect(fieldFrame()).toMatchObject({ left: 0, right: 40 });
    expect(observedInput).toEqual({ layout: 'content', style: undefined });

    visible = false;
    runReactions();
    jest.mocked(scheduleOnRN).mockImplementationOnce(() => {});
    act(() => mockTransitions.at(-1)?.complete?.(true));
    expect(fieldFrame()).toMatchObject({ left: 40, right: 40 });
    expect(observedInput).toEqual({ layout: 'content', style: undefined });
  });

  it('holds active horizontal width without snapping to resting when a collapse is reversed mid-flight', () => {
    mockExpansion = createExpansion();
    act(() => {
      renderer.unmount();
    });
    mockReactions.length = 0;
    mockTransitions.length = 0;
    visible = true;
    act(() => {
      renderer = create(renderEditor(true));
    });
    expect(fieldFrame()).toMatchObject({ left: 0, right: 40 });

    mockTiming.mockImplementation((target, config, complete) => {
      mockTransitions.push({ target, config, complete });
      return 0.675;
    });
    visible = false;
    runReactions();
    const interruptedClose = mockTransitions.findLast((transition) => transition.target === 0);
    expect(interruptedClose?.complete).toEqual(expect.any(Function));
    expect(fieldFrame()).toMatchObject({ left: 0, right: 40 });
    expect(fieldLift().transform[0].translateX).toBeCloseTo(20);

    visible = true;
    runReactions();
    act(() => interruptedClose!.complete!(false));
    expect(fieldFrame()).toMatchObject({ left: 0, right: 40 });
  });
});
