import type { ReactNode } from 'react';
import { TextInput, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MAX_ANNOTATIONS } from '../annotations';
import { FULL_IMAGE_CROP } from '../crop-geometry';
import { ImageAnnotateCanvas } from '../image-annotate-canvas';
import { ImageEditor } from '../image-editor';
import type { ImageEditorLabels, ImageEditorTab } from '../image-editor.types';

type PanEvent = {
  translationX: number;
  translationY: number;
  numberOfPointers: number;
  x?: number;
  y?: number;
  absoluteX?: number;
  absoluteY?: number;
};
type PanHandlers = {
  onBegin: (event: { x?: number; y?: number; absoluteX?: number; absoluteY?: number }) => void;
  onStart: () => void;
  onTouchesDown: (event: {
    numberOfTouches: number;
    changedTouches?: { absoluteX?: number; absoluteY?: number }[];
  }) => void;
  onUpdate: (event: PanEvent) => void;
  onEnd: (event: PanEvent, success: boolean) => void;
  onFinalize: (event: PanEvent, success: boolean) => void;
};
type TapHandlers = {
  onEnd?: (event: { x: number; y: number }, success: boolean) => void;
  onFinalize?: (event: unknown, success: boolean) => void;
};
const mockCreateSharedValue = jest.fn((value: unknown) => ({ value }));
const mockPanMinDistance = jest.fn();

jest.mock('react-native-gesture-handler', () => ({
  Gesture: {
    Race: (...gestures: object[]) => gestures,
    Exclusive: (...gestures: object[]) => gestures,
    Tap: () => {
      const target: { handlers: TapHandlers } = { handlers: {} };
      const tap = new Proxy(target, {
        get: (obj, prop: string) => {
          if (prop === 'handlers') return obj.handlers;
          return (argument: unknown) => {
            if (prop.startsWith('on')) Object.assign(obj.handlers, { [prop]: argument });
            return tap;
          };
        },
      });
      return tap;
    },
    Pan: () => {
      const builder = new Proxy(
        { handlers: {} },
        {
          get: (target, prop: string) => {
            if (prop === 'handlers') return target.handlers;
            return (argument: unknown) => {
              if (prop === 'minDistance') mockPanMinDistance(argument);
              if (prop.startsWith('on')) Object.assign(target.handlers, { [prop]: argument });
              return builder;
            };
          },
        },
      );
      return builder;
    },
  },
  GestureDetector: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: jest.fn((callback: (...args: unknown[]) => void, ...args: unknown[]) =>
    callback(...args),
  ),
}));
jest.mock('react-native-reanimated', () => {
  const { useState } = jest.requireActual('react');
  const { View: AnimatedView } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View: AnimatedView },
    useAnimatedStyle: (read: () => object) => read(),
    useSharedValue: (initial: unknown) => useState(() => mockCreateSharedValue(initial))[0],
  };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 34, left: 0 }),
}));
jest.mock('../../image', () => ({
  Image: (props: object) => jest.requireActual('react').createElement('SourceImage', props),
}));
jest.mock('../../menu', () => ({
  ActionMenu: ({ children }: { children: ReactNode }) => children,
}));
let mockPreviewReady = true;
jest.mock('../image-crop-preview/image-crop-preview', () => {
  const React = jest.requireActual('react');
  return {
    ImageCropPreview: ({ onReadyChange }: { onReadyChange?: (ready: boolean) => void }) => {
      React.useEffect(() => {
        onReadyChange?.(mockPreviewReady);
      }, [onReadyChange]);
      return null;
    },
  };
});

