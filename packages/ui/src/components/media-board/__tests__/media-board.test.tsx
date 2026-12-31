import { findPressTarget } from '@ui/components/__tests__/_press-target';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MediaBoard, type MediaBoardNode, type MediaBoardProps } from '..';

let mockShouldIgnorePress = false;
let mockDisplayScale = 1;

jest.mock('react-native', () => {
  const { createElement } = jest.requireActual('react');
  return {
    Pressable: (props: object) => createElement('Pressable', props),
    StyleSheet: {
      absoluteFill: { bottom: 0, left: 0, position: 'absolute', right: 0, top: 0 },
      create: <T,>(styles: T) => styles,
    },
    Text: (props: object) => createElement('Text', props),
    useWindowDimensions: () => ({
      fontScale: 1,
      height: 844,
      scale: mockDisplayScale,
      width: 390,
    }),
    View: (props: object) => createElement('View', props),
  };
});
jest.mock('react-native-gesture-handler', () => {
  const { createElement } = jest.requireActual('react');
  return {
    GestureDetector: ({ children }: { children: unknown }) =>
      createElement('GestureDetector', null, children),
  };
});
jest.mock('react-native-reanimated', () => {
  const { createElement } = jest.requireActual('react');
  return {
    __esModule: true,
    default: { View: (props: object) => createElement('AnimatedView', props) },
  };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 34, left: 0, right: 0, top: 47 }),
}));
jest.mock('react-native-svg', () => {
  const { createElement } = jest.requireActual('react');
  return {
    __esModule: true,
    default: (props: object) => createElement('Svg', props),
    Path: (props: object) => createElement('Path', props),
  };
});
jest.mock('@react-native-masked-view/masked-view', () => {
  const { createElement } = jest.requireActual('react');
  return {
    __esModule: true,
    default: (props: object) => createElement('MaskedView', props),
  };
});
jest.mock('@ui/materials/edge-scrim', () => ({ EdgeScrim: 'EdgeScrim' }));
jest.mock('@cherrystudio/app-icons/icons/circle-alert', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/image', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/info', () => () => null);

jest.mock('@ui/components/image', () => ({ Image: 'Image' }));
jest.mock('@ui/components/loading/image-generation-loader', () => ({
  ImageGenerationLoader: 'ImageGenerationLoader',
}));
jest.mock('../use-canvas-camera', () => ({
  useCanvasCamera: () => ({
    contentStyle: {},
    gesture: {},
    shouldIgnorePress: () => mockShouldIgnorePress,
  }),
}));
jest.mock('@ui/utils/use-theme-color', () => ({
  useThemeColor: () => '#000000',
}));

const graph: MediaBoardProps['graph'] = {
  edges: [{ from: 'photo', to: 'edit' }],
  nodes: [
    {
      id: 'photo',
      source: true,
      card: {
        accessibilityLabel: 'Original',
        aspectRatio: 1,
        testIDs: { caption: 'photo-caption' },
      },
    },
    {
      id: 'edit',
      card: {
        accessibilityLabel: 'Result',
        aspectRatio: 1.5,
        caption: 'Keep the horizon level',
        testIDs: { caption: 'result-caption', title: 'result-title', item: 'result-item' },
      },
    },
  ],
};

