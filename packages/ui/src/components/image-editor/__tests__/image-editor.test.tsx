import type { ReactNode } from 'react';
import { PanResponder, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { FULL_IMAGE_CROP } from '../crop-geometry';
import { ImageEditor } from '../image-editor';
import type { ImageEditorLabels } from '../image-editor.types';

jest.mock('react-native-reanimated', () => {
  const { useState } = jest.requireActual('react');
  const { View: AnimatedView } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View: AnimatedView },
    useAnimatedStyle: (read: () => object) => read(),
    useSharedValue: (initial: unknown) => useState(() => ({ value: initial }))[0],
  };
});
jest.mock('../../image', () => ({
  Image: (props: object) => jest.requireActual('react').createElement('SourceImage', props),
}));
jest.mock('../../menu', () => ({
  ActionMenu: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('../image-crop-preview/image-crop-preview', () => ({ ImageCropPreview: () => null }));

const labels: ImageEditorLabels = {
  cancel: 'Cancel',
  done: 'Done',
  loading: 'Loading',
  saving: 'Saving',
  title: 'Crop',
  reset: 'Reset',
  rotate: 'Rotate',
  undo: 'Undo',
  redo: 'Redo',
  aspect: 'Crop',
  aspectRatio: 'Aspect ratio',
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
};

let renderer: ReactTestRenderer;
const onSubmit = jest.fn();
const onCancel = jest.fn();

function loadEditor(mode?: 'crop') {
  act(() => {
    renderer = create(
      <ImageEditor
        uri="file:///camera.jpg"
        labels={labels}
        mode={mode}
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

function pressDone() {
  const done = renderer.root
    .findAllByProps({ accessibilityLabel: labels.done })
    .find((button) => typeof button.props.onPress === 'function')!;
  expect(done.props.accessibilityState.disabled).toBe(false);
  act(() => done.props.onPress());
}

beforeEach(() => jest.clearAllMocks());
afterEach(() => {
  act(() => renderer.unmount());
  jest.restoreAllMocks();
});

test('crop mode submits the initial full frame and omits direction and perspective', () => {
  loadEditor('crop');
  for (const label of [labels.direction, labels.perspective]) {
    expect(renderer.root.findAllByProps({ accessibilityLabel: label })).toHaveLength(0);
  }
  pressDone();
  expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ crop: FULL_IMAGE_CROP }));
  expect(onCancel).not.toHaveBeenCalled();
});

test('dragging a crop edge changes the submitted selection', () => {
  jest.spyOn(PanResponder, 'create').mockImplementation((callbacks) => ({
    getInteractionHandle: () => undefined,
    panHandlers: {
      onResponderGrant: callbacks.onPanResponderGrant,
      onResponderMove: callbacks.onPanResponderMove,
      onResponderRelease: callbacks.onPanResponderRelease,
    } as ReturnType<typeof PanResponder.create>['panHandlers'],
  }));
  loadEditor('crop');

  const edge = renderer.root.findAllByProps({ accessibilityLabel: labels.cropLeft }).at(-1)!;
  const gesture = { dx: 50, dy: 0, numberActiveTouches: 1 };
  act(() => edge.props.onResponderGrant({}, gesture));
  act(() => edge.props.onResponderMove({}, gesture));
  act(() => edge.props.onResponderRelease({}, gesture));
  pressDone();

  expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({ crop: { x: 0.25, y: 0, width: 0.75, height: 1 } }),
  );
});

test('default edit mode cancels on Done when the image is untouched', () => {
  loadEditor();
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
