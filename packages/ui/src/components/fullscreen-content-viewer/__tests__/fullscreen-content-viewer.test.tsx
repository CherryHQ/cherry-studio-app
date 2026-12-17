import type { ReactNode } from 'react';
import { BackHandler, Keyboard, Platform, Pressable, Text } from 'react-native';
import { cancelAnimation } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { FullscreenContentViewer } from '../fullscreen-content-viewer';

const mockUsePortalBackgroundIsolation = jest.fn();
const mockUseNavigationOverlay = jest.fn();

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 16, left: 0, right: 0, top: 24 }),
}));
jest.mock('../../portal', () => ({
  Portal: ({ children }: { children?: ReactNode }) => children,
}));
jest.mock('../../portal/portal-accessibility', () => ({
  usePortalBackgroundIsolation: (open: boolean) => mockUsePortalBackgroundIsolation(open),
}));
jest.mock('../../portal/overlay-navigation', () => ({
  useNavigationOverlay: (active: boolean, dismiss?: () => void, isOpen?: boolean) =>
    mockUseNavigationOverlay(active, dismiss, isOpen),
}));

jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View },
    ReduceMotion: { Always: 'always', Never: 'never', System: 'system' },
    cancelAnimation: jest.fn(),
    useAnimatedStyle: () => ({}),
    useSharedValue: <T,>(initial: T) => {
      let current = initial;
      return {
        get: () => current,
        set: (next: T) => {
          current = next;
        },
      };
    },
    withSpring: <T,>(value: T) => value,
    withTiming: <T,>(value: T) => value,
  };
});