describe('MediaBoard', () => {
  let renderer: ReactTestRenderer;
  const onInspectCaption = jest.fn();
  const onCopyCaption = jest.fn();
  const onActivate = jest.fn();
  const onClearSelection = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockShouldIgnorePress = false;
    mockDisplayScale = 1;
    act(() => {
      renderer = create(
        <MediaBoard
          active
          graph={graph}
          selectedId="edit"
          labels={{ inspectCaption: 'Read more', copyCaptionHint: 'Copy', openHint: 'Open' }}
          onInspectCaption={onInspectCaption}
          onCopyCaption={onCopyCaption}
          onActivate={onActivate}
          onClearSelection={onClearSelection}
          testID="board"
        />,
      );
    });
  });
  afterEach(() => act(() => renderer.unmount()));

  function target(testID: string) {
    return findPressTarget(renderer, testID);
  }

  it('shows an actionable two-line caption, only when text exists', () => {
    expect(renderer.root.findAllByProps({ testID: 'photo-caption' })).toHaveLength(0);
    const caption = target('result-caption');
    expect(caption.findByType('Text' as never).props).toMatchObject({
      children: 'Keep the horizon level',
      numberOfLines: 2,
    });
    act(() => {
      target('result-title').props.onPress();
      caption.props.onPress();
      caption.props.onLongPress();
    });
    expect(onInspectCaption).toHaveBeenCalledTimes(2);
    expect(onInspectCaption).toHaveBeenCalledWith('edit');
    expect(onCopyCaption).toHaveBeenCalledWith('Keep the horizon level');
  });

  it('activates an item or clears selection on the board when the camera is idle', () => {
    act(() => target('result-item').props.onPress());
    expect(onActivate).toHaveBeenCalledWith('edit');
    expect(onClearSelection).not.toHaveBeenCalled();
    act(() => target('board').props.onPress());
    expect(onClearSelection).toHaveBeenCalledTimes(1);
  });

  it('suppresses every press target during camera gestures', () => {
    mockShouldIgnorePress = true;
    act(() => {
      for (const testID of ['result-title', 'result-caption', 'result-item', 'board']) {
        target(testID).props.onPress();
      }
      target('result-caption').props.onLongPress();
    });
    for (const command of [onInspectCaption, onCopyCaption, onActivate, onClearSelection]) {
      expect(command).not.toHaveBeenCalled();
    }
  });

  it('omits SVG views when a board has no edges', () => {
    const nodes: MediaBoardProps['graph']['nodes'] = Array.from({ length: 30 }, (_, i) => ({
      id: `n-${i}`,
      card: { accessibilityLabel: `Image ${i}`, aspectRatio: 1 },
    }));
    act(() => {
      renderer.update(
        <MediaBoard
          active
          graph={{ nodes, edges: [] }}
          selectedId={null}
          labels={{ inspectCaption: 'Read more', copyCaptionHint: 'Copy', openHint: 'Open' }}
          onActivate={onActivate}
          onClearSelection={onClearSelection}
        />,
      );
    });
    expect(renderer.root.findAllByType('Svg' as never)).toHaveLength(0);
  });

  it('bounds every edge SVG bitmap well below Android RecordingCanvas limits on large high-DPR boards', () => {
    // 4 columns x 25 rows at 3.5x DPR produces a full-canvas bitmap > 177 MB;
    // a cross-board edge from column 0 row 0 to column 8 row 24 would also exceed 100 MB unscaled.
    mockDisplayScale = 3.5;
    const nodes: MediaBoardNode[] = [];
    const edges: { from: string; to: string }[] = [];
    for (let row = 0; row < 25; row += 1) {
      nodes.push({
        id: `c0-r${row}`,
        card: { accessibilityLabel: `Root ${row}`, aspectRatio: 0.75, caption: `Prompt ${row}` },
      });
      for (let col = 1; col < 4; col += 1) {
        const id = `c${col}-r${row}`;
        nodes.push({
          id,
          card: { accessibilityLabel: id, aspectRatio: 0.75, caption: `Edit ${id}` },
        });
        edges.push({ from: `c${col - 1}-r${row}`, to: id });
      }
    }
    // Add a deep chain ending in a long cross-canvas edge from c0-r0 to c8-r24.
    for (let col = 4; col <= 8; col += 1) {
      const id = `c${col}-r24`;
      nodes.push({
        id,
        card: { accessibilityLabel: id, aspectRatio: 0.75, caption: `Deep ${id}` },
      });
      edges.push({ from: `c${col - 1}-r24`, to: id });
    }
    edges.push({ from: 'c0-r0', to: 'c8-r24' });

    act(() => {
      renderer.update(
        <MediaBoard
          active
          graph={{ nodes, edges }}
          selectedId={null}
          labels={{ inspectCaption: 'Read more', copyCaptionHint: 'Copy', openHint: 'Open' }}
          onActivate={onActivate}
          onClearSelection={onClearSelection}
        />,
      );
    });

    const canvasLayer = renderer.root.findByType('AnimatedView' as never);
    const canvasStyle = canvasLayer.props.style[1] as { width: number; height: number };
    expect(
      Math.ceil(canvasStyle.width * mockDisplayScale) *
        Math.ceil(canvasStyle.height * mockDisplayScale) *
        4,
    ).toBeGreaterThan(100 * 1024 * 1024);

    const svgs = renderer.root.findAllByType('Svg' as never);
    expect(svgs).toHaveLength(edges.length);

    let sawUnscaled = false;
    let sawScaled = false;
    for (const svg of svgs) {
      const widthPx = Math.ceil((svg.props.width as number) * mockDisplayScale);
      const heightPx = Math.ceil((svg.props.height as number) * mockDisplayScale);
      expect(widthPx).toBeLessThanOrEqual(2048);
      expect(heightPx).toBeLessThanOrEqual(2048);
      expect(widthPx * heightPx * 4).toBeLessThanOrEqual(8 * 1024 * 1024);

      if (svg.props.viewBox) {
        sawScaled = true;
        const [, , boxWidth, boxHeight] = (svg.props.viewBox as string).split(' ').map(Number);
        const transform = svg.props.style.transform as [{ scaleX: number }, { scaleY: number }];
        expect(svg.props.preserveAspectRatio).toBe('none');
        expect((svg.props.width as number) * transform[0].scaleX).toBeCloseTo(boxWidth, 4);
        expect((svg.props.height as number) * transform[1].scaleY).toBeCloseTo(boxHeight, 4);
      } else {
        sawUnscaled = true;
        expect(svg.props.preserveAspectRatio).toBeUndefined();
        expect(svg.props.style.transform).toBeUndefined();
      }
    }
    expect(sawUnscaled).toBe(true);
    expect(sawScaled).toBe(true);
  });
});
