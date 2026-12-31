import { findPressTarget } from '@ui/components/__tests__/_press-target';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MediaBoard, type MediaBoardProps } from '..';

let mockShouldIgnorePress = false;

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
});