const labels: ImageEditorLabels = {
  cancel: 'Cancel',
  done: 'Done',
  confirm: 'Done',
  loading: 'Loading',
  saving: 'Saving',
  title: 'Crop',
  reset: 'Reset',
  rotate: 'Rotate',
  undo: 'Undo',
  redo: 'Redo',
  aspect: 'Crop',
  aspectRatio: 'Aspect ratio',
  adjust: 'Adjust',
  adjustmentsLocked: 'Clear annotations to straighten the image or adjust perspective.',
  annotate: 'Annotate',
  direction: 'Direction',
  perspective: 'Perspective',
  compare: 'Compare',
  zero: 'Zero',
  increase: (label) => `Increase ${label}`,
  decrease: (label) => `Decrease ${label}`,
  free: 'Free',
  original: 'Original',
  screen: 'Screen',
  screenLandscape: 'Landscape',
  straighten: 'Straighten',
  horizontal: 'Horizontal',
  vertical: 'Vertical',
  flipHorizontal: 'Flip horizontal',
  flipVertical: 'Flip vertical',
  cropLeft: 'Left edge',
  cropRight: 'Right edge',
  cropTop: 'Top edge',
  cropBottom: 'Bottom edge',
  clearAnnotations: 'Clear annotations',
  toolFreehand: 'Draw',
  toolArrow: 'Arrow',
  toolRect: 'Rectangle',
  toolMosaic: 'Mosaic',
  toolText: 'Text',
  mosaicPixelate: 'Pixelate',
  mosaicSolid: 'Solid',
  mosaicBrush: 'Brush',
  mosaicRect: 'Box',
  colorRed: 'Red',
  colorYellow: 'Yellow',
  colorWhite: 'White',
  colorBlack: 'Black',
  strokeThin: 'Thin stroke',
  strokeMedium: 'Medium stroke',
  strokeThick: 'Thick stroke',
  textPlaceholder: 'Add label…',
  textHint: 'Tap image to add label',
  textEdit: 'Edit label',
  textDelete: 'Delete label',
};

let renderer: ReactTestRenderer;
const onSubmit = jest.fn();
const onCancel = jest.fn();

function loadEditor(mode?: 'crop', initialTab?: ImageEditorTab) {
  act(() => {
    renderer = create(
      <ImageEditor
        uri="file:///camera.jpg"
        labels={labels}
        mode={mode}
        initialTab={initialTab}
        getGeometry={(_edit, source) => ({
          ...source,
          bounds: FULL_IMAGE_CROP,
          matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
        })}
        onCancel={onCancel}
        onSubmit={onSubmit}
        onError={jest.fn()}
      />,
    );
  });

  const viewport = renderer.root.findAllByType(View).find((view) => view.props.onLayout);
  const image = renderer.root.findByType('SourceImage' as never);
  act(() => {
    viewport!.props.onLayout({ nativeEvent: { layout: { width: 200, height: 200 } } });
    image.props.onLoad({ source: { width: 400, height: 400 } });
  });
}

function findAction(label: string) {
  return renderer.root
    .findAllByProps({ accessibilityLabel: label })
    .find((button) => typeof button.props.onPress === 'function')!;
}

function pressDone() {
  const done = findAction(labels.done);
  expect(done.props.accessibilityState.disabled).toBe(false);
  act(() => done.props.onPress());
}

function cropEdge() {
  return renderer.root.findAllByProps({ accessibilityLabel: labels.cropLeft }).at(-1)!;
}

function cropPan(): PanHandlers {
  return renderer.root
    .findAllByType(GestureDetector)
    .find(({ props }) => props.children.props.accessibilityLabel === labels.cropLeft)!.props.gesture
    .handlers;
}

function annotateGesture(): { pan: Omit<PanHandlers, 'onEnd'>; tap?: TapHandlers } {
  const detector = renderer.root
    .findAllByType(GestureDetector)
    .find(({ props }) => props.children.props.testID === 'image-annotate-canvas')!;
  const gesture = detector.props.gesture;
  if (Array.isArray(gesture)) {
    return { pan: gesture[0].handlers as PanHandlers, tap: gesture[1].handlers as TapHandlers };
  }
  return { pan: gesture.handlers as PanHandlers };
}

function tapBrush(panFirst: boolean) {
  act(() => {
    const { pan, tap } = annotateGesture();
    const event = { x: 20, y: 40, translationX: 0, translationY: 0, numberOfPointers: 1 };
    pan.onBegin(event);
    if (panFirst) pan.onFinalize(event, false);
    tap!.onFinalize!(event, true);
    if (!panFirst) pan.onFinalize(event, false);
  });
}

function displayedCrop() {
  const index = mockCreateSharedValue.mock.calls.findIndex(
    ([initial]) => initial === FULL_IMAGE_CROP,
  );
  return mockCreateSharedValue.mock.results[index].value.value;
}

const leftDrag = { translationX: 50, translationY: 0, numberOfPointers: 1 };
const leftCrop = { x: 0.25, y: 0, width: 0.75, height: 1 };

