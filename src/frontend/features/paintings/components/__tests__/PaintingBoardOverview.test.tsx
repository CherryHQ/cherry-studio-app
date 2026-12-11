import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { PaintingBoardData, PaintingBoardNode } from '../../hooks/usePaintingBoard';
import { PaintingBoardOverview } from '../PaintingBoardOverview';

let mockShouldIgnorePress = false;

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('react-native', () => {
  const { createElement } = jest.requireActual('react');
  return {
    Pressable: (props: object) => createElement('Pressable', props),
    StyleSheet: {
      absoluteFill: { bottom: 0, left: 0, position: 'absolute', right: 0, top: 0 },
      create: <T,>(styles: T) => styles,
    },
    Text: (props: object) => createElement('Text', props),
    useWindowDimensions: () => ({ fontScale: 1, height: 844, width: 390 }),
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
jest.mock('expo-linear-gradient', () => {
  const { createElement } = jest.requireActual('react');
  return { LinearGradient: (props: object) => createElement('LinearGradient', props) };
});
jest.mock('@cherrystudio/app-icons/icons/circle-alert', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/image', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/info', () => () => null);
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    Image: (props: object) => createElement('Image', props),
    ImageGenerationLoader: (props: object) => createElement('ImageGenerationLoader', props),
  };
});
jest.mock('@/frontend/hooks/useCanvasCamera', () => ({
  useCanvasCamera: () => ({
    contentStyle: {},
    gesture: {},
    shouldIgnorePress: () => mockShouldIgnorePress,
  }),
}));
jest.mock('@/frontend/hooks/useThemeColor', () => ({
  useThemeColor: () => '#000000',
}));

function makeBoard(): { board: PaintingBoardData; node: PaintingBoardNode } {
  const painting = {
    annotations: null,
    boardId: 'board-1',
    brief: 'Redesign the second reference image into a minimal pastel character',
    canvasW: null,
    canvasX: null,
    canvasY: null,
    createdAt: '2026-12-11T02:11:00.000Z',
    files: { input: ['import-1'], output: ['file-1'], slots: {} },
    groupId: null,
    id: 'p-1',
    kind: 'image' as const,
    mode: 'edit' as const,
    modelId: 'google::gemini-2.5-flash-image',
    orderKey: 'a0',
    params: {},
    prompt: 'Raw prompt',
    providerId: 'google',
    status: 'succeeded' as const,
    updatedAt: '2026-12-11T02:11:00.000Z',
  };
  const importNode: PaintingBoardNode = {
    fileEntryId: 'import-1',
    id: 'import:import-1',
    images: [{ fileEntryId: 'import-1', mediaType: 'image/png', uri: 'file:///import-1.png' }],
    kind: 'import',
    status: { kind: 'ready' },
  };
  const paintingNode: PaintingBoardNode = {
    id: 'painting:p-1',
    images: [{ fileEntryId: 'file-1', mediaType: 'image/png', uri: 'file:///file-1.png' }],
    kind: 'painting',
    painting,
    paintingId: 'p-1',
    status: { kind: 'ready' },
  };
  return {
    board: {
      board: {
        createdAt: '2026-12-11T02:11:00.000Z',
        focusPaintingId: 'p-1',
        id: 'board-1',
        title: 'Test board',
        updatedAt: '2026-12-11T02:11:00.000Z',
      },
      graph: {
        edges: [{ from: importNode.id, to: paintingNode.id }],
        nodes: [
          { fileEntryId: 'import-1', id: importNode.id, kind: 'import' },
          { id: paintingNode.id, kind: 'painting', paintingId: 'p-1' },
        ],
        outputOwners: new Map([['file-1', 'p-1']]),
      },
      isLoading: false,
      loadError: null,
      nodes: new Map<string, PaintingBoardNode>([
        [importNode.id, importNode],
        [paintingNode.id, paintingNode],
      ]),
      paintings: [painting],
      refetch: jest.fn(),
    },
    node: paintingNode,
  };
}

describe('PaintingBoardOverview', () => {
  let renderer: ReactTestRenderer;

  beforeEach(() => {
    mockShouldIgnorePress = false;
  });

  afterEach(() => {
    act(() => renderer.unmount());
  });

  it('renders a two-line prompt preview, opens full info on press, and copies on long press', () => {
    const { board, node } = makeBoard();
    const onInspectPrompt = jest.fn();
    const onCopyPrompt = jest.fn();

    act(() => {
      renderer = create(
        <PaintingBoardOverview
          active
          board={board}
          modelName={() => 'Gemini 2.5 Flash'}
          onClearSelection={jest.fn()}
          onCopyPrompt={onCopyPrompt}
          onInspectPrompt={onInspectPrompt}
          onOpen={jest.fn()}
          onSelect={jest.fn()}
          selectedNodeId={node.id}
        />,
      );
    });

    expect(
      renderer.root.findAllByProps({ testID: 'painting-prompt-preview-import:import-1' }),
    ).toHaveLength(0);

    const headerTrigger = renderer.root.findByProps({ testID: `painting-prompt-${node.id}` });
    const previewTrigger = renderer.root.findByProps({
      testID: `painting-prompt-preview-${node.id}`,
    });
    const previewText = previewTrigger.findByType('Text' as never);

    expect(previewText.props.numberOfLines).toBe(2);
    expect(previewText.props.children).toBe(node.painting?.brief);

    act(() => {
      headerTrigger.props.onPress();
      previewTrigger.props.onPress();
      previewTrigger.props.onLongPress();
    });

    expect(onInspectPrompt).toHaveBeenCalledTimes(2);
    expect(onInspectPrompt).toHaveBeenCalledWith(node);
    expect(onCopyPrompt).toHaveBeenCalledWith(node.painting?.brief);
  });

  it('suppresses prompt inspect and long-press copy while a canvas camera gesture is active', () => {
    const { board, node } = makeBoard();
    const onInspectPrompt = jest.fn();
    const onCopyPrompt = jest.fn();
    mockShouldIgnorePress = true;

    act(() => {
      renderer = create(
        <PaintingBoardOverview
          active
          board={board}
          modelName={() => 'Gemini 2.5 Flash'}
          onClearSelection={jest.fn()}
          onCopyPrompt={onCopyPrompt}
          onInspectPrompt={onInspectPrompt}
          onOpen={jest.fn()}
          onSelect={jest.fn()}
          selectedNodeId={null}
        />,
      );
    });

    const headerTrigger = renderer.root.findByProps({ testID: `painting-prompt-${node.id}` });
    const previewTrigger = renderer.root.findByProps({
      testID: `painting-prompt-preview-${node.id}`,
    });

    act(() => {
      headerTrigger.props.onPress();
      previewTrigger.props.onPress();
      previewTrigger.props.onLongPress();
    });

    expect(onInspectPrompt).not.toHaveBeenCalled();
    expect(onCopyPrompt).not.toHaveBeenCalled();
  });
});
