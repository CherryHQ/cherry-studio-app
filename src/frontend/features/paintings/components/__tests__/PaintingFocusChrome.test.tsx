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
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,
    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,

    ActionMenu: (props: object) => createElement('ActionMenu', props),
    Surface: (props: object) => createElement('Surface', props),
  };
});
jest.mock('@/frontend/appShell/fileExport', () => ({
  useSaveImageToPhotos: () => jest.fn(),
}));
jest.mock('@/frontend/appShell/header', () => ({
  HeaderChrome: (props: object) => jest.requireActual('react').createElement('HeaderChrome', props),
  useRouteHeaderLeadingAction: () => mockLeadingAction,
}));
jest.mock('@/frontend/appShell/layout', () => ({
  usePaneChrome: () => null,
}));
jest.mock('@/frontend/appShell/sharing', () => ({
  useShareFile: () => ({ isSharing: false, share: jest.fn() }),
  useShareFiles: () => ({ isSharing: false, share: jest.fn() }),
}));
jest.mock('@/frontend/components/FileEntryPreview', () => ({
  useResolvedFile: () => ({ data: { id: 'file-1' } }),
}));
jest.mock('@/frontend/utils/constants', () => ({
  get isLiquidGlassAvailable() {
    return mockLiquidGlassAvailable;
  },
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

  it('falls back to HeaderChrome and omits bg-card/95 on liquid glass when non-immersive', () => {
    mockLiquidGlassAvailable = true;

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
    const titlePressable = headerChrome.props.titleElement.props.children;
    expect(titlePressable.props.className).not.toContain('bg-card/95');
  });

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