beforeEach(() => {
  jest.clearAllMocks();
  mockPreviewReady = true;
});
afterEach(() => {
  act(() => renderer.unmount());
  jest.restoreAllMocks();
});

test('crop mode submits the initial full frame and omits adjust and annotate tabs', () => {
  loadEditor('crop');
  for (const label of [labels.adjust, labels.annotate, labels.direction, labels.perspective]) {
    expect(renderer.root.findAllByProps({ accessibilityLabel: label })).toHaveLength(0);
  }
  pressDone();
  expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ crop: FULL_IMAGE_CROP }));
  expect(onCancel).not.toHaveBeenCalled();
});

test('dragging updates only the displayed crop until release commits one history entry', () => {
  loadEditor('crop');
  const compare = renderer.root.findAllByProps({ accessibilityLabel: labels.compare })[0];
  act(() => cropPan().onStart());
  expect(scheduleOnRN).toHaveBeenCalledTimes(1);
  expect(scheduleOnRN).toHaveBeenLastCalledWith(expect.any(Function), true);
  expect(findAction(labels.done).props.disabled).toBe(true);
  expect(compare.props.disabled).toBe(true);

  act(() => cropPan().onUpdate({ ...leftDrag, translationX: 20 }));
  const viewport = renderer.root.findAllByType(View).find((view) => view.props.onLayout);
  act(() => viewport!.props.onLayout({ nativeEvent: { layout: { width: 400, height: 400 } } }));
  act(() => cropPan().onUpdate(leftDrag));
  expect(displayedCrop()).toEqual(leftCrop);
  expect(cropEdge().props.accessibilityValue.now).toBe(0);
  expect(scheduleOnRN).toHaveBeenCalledTimes(1);
  expect(onSubmit).not.toHaveBeenCalled();

  act(() => {
    cropPan().onEnd(leftDrag, true);
    cropPan().onFinalize(leftDrag, true);
  });
  expect(scheduleOnRN).toHaveBeenCalledTimes(3);
  expect(scheduleOnRN).toHaveBeenNthCalledWith(2, expect.any(Function), leftCrop);
  expect(scheduleOnRN).toHaveBeenNthCalledWith(3, expect.any(Function), false);
  expect(compare.props.disabled).toBe(false);
  act(() => findAction(labels.undo).props.onPress());
  expect(displayedCrop()).toEqual(FULL_IMAGE_CROP);
  expect(findAction(labels.undo).props.disabled).toBe(true);
  act(() => findAction(labels.redo).props.onPress());
  pressDone();
  expect(onSubmit).toHaveBeenCalledTimes(1);
  expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ crop: leftCrop }));
});

test.each(['multi-touch update', 'second finger down', 'system cancellation'])(
  '%s restores the starting crop and leaves history untouched',
  (cancellation) => {
    loadEditor('crop');
    act(() => cropPan().onStart());
    act(() => cropPan().onUpdate(leftDrag));
    expect(displayedCrop()).toEqual(leftCrop);

    act(() => {
      const pan = cropPan();
      if (cancellation === 'system cancellation') {
        pan.onEnd(leftDrag, false);
        pan.onFinalize(leftDrag, false);
      } else {
        if (cancellation === 'multi-touch update') {
          pan.onUpdate({ ...leftDrag, numberOfPointers: 2 });
        } else {
          pan.onTouchesDown({ numberOfTouches: 2 });
        }
        expect(displayedCrop()).toEqual(FULL_IMAGE_CROP);
        pan.onUpdate(leftDrag);
        pan.onEnd(leftDrag, true);
        pan.onFinalize(leftDrag, true);
      }
      expect(displayedCrop()).toEqual(FULL_IMAGE_CROP);
    });

    expect(scheduleOnRN).toHaveBeenCalledTimes(2);
    expect(scheduleOnRN).toHaveBeenLastCalledWith(expect.any(Function), false);
    expect(findAction(labels.undo).props.disabled).toBe(true);
    pressDone();
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ crop: FULL_IMAGE_CROP }));
  },
);

