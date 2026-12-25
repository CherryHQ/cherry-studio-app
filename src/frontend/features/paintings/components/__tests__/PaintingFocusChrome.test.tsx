import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PaintingFocusChrome } from '../PaintingFocusChrome';

let mockLiquidGlassAvailable = true;
const mockLeadingBack = jest.fn();
let mockLeadingAction:
  | {
      accessibilityLabel: string;
      icon: () => null;
      key: string;
      onPress: jest.Mock;
      type: 'icon';
    }
  | undefined;

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('react-native', () => {
  const { createElement } = jest.requireActual('react');
  return {
    AccessibilityInfo: {
      addEventListener: () => ({ remove: () => {} }),
      isReduceTransparencyEnabled: async () => false,
    },
    Platform: { OS: 'ios' },
    Pressable: (props: object) => createElement('Pressable', props),
    Text: (props: object) => createElement('Text', props),
    View: (props: object) => createElement('View', props),
  };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 34, left: 0, right: 0, top: 47 }),
}));
jest.mock('@cherrystudio/app-icons/icons/arrow-left', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/ellipsis', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/presentation', () => () => null);
jest.mock('@test/cherry-ui/menu', () =>
  jest.requireActual('@test/cherry-ui').forward('ActionMenu'),
);
jest.mock('@test/cherry-ui/surface', () =>
  jest.requireActual('@test/cherry-ui').forward('Surface'),
);

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    MediaToolbar: jest.requireActual('@cherrystudio/ui/components').MediaToolbar,
    ActionMenu: (props: object) => createElement('ActionMenu', props),
    Surface: (props: object) => createElement('Surface', props),
  };
});
jest.mock('@/frontend/appShell/fileExport', () => ({
  useSaveImageToPhotos: () => jest.fn(),
}));
jest.mock('@/frontend/appShell/header', () => ({
  HeaderChrome: (props: { titleElement?: unknown }) =>
    jest.requireActual('react').createElement('HeaderChrome', props, props.titleElement),
  useRouteHeaderLeadingAction: () => mockLeadingAction,
}));
jest.mock('@/frontend/appShell/layout', () => ({
  usePaneChrome: () => null,
}));
jest.mock('@/frontend/appShell/sharing', () => ({
  useFileActions: () => ({ isSharing: false, saveToPhotos: jest.fn(), share: jest.fn() }),
}));
jest.mock('@/frontend/components/FileEntryPreview', () => ({
  useResolvedFile: () => ({ data: { id: 'file-1' } }),
}));
// The native material bridge is optional in this renderer. Exercise both iOS glass policies below.
jest.mock('expo', () => ({ requireOptionalNativeModule: () => null }));
jest.mock('expo-glass-effect', () => ({
  isLiquidGlassAvailable: () => mockLiquidGlassAvailable,
  isGlassEffectAPIAvailable: () => true,
}));

describe('PaintingFocusChrome', () => {
  let renderer: ReactTestRenderer;

  beforeEach(() => {
    mockLiquidGlassAvailable = true;
    mockLeadingBack.mockReset();
    mockLeadingAction = {
      accessibilityLabel: 'navigation.back',
      icon: () => null,
      key: 'route-leading',
      onPress: mockLeadingBack,
      type: 'icon',
    };
  });

  afterEach(() => {
    act(() => renderer.unmount());
  });

  it('renders floating Surface chrome and wires actions when immersive is true', () => {
    const onBack = jest.fn();
    const onOpenOverview = jest.fn();
    const onShowInfo = jest.fn();

    act(() => {
      renderer = create(
        <PaintingFocusChrome
          boardTitle="CHERRYTRIAL1027"
          image={{ fileEntryId: 'file-1', mediaType: 'image/png', uri: 'file:///img-1.png' }}
          immersive
          onBack={onBack}
          onOpenOverview={onOpenOverview}
          onShowInfo={onShowInfo}
        />,
      );
    });

    expect(renderer.root.findAllByType('HeaderChrome' as never)).toHaveLength(0);

    const surfaces = renderer.root.findAllByType('Surface' as never);
    expect(surfaces).toHaveLength(3);
    expect(surfaces[0].props).toMatchObject({ interactive: true, shape: 'circle', tone: 'chrome' });
    expect(surfaces[1].props).toMatchObject({ interactive: true, shape: 'pill', tone: 'chrome' });
    expect(surfaces[2].props).toMatchObject({ interactive: true, shape: 'circle', tone: 'chrome' });

    const backButton = renderer.root.findByProps({ testID: 'painting-focus-back' });
    const boardPill = renderer.root.findByProps({ testID: 'painting-focus-board-pill' });
    act(() => {
      backButton.props.onPress();
      boardPill.props.onPress();
    });
    expect(mockLeadingBack).toHaveBeenCalledTimes(1);
    expect(onBack).not.toHaveBeenCalled();
    expect(onOpenOverview).toHaveBeenCalledTimes(1);

    const actionMenu = renderer.root.findByType('ActionMenu' as never);
    expect(actionMenu.props.items.map((item: { id: string }) => item.id)).toEqual([
      'save',
      'share',
      'info',
    ]);
    expect(renderer.root.findByProps({ testID: 'painting-focus-more' })).toBeTruthy();
  });

  it.each([true, false])(
    'uses the fallback title surface only without system glass (available = %s)',
    (available) => {
      mockLiquidGlassAvailable = available;

      act(() => {
        renderer = create(
          <PaintingFocusChrome
            boardTitle="New board"
            image={undefined}
            onBack={jest.fn()}
            onOpenOverview={jest.fn()}
          />,
        );
      });

      const headerChrome = renderer.root.findByType('HeaderChrome' as never);
      const titlePressable = headerChrome.findByType('Pressable' as never);
      expect(titlePressable.props.className.includes('bg-card/95')).toBe(!available);
    },
  );

  it('omits save-to-photos for SVG images and includes upscale action when provided', () => {
    const onUpscale = jest.fn();

    act(() => {
      renderer = create(
        <PaintingFocusChrome
          boardTitle="SVG Board"
          image={{ fileEntryId: 'file-svg', mediaType: 'image/svg+xml', uri: 'file:///vector.svg' }}
          immersive
          onBack={jest.fn()}
          onOpenOverview={jest.fn()}
          onShowInfo={jest.fn()}
          onUpscale={onUpscale}
        />,
      );
    });

    const actionMenu = renderer.root.findByType('ActionMenu' as never);
    expect(actionMenu.props.items.map((item: { id: string }) => item.id)).toEqual([
      'share',
      'upscale',
      'info',
    ]);
    const upscaleItem = actionMenu.props.items.find(
      (item: { id: string; onPress: () => void }) => item.id === 'upscale',
    );
    act(() => upscaleItem.onPress());
    expect(onUpscale).toHaveBeenCalledTimes(1);
  });
});
