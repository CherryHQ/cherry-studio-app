import { findPressTarget } from '@ui/components/__tests__/_press-target';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MediaBoard, type MediaBoardNode, type MediaBoardProps } from '..';

let mockShouldIgnorePress = false;
let mockDisplayScale = 1;
let mockFontScale = 1;
let svgRenderCount = 0;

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
      fontScale: mockFontScale,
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
    default: (props: object) => {
      svgRenderCount += 1;
      return createElement('Svg', props);
    },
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
    mockFontScale = 1;
    svgRenderCount = 0;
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

  it('renders a single tight combined SVG for normal multi-edge boards', () => {
    mockDisplayScale = 3.5;
    const nodes: MediaBoardNode[] = [
      { id: 'c0-r0', card: { accessibilityLabel: 'Root 0', aspectRatio: 1 } },
      { id: 'c0-r1', card: { accessibilityLabel: 'Root 1', aspectRatio: 1 } },
      { id: 'c1-r0', card: { accessibilityLabel: 'Edit 0', aspectRatio: 1 } },
      { id: 'c1-r1', card: { accessibilityLabel: 'Edit 1', aspectRatio: 1, state: 'pending' } },
      { id: 'c2-r0', card: { accessibilityLabel: 'Final 0', aspectRatio: 1 } },
    ];
    const edges = [
      { from: 'c0-r0', to: 'c1-r0' },
      { from: 'c0-r1', to: 'c1-r1' },
      { from: 'c0-r0', to: 'c1-r1' },
      { from: 'c1-r0', to: 'c2-r0' },
      { from: 'c1-r1', to: 'c2-r0' },
    ];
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
    const svgs = renderer.root.findAllByType('Svg' as never);
    expect(svgs).toHaveLength(1);

    const [svg] = svgs;
    const paths = svg.findAllByType('Path' as never);
    expect(paths).toHaveLength(edges.length);
    expect(Number.isInteger(svg.props.width)).toBe(true);
    expect(Number.isInteger(svg.props.height)).toBe(true);
    expect(svg.props.viewBox).toBeUndefined();
    expect(svg.props.preserveAspectRatio).toBeUndefined();
    expect(svg.props.style.transform).toBeUndefined();
    expect(svg.props.style.left).toBeGreaterThan(0);
    expect(svg.props.style.top).toBeGreaterThan(0);
    expect(svg.props.width).toBeLessThan(canvasStyle.width);
    expect(svg.props.height).toBeLessThan(canvasStyle.height);

    const widthPx = Math.ceil((svg.props.width as number) * mockDisplayScale);
    const heightPx = Math.ceil((svg.props.height as number) * mockDisplayScale);
    expect(widthPx).toBeLessThanOrEqual(2048);
    expect(heightPx).toBeLessThanOrEqual(2048);
    expect(widthPx * heightPx * 4).toBeLessThanOrEqual(8 * 1024 * 1024);

    // Every path coordinate is shifted into the combined tight box with 2 dp stroke padding.
    for (const path of paths) {
      const match = /^M([^,]+),([^ ]+) C([^,]+),([^ ]+) ([^,]+),([^ ]+) ([^,]+),([^ ]+)$/.exec(
        path.props.d as string,
      );
      expect(match).not.toBeNull();
      const [x1, y1, cx1, cy1, cx2, cy2, x2, y2] = match!.slice(1).map(Number);
      expect(cx1).toBeCloseTo((x1 + x2) / 2, 4);
      expect(cx2).toBeCloseTo((x1 + x2) / 2, 4);
      expect(cy1).toBe(y1);
      expect(cy2).toBe(y2);
      expect(x1).toBeGreaterThanOrEqual(2);
      expect(x2).toBeLessThanOrEqual((svg.props.width as number) - 2);
      expect(Math.min(y1, y2)).toBeGreaterThanOrEqual(2);
      expect(Math.max(y1, y2)).toBeLessThanOrEqual((svg.props.height as number) - 2);
    }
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
      expect(Number.isInteger(svg.props.width)).toBe(true);
      expect(Number.isInteger(svg.props.height)).toBe(true);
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

  it('caps only the overflowing axis on long horizontal and vertical edges without squashing stroke thickness', () => {
    mockDisplayScale = 3.5;
    // 15 single-row columns of identical square cards create a long horizontal edge c0 -> c14
    // whose boxHeight is exactly 4 dp (2 * EDGE_STROKE_PAD) and boxWidth exceeds 2048 px.
    const horizontalNodes: MediaBoardNode[] = Array.from({ length: 15 }, (_, col) => ({
      id: `c${col}`,
      card: { accessibilityLabel: `Column ${col}`, aspectRatio: 1 },
    }));
    const horizontalEdges = [
      ...Array.from({ length: 14 }, (_, col) => ({ from: `c${col}`, to: `c${col + 1}` })),
      { from: 'c0', to: 'c14' },
    ];
    act(() => {
      renderer.update(
        <MediaBoard
          active
          graph={{ nodes: horizontalNodes, edges: horizontalEdges }}
          selectedId={null}
          labels={{ inspectCaption: 'Read more', copyCaptionHint: 'Copy', openHint: 'Open' }}
          onActivate={onActivate}
          onClearSelection={onClearSelection}
        />,
      );
    });

    const horizontalSvgs = renderer.root.findAllByType('Svg' as never);
    expect(horizontalSvgs).toHaveLength(horizontalEdges.length);
    const firstHorizontal = horizontalSvgs[0];
    const longHorizontal = horizontalSvgs[horizontalEdges.length - 1];
    expect(longHorizontal.props.viewBox).toBeDefined();
    const [, , hBoxWidth, hBoxHeight] = (longHorizontal.props.viewBox as string)
      .split(' ')
      .map(Number);
    const hTransform = longHorizontal.props.style.transform as [
      { scaleX: number },
      { scaleY: number },
    ];
    expect(hBoxWidth * mockDisplayScale).toBeGreaterThan(2048);
    expect(hBoxHeight).toBe(4);
    expect(
      Math.ceil((longHorizontal.props.width as number) * mockDisplayScale),
    ).toBeLessThanOrEqual(2048);
    expect(longHorizontal.props.height).toBe(4);
    expect(longHorizontal.props.preserveAspectRatio).toBe('none');
    expect((longHorizontal.props.width as number) * hTransform[0].scaleX).toBeCloseTo(hBoxWidth, 4);
    expect(hTransform[1].scaleY).toBe(1);
    expect(longHorizontal.props.style.top).toBe(firstHorizontal.props.style.top);
    expect(longHorizontal.props.style.left).toBeCloseTo(
      (firstHorizontal.props.style.left as number) +
        (hBoxWidth - (longHorizontal.props.width as number)) / 2,
      4,
    );

    // 2 columns x 20 rows with a vertical cross-edge c0-r0 -> c1-r19: boxWidth stays 32 dp
    // while boxHeight exceeds 2048 px, so only height is capped and scaleX stays 1.
    const verticalNodes: MediaBoardNode[] = [];
    const verticalEdges: { from: string; to: string }[] = [];
    for (let row = 0; row < 20; row += 1) {
      verticalNodes.push(
        { id: `v0-r${row}`, card: { accessibilityLabel: `Left ${row}`, aspectRatio: 1 } },
        { id: `v1-r${row}`, card: { accessibilityLabel: `Right ${row}`, aspectRatio: 1 } },
      );
      verticalEdges.push({ from: `v0-r${row}`, to: `v1-r${row}` });
    }
    verticalEdges.push({ from: 'v0-r0', to: 'v1-r19' });
    act(() => {
      renderer.update(
        <MediaBoard
          active
          graph={{ nodes: verticalNodes, edges: verticalEdges }}
          selectedId={null}
          labels={{ inspectCaption: 'Read more', copyCaptionHint: 'Copy', openHint: 'Open' }}
          onActivate={onActivate}
          onClearSelection={onClearSelection}
        />,
      );
    });

    const verticalSvgs = renderer.root.findAllByType('Svg' as never);
    expect(verticalSvgs).toHaveLength(verticalEdges.length);
    const topRowEdge = verticalSvgs[0];
    const longVertical = verticalSvgs[verticalEdges.length - 1];
    expect(longVertical.props.viewBox).toBeDefined();
    const [, , vBoxWidth, vBoxHeight] = (longVertical.props.viewBox as string)
      .split(' ')
      .map(Number);
    const vTransform = longVertical.props.style.transform as [
      { scaleX: number },
      { scaleY: number },
    ];
    expect(vBoxHeight * mockDisplayScale).toBeGreaterThan(2048);
    expect(longVertical.props.width).toBe(vBoxWidth);
    expect(Math.ceil((longVertical.props.height as number) * mockDisplayScale)).toBeLessThanOrEqual(
      2048,
    );
    expect(vTransform[0].scaleX).toBe(1);
    expect((longVertical.props.height as number) * vTransform[1].scaleY).toBeCloseTo(vBoxHeight, 4);
    expect(longVertical.props.style.left).toBe(topRowEdge.props.style.left);
    expect(longVertical.props.style.top).toBeCloseTo(
      (topRowEdge.props.style.top as number) +
        (vBoxHeight - (longVertical.props.height as number)) / 2,
      4,
    );
  });

  it('keeps SVG dimensions as integers on fractional-coordinate boards so react-native-svg parseInt does not drift viewBox', () => {
    mockDisplayScale = 3.5;
    mockFontScale = 1.12;
    // With fontScale 1.12, captionPreviewHeight = Math.ceil(40 * 1.12) = 45 -> footerHeight = 53,
    // so an edge from a captionless card to a captioned card has a fractional 26.5 dp vertical
    // delta (raw boxHeight = 30.5 dp).
    const parsePathEndpoints = (d: string) => {
      const match = /^M([^,]+),([^ ]+) C[^ ]+ [^ ]+ ([^,]+),([^ ]+)$/.exec(d);
      expect(match).not.toBeNull();
      return match!.slice(1).map(Number) as [number, number, number, number];
    };
    const mixedNormalNodes: MediaBoardNode[] = [
      { id: 'a', card: { accessibilityLabel: 'A', aspectRatio: 1 } },
      { id: 'b', card: { accessibilityLabel: 'B', aspectRatio: 0.75, caption: 'Tall card' } },
    ];
    act(() => {
      renderer.update(
        <MediaBoard
          active
          graph={{ nodes: mixedNormalNodes, edges: [{ from: 'a', to: 'b' }] }}
          selectedId={null}
          labels={{ inspectCaption: 'Read more', copyCaptionHint: 'Copy', openHint: 'Open' }}
          onActivate={onActivate}
          onClearSelection={onClearSelection}
        />,
      );
    });
    const combinedSvgs = renderer.root.findAllByType('Svg' as never);
    expect(combinedSvgs).toHaveLength(1);
    const [, cy1, , cy2] = parsePathEndpoints(
      combinedSvgs[0].findByType('Path' as never).props.d as string,
    );
    expect(Math.abs(cy2 - cy1) % 1).not.toBe(0);
    expect(Number.isInteger(combinedSvgs[0].props.width)).toBe(true);
    expect(Number.isInteger(combinedSvgs[0].props.height)).toBe(true);
    expect(combinedSvgs[0].props.height).toBe(Math.ceil(Math.abs(cy2 - cy1) + 4));

    // Long horizontal chain where endpoints have mixed footer heights -> fractional y delta on the
    // unscaled vertical axis while horizontal width exceeds 2048 px.
    const mixedLongNodes: MediaBoardNode[] = Array.from({ length: 15 }, (_, col) => ({
      id: `m${col}`,
      card: {
        accessibilityLabel: `Mixed ${col}`,
        aspectRatio: col === 14 ? 0.75 : 1,
        caption: col === 14 ? 'Tall end' : undefined,
      },
    }));
    const mixedLongEdges = [
      ...Array.from({ length: 14 }, (_, col) => ({ from: `m${col}`, to: `m${col + 1}` })),
      { from: 'm0', to: 'm14' },
    ];
    act(() => {
      renderer.update(
        <MediaBoard
          active
          graph={{ nodes: mixedLongNodes, edges: mixedLongEdges }}
          selectedId={null}
          labels={{ inspectCaption: 'Read more', copyCaptionHint: 'Copy', openHint: 'Open' }}
          onActivate={onActivate}
          onClearSelection={onClearSelection}
        />,
      );
    });

    const mixedSvgs = renderer.root.findAllByType('Svg' as never);
    expect(mixedSvgs).toHaveLength(mixedLongEdges.length);
    for (const svg of mixedSvgs) {
      expect(Number.isInteger(svg.props.width)).toBe(true);
      expect(Number.isInteger(svg.props.height)).toBe(true);
    }
    const longMixed = mixedSvgs[mixedLongEdges.length - 1];
    const [, ly1, , ly2] = parsePathEndpoints(
      longMixed.findByType('Path' as never).props.d as string,
    );
    expect(Math.abs(ly2 - ly1) % 1).not.toBe(0);
    expect(longMixed.props.viewBox).toBeDefined();
    const [, , mBoxWidth, mBoxHeight] = (longMixed.props.viewBox as string).split(' ').map(Number);
    const mTransform = longMixed.props.style.transform as [{ scaleX: number }, { scaleY: number }];
    expect(Number.isInteger(mBoxWidth)).toBe(true);
    expect(Number.isInteger(mBoxHeight)).toBe(true);
    expect(longMixed.props.height).toBe(mBoxHeight);
    expect(mTransform[1].scaleY).toBe(1);
    expect((longMixed.props.width as number) * mTransform[0].scaleX).toBeCloseTo(mBoxWidth, 4);
    expect(Math.ceil((longMixed.props.width as number) * mockDisplayScale)).toBeLessThanOrEqual(
      2048,
    );
  });

  it('does not re-render the SVG edge layer when selectedId changes', () => {
    expect(svgRenderCount).toBe(1);
    expect(target('result-item').props.accessibilityState).toEqual({ selected: true });

    const rendersBeforeToggle = svgRenderCount;
    for (const nextSelectedId of ['photo', null, 'edit'] as const) {
      act(() => {
        renderer.update(
          <MediaBoard
            active
            graph={graph}
            selectedId={nextSelectedId}
            labels={{ inspectCaption: 'Read more', copyCaptionHint: 'Copy', openHint: 'Open' }}
            onInspectCaption={onInspectCaption}
            onCopyCaption={onCopyCaption}
            onActivate={(id) => onActivate(id)}
            onClearSelection={onClearSelection}
            testID="board"
          />,
        );
      });
      expect(target('result-item').props.accessibilityState).toEqual({
        selected: nextSelectedId === 'edit',
      });
      expect(svgRenderCount).toBe(rendersBeforeToggle);
    }

    // Positive control: a graph change updates the edge layer and increments svgRenderCount.
    const expandedGraph: MediaBoardProps['graph'] = {
      edges: [...graph.edges, { from: 'edit', to: 'v2' }],
      nodes: [...graph.nodes, { id: 'v2', card: { accessibilityLabel: 'V2', aspectRatio: 1 } }],
    };
    act(() => {
      renderer.update(
        <MediaBoard
          active
          graph={expandedGraph}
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
    expect(svgRenderCount).toBe(rendersBeforeToggle + 1);
  });
});