test('submits a sub-slop single-finger nudge using full touch-down displacement and configures minDistance(0)', () => {
  loadEditor('crop');
  expect(mockPanMinDistance).toHaveBeenCalledWith(0);

  act(() => {
    const pan = cropPan();
    pan.onTouchesDown({
      numberOfTouches: 1,
      changedTouches: [{ absoluteX: 100, absoluteY: 50 }],
    });
    pan.onStart();
    // Simulate a 4px displacement with translationX lagging behind touch slop.
    pan.onUpdate({
      translationX: 1,
      translationY: 0,
      absoluteX: 104,
      absoluteY: 50,
      numberOfPointers: 1,
    });
    pan.onEnd(
      {
        translationX: 1,
        translationY: 0,
        absoluteX: 104,
        absoluteY: 50,
        numberOfPointers: 1,
      },
      true,
    );
    pan.onFinalize(
      {
        translationX: 1,
        translationY: 0,
        absoluteX: 104,
        absoluteY: 50,
        numberOfPointers: 1,
      },
      true,
    );
  });

  // 4px on 200px wide frame = 0.02 normalized x shift.
  expect(displayedCrop()).toEqual({ x: 0.02, y: 0, width: 0.98, height: 1 });
  pressDone();
  expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({ crop: { x: 0.02, y: 0, width: 0.98, height: 1 } }),
  );
});

test('disables done and compare until transformed preview reports ready', () => {
  mockPreviewReady = false;
  loadEditor('crop');
  expect(findAction(labels.done).props.disabled).toBe(true);
  expect(
    renderer.root.findAllByProps({ accessibilityLabel: labels.compare })[0].props.disabled,
  ).toBe(true);
});

test('accessibility actions increment and decrement the crop edge', () => {
  loadEditor('crop');
  expect(cropEdge().props.accessibilityRole).toBe('adjustable');
  expect(cropEdge().props.accessibilityActions).toEqual([
    { name: 'increment' },
    { name: 'decrement' },
  ]);
  act(() => cropEdge().props.onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }));
  expect(cropEdge().props.accessibilityValue.now).toBe(2);
  expect(displayedCrop()).toEqual({ ...FULL_IMAGE_CROP, x: 0.02, width: 0.98 });
  act(() => cropEdge().props.onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } }));
  expect(cropEdge().props.accessibilityValue.now).toBe(0);
  pressDone();
  expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ crop: FULL_IMAGE_CROP }));
});

test('default edit mode exposes Crop, Adjust (Rotate/Perspective), and Annotate tabs and cancels when untouched', () => {
  loadEditor();
  expect(
    renderer.root.findAllByProps({ accessibilityLabel: labels.aspect }).length,
  ).toBeGreaterThan(0);
  expect(
    renderer.root.findAllByProps({ accessibilityLabel: labels.adjust }).length,
  ).toBeGreaterThan(0);
  expect(
    renderer.root.findAllByProps({ accessibilityLabel: labels.annotate }).length,
  ).toBeGreaterThan(0);

  act(() => findAction(labels.adjust).props.onPress());
  expect(
    renderer.root.findAllByProps({ accessibilityLabel: labels.direction }).length,
  ).toBeGreaterThan(0);
  expect(
    renderer.root.findAllByProps({ accessibilityLabel: labels.perspective }).length,
  ).toBeGreaterThan(0);

  pressDone();
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(onSubmit).not.toHaveBeenCalled();
});

test.each([true, false])('stationary brush taps add one dot each (pan first: %s)', (panFirst) => {
  loadEditor(undefined, 'annotate');
  tapBrush(panFirst);
  act(() => findAction(labels.toolMosaic).props.onPress());
  tapBrush(panFirst);
  pressDone();
  const points = [{ x: 0.1, y: 0.2 }];
  expect(onSubmit.mock.calls[0][0].annotations).toMatchObject([
    { kind: 'freehand', points },
    { kind: 'mosaic', shape: 'brush', points },
  ]);
});

test('cancelled brush gestures leave no dot or pending draft', () => {
  loadEditor(undefined, 'annotate');
  const event = { x: 20, y: 40, translationX: 0, translationY: 0, numberOfPointers: 1 };
  act(() => {
    const { pan, tap } = annotateGesture();
    pan.onBegin(event);
    pan.onTouchesDown({ numberOfTouches: 2 });
    pan.onFinalize(event, false);
    tap!.onFinalize!(event, true);
  });
  act(() => {
    const { pan, tap } = annotateGesture();
    pan.onBegin(event);
    tap!.onFinalize!(event, false);
    pan.onFinalize(event, false);
  });
  expect(findAction(labels.undo).props.disabled).toBe(true);
  pressDone();
  expect(onCancel).toHaveBeenCalledTimes(1);
});