jest.mock('../../surface-status-bar', () => ({ SurfaceStatusBar: () => null }));
jest.mock('../../typography/glyph', () => ({ Glyph: () => null }));
jest.mock('../../background-press', () => ({
  BackgroundPressExclusion: ({ children }: { children?: ReactNode }) => children,
}));
jest.mock('../../tactile-pressable', () => {
  const React = require('react');
  const { Pressable } = require('react-native');
  return {
    TactilePressable: ({ children, ...props }: { children?: ReactNode }) =>
      React.createElement(Pressable, props, children),
  };
});
jest.mock('../../button', () => {
  const React = require('react');
  const { Pressable, Text: RNText } = require('react-native');
  const Button = ({
    children,
    ...props
  }: {
    children?: ReactNode;
    onPress?: () => void;
    testID?: string;
  }) => React.createElement(Pressable, props, children);
  Button.Label = ({ children }: { children?: ReactNode }) =>
    React.createElement(RNText, null, children);
  return { Button };
});
jest.mock('../../image', () => ({ Image: 'Image' }));
jest.mock('@cherrystudio/app-icons/icons/copy', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/download', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/file-spreadsheet', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/maximize', () => {
  const React = require('react');
  return (props: object) => React.createElement('MaximizeIcon', props);
});
jest.mock('@cherrystudio/app-icons/icons/minimize-2', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/rotate-cw', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/share', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/x', () => () => null);

const labels = {
  close: 'Close',
  copyCsv: 'Copy CSV',
  copyMarkdown: 'Copy Markdown',
  landscape: 'Switch to landscape',
  portrait: 'Switch to portrait',
  resetZoom: 'Reset zoom',
  saveImage: 'Save image',
  share: 'Share',
};

describe('FullscreenContentViewer', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  test('renders nothing while closed', () => {
    act(() => {
      renderer = create(
        <FullscreenContentViewer labels={labels} onClose={jest.fn()} open={false}>
          <Text>Hidden</Text>
        </FullscreenContentViewer>,
      );
    });
    expect(renderer!.toJSON()).toBeNull();
  });

  test('toggles landscape rotation and dispatches all export actions in zoom-pan mode', () => {
    const onClose = jest.fn();
    const onCopyMarkdown = jest.fn();
    const onCopyCsv = jest.fn();
    const onSaveImage = jest.fn();
    const onShare = jest.fn();

    act(() => {
      renderer = create(
        <FullscreenContentViewer
          labels={labels}
          onClose={onClose}
          onCopyCsv={onCopyCsv}
          onCopyMarkdown={onCopyMarkdown}
          onSaveImage={onSaveImage}
          onShare={onShare}
          open
          title="Benchmark Table"
        >
          <FullscreenContentViewer.Table
            alignments={['left', 'right']}
            headers={['Metric', 'Score']}
            rows={[['Latency', '42ms']]}
          />
        </FullscreenContentViewer>,
      );
    });

    // Measure stage so orientation frame has explicit portrait/landscape dimensions.
    act(() => {
      renderer!.root
        .findByProps({ testID: 'fullscreen-content-viewer-stage' })
        .props.onLayout({ nativeEvent: { layout: { height: 800, width: 400 } } });
    });

    const landscapeButton = renderer!.root.findByProps({
      testID: 'fullscreen-content-viewer-landscape',
    });
    expect(landscapeButton.props.accessibilityLabel).toBe('Switch to landscape');
    expect(landscapeButton.props.accessibilityState).toEqual({ selected: false });

    act(() => landscapeButton.props.onPress());
    const rotatedButton = renderer!.root.findByProps({
      testID: 'fullscreen-content-viewer-landscape',
    });
    expect(rotatedButton.props.accessibilityLabel).toBe('Switch to portrait');
    expect(rotatedButton.props.accessibilityState).toEqual({ selected: true });
    expect(
      renderer!.root.findByProps({ testID: 'fullscreen-content-viewer-orientation-frame' }).props
        .style,
    ).toMatchObject({
      height: 400,
      transform: [{ rotate: '90deg' }],
      width: 800,
    });

    act(() =>
      renderer!.root
        .findByProps({ testID: 'fullscreen-content-viewer-copy-markdown' })
        .props.onPress(),
    );
    act(() =>
      renderer!.root.findByProps({ testID: 'fullscreen-content-viewer-copy-csv' }).props.onPress(),
    );
    act(() =>
      renderer!.root
        .findByProps({ testID: 'fullscreen-content-viewer-save-image' })
        .props.onPress(),
    );
    act(() =>
      renderer!.root.findByProps({ testID: 'fullscreen-content-viewer-share' }).props.onPress(),
    );
    act(() =>
      renderer!.root.findByProps({ testID: 'fullscreen-content-viewer-close' }).props.onPress(),
    );

    expect(onCopyMarkdown).toHaveBeenCalledTimes(1);
    expect(onCopyCsv).toHaveBeenCalledTimes(1);
    expect(onSaveImage).toHaveBeenCalledTimes(1);
    expect(onShare).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('renders interactive surface without zoom wrapper when interaction="interactive"', () => {
    act(() => {
      renderer = create(
        <FullscreenContentViewer interaction="interactive" labels={labels} onClose={jest.fn()} open>
          <Text>Interactive HTML</Text>
        </FullscreenContentViewer>,
      );
    });

    expect(
      renderer!.root.findAllByProps({ testID: 'fullscreen-content-viewer-interactive-content' }),
    ).toHaveLength(1);
    expect(
      renderer!.root.findAllByProps({ testID: 'fullscreen-content-viewer-zoom-content' }),
    ).toHaveLength(0);
  });

  test('keeps the same interactive page mounted through expansion, rotation, and return', () => {
    const page = (open: boolean) => (
      <FullscreenContentViewer
        interaction="interactive"
        labels={labels}
        onClose={jest.fn()}
        onShare={jest.fn()}
        open={open}
        previewTrigger={<Text testID="expand">Expand</Text>}
      >
        <Text testID="page">Interactive page</Text>
      </FullscreenContentViewer>
    );
    act(() => {
      renderer = create(page(false));
    });
    const content = renderer!.root.findByProps({ testID: 'page' });
    expect(renderer!.root.findByProps({ testID: 'expand' })).toBeDefined();
    act(() => renderer!.update(page(true)));
    expect(renderer!.root.findByProps({ testID: 'page' })).toBe(content);
    expect(renderer!.root.findAllByProps({ testID: 'expand' })).toHaveLength(0);
    expect(mockUsePortalBackgroundIsolation).toHaveBeenLastCalledWith(false);
    act(() =>
      renderer!.root.findByProps({ testID: 'fullscreen-content-viewer-landscape' }).props.onPress(),
    );
    expect(renderer!.root.findByProps({ testID: 'page' })).toBe(content);
    act(() => renderer!.update(page(false)));
    expect(renderer!.root.findByProps({ testID: 'page' })).toBe(content);
    expect(renderer!.root.findByProps({ testID: 'expand' })).toBeDefined();
    expect(
      renderer!.root.findAllByProps({ testID: 'fullscreen-content-viewer-share' }),
    ).toHaveLength(0);
  });

  test('the four-corner trigger dismisses the keyboard before opening the viewer', () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
    const onPress = jest.fn(() => expect(dismiss).toHaveBeenCalledTimes(1));
    act(() => {
      renderer = create(
        <FullscreenContentViewer.Frame
          fill
          inset="tight"
          trigger={
            <FullscreenContentViewer.Trigger
              accessibilityLabel="View fullscreen"
              onPress={onPress}
              testID="expand-trigger"
            />
          }
        >
          <Text>Table body</Text>
        </FullscreenContentViewer.Frame>,
      );
    });
    const trigger = renderer!.root.findByProps({ testID: 'expand-trigger' });
    expect(trigger.props.accessibilityLabel).toBe('View fullscreen');
    expect(trigger.findByType('MaximizeIcon' as never)).toBeDefined();
    expect(trigger.findAllByType(Text)).toHaveLength(0);
    act(() => trigger.findByType(Pressable).props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test('isolates background via Portal, handles Android back press, and resets zoom shared values on close', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const onClose = jest.fn();
    const remove = jest.fn();
    let hardwareBackCallback: (() => boolean) | undefined;
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
      hardwareBackCallback = handler;
      return { remove };
    });

    act(() => {
      renderer = create(
        <FullscreenContentViewer labels={labels} onClose={onClose} open>
          <Text>Zoomable content</Text>
        </FullscreenContentViewer>,
      );
    });

    expect(mockUsePortalBackgroundIsolation).toHaveBeenLastCalledWith(true);
    expect(mockUseNavigationOverlay).toHaveBeenLastCalledWith(true, onClose, true);
    expect(hardwareBackCallback?.()).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);

    jest.mocked(cancelAnimation).mockClear();
    act(() => {
      renderer!.update(
        <FullscreenContentViewer labels={labels} onClose={onClose} open={false}>
          <Text>Zoomable content</Text>
        </FullscreenContentViewer>,
      );
    });

    expect(remove).toHaveBeenCalledTimes(1);
    expect(mockUsePortalBackgroundIsolation).toHaveBeenLastCalledWith(false);
    expect(cancelAnimation).toHaveBeenCalledTimes(3);
  });
});