test('the editor caps annotations and retains the last 50 undo steps', () => {
  loadEditor(undefined, 'annotate');
  const { onAddAnnotation, nextAnnotationId } = renderer.root.findByType(ImageAnnotateCanvas).props;
  act(() => {
    for (let index = 0; index <= MAX_ANNOTATIONS; index += 1) {
      onAddAnnotation({
        id: nextAnnotationId(),
        kind: 'freehand',
        color: 'red',
        strokeWidth: 0.012,
        points: [{ x: 0.5, y: 0.5 }],
      });
    }
  });
  const undo = findAction(labels.undo).props.onPress;
  act(() => {
    for (let index = 0; index < 50; index += 1) undo();
  });
  expect(findAction(labels.undo).props.disabled).toBe(true);
  pressDone();
  expect(onSubmit.mock.calls[0][0].annotations).toHaveLength(MAX_ANNOTATIONS - 50);
});

test('the shared history locks adjustments with annotations and restores the prior transform', () => {
  loadEditor(undefined, 'adjust');
  const increase = labels.increase(labels.straighten);
  act(() => findAction(increase).props.onPress());
  act(() => findAction(labels.annotate).props.onPress());
  tapBrush(true);
  act(() => findAction(labels.adjust).props.onPress());
  const slider = (label: string) =>
    renderer.root.findAllByProps({ accessibilityLabel: label, accessibilityRole: 'adjustable' })[0];
  expect(slider(labels.straighten).props.accessibilityState.disabled).toBe(true);
  expect(slider(labels.straighten).props.accessibilityHint).toBe(labels.adjustmentsLocked);
  expect(findAction(increase).props.disabled).toBe(true);
  expect(findAction(labels.rotate).props.disabled).toBe(false);
  act(() => findAction(labels.perspective).props.onPress());
  for (const label of [labels.horizontal, labels.vertical]) {
    expect(slider(label).props.accessibilityState.disabled).toBe(true);
    act(() =>
      slider(label).props.onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }),
    );
  }
  act(() => findAction(labels.undo).props.onPress());
  expect(slider(labels.horizontal).props.accessibilityState.disabled).toBe(false);
  act(() => findAction(labels.redo).props.onPress());
  expect(slider(labels.horizontal).props.accessibilityState.disabled).toBe(true);
  pressDone();
  expect(onSubmit.mock.calls[0][0]).toMatchObject({
    straighten: 1,
    horizontal: 0,
    vertical: 0,
    annotations: [{ kind: 'freehand', points: [{ x: 0.1, y: 0.2 }] }],
  });
});

test('annotate mode draws freehand, arrow, rect, mosaic, and text annotations with undo/redo/clear/compare', () => {
  loadEditor(undefined, 'annotate');
  expect(findAction(labels.clearAnnotations).props.disabled).toBe(true);
  // Mosaic sub-controls only mount when the Mosaic tool is active.
  expect(renderer.root.findAllByProps({ accessibilityLabel: labels.mosaicPixelate })).toHaveLength(
    0,
  );

  // 1. Freehand stroke in red.
  act(() => {
    const { pan, tap } = annotateGesture();
    pan.onBegin({ x: 20, y: 20 });
    tap!.onFinalize!({}, false);
    pan.onUpdate({ x: 100, y: 80, translationX: 80, translationY: 60, numberOfPointers: 1 });
    pan.onFinalize(
      { x: 100, y: 80, translationX: 80, translationY: 60, numberOfPointers: 1 },
      true,
    );
  });
  expect(findAction(labels.clearAnnotations).props.disabled).toBe(false);
  expect(findAction(labels.undo).props.disabled).toBe(false);

  // 2. Multi-touch cancels an active arrow stroke without committing.
  act(() => findAction(labels.toolArrow).props.onPress());
  act(() => findAction(labels.colorYellow).props.onPress());
  act(() => {
    const { pan } = annotateGesture();
    pan.onBegin({ x: 40, y: 40 });
    pan.onTouchesDown({ numberOfTouches: 2 });
    pan.onFinalize(
      { x: 140, y: 140, translationX: 100, translationY: 100, numberOfPointers: 1 },
      true,
    );
  });

  // 3. Draw a committed arrow, then a solid mosaic box.
  act(() => {
    const { pan } = annotateGesture();
    pan.onBegin({ x: 40, y: 40 });
    pan.onUpdate({ x: 140, y: 140, translationX: 100, translationY: 100, numberOfPointers: 1 });
    pan.onFinalize(
      { x: 140, y: 140, translationX: 100, translationY: 100, numberOfPointers: 1 },
      true,
    );
  });

  act(() => findAction(labels.toolMosaic).props.onPress());
  act(() => findAction(labels.mosaicSolid).props.onPress());
  act(() => findAction(labels.mosaicRect).props.onPress());
  act(() => {
    const { pan } = annotateGesture();
    pan.onBegin({ x: 10, y: 150 });
    pan.onUpdate({ x: 110, y: 190, translationX: 100, translationY: 40, numberOfPointers: 1 });
    pan.onFinalize(
      { x: 110, y: 190, translationX: 100, translationY: 40, numberOfPointers: 1 },
      true,
    );
  });

  // 4. Add a text label via tap, verify KeyboardSpacer mounts above soft keyboard, and confirm composer.
  act(() => findAction(labels.toolText).props.onPress());
  expect(renderer.root.findAllByProps({ testID: 'image-editor-keyboard-spacer' })).toHaveLength(0);
  act(() => {
    annotateGesture().tap?.onEnd?.({ x: 100, y: 60 }, true);
  });
  expect(
    renderer.root.findAllByProps({ testID: 'image-editor-keyboard-spacer' }).length,
  ).toBeGreaterThan(0);
  const input = renderer.root.findByType(TextInput);
  act(() => input.props.onChangeText('Bug here'));
  expect(findAction(labels.done).props.disabled).toBe(true);
  expect(findAction(labels.done).props.accessibilityState.disabled).toBe(true);
  const confirmButtons = renderer.root
    .findAllByProps({ accessibilityLabel: labels.confirm })
    .filter((button) => typeof button.props.onPress === 'function');
  act(() => confirmButtons.at(-1)!.props.onPress());
  expect(renderer.root.findAllByProps({ testID: 'image-editor-keyboard-spacer' })).toHaveLength(0);

  // 5. Hold-to-compare disables tools while pressed and releases cleanly.
  const compare = renderer.root.findAllByProps({ accessibilityLabel: labels.compare })[0];
  act(() => compare.props.onPressIn());
  expect(findAction(labels.clearAnnotations).props.disabled).toBe(true);
  act(() => compare.props.onPressOut());
  expect(findAction(labels.clearAnnotations).props.disabled).toBe(false);

  // 6. Clear annotations removes them in one undoable step; Undo brings all 4 back.
  act(() => findAction(labels.clearAnnotations).props.onPress());
  expect(findAction(labels.clearAnnotations).props.disabled).toBe(true);
  act(() => findAction(labels.undo).props.onPress());
  expect(findAction(labels.clearAnnotations).props.disabled).toBe(false);
  act(() => findAction(labels.redo).props.onPress());
  expect(findAction(labels.clearAnnotations).props.disabled).toBe(true);
  act(() => findAction(labels.undo).props.onPress());

  pressDone();
  expect(onSubmit).toHaveBeenCalledTimes(1);
  const submitted = onSubmit.mock.calls[0][0];
  expect(submitted.annotations).toHaveLength(4);
  expect(submitted.annotations.map((item: { kind: string }) => item.kind)).toEqual([
    'freehand',
    'arrow',
    'mosaic',
    'text',
  ]);
  expect(submitted.annotations[1]).toMatchObject({
    kind: 'arrow',
    color: 'yellow',
    start: { x: 0.2, y: 0.2 },
    end: { x: 0.7, y: 0.7 },
  });
  expect(submitted.annotations[2]).toMatchObject({
    kind: 'mosaic',
    style: 'solid',
    shape: 'rect',
    color: 'black',
  });
  expect(submitted.annotations[3]).toMatchObject({
    kind: 'text',
    text: 'Bug here',
    position: { x: 0.5, y: 0.3 },
  });
});
