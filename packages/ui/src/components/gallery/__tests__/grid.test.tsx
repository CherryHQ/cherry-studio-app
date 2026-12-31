import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { GalleryCardProps } from '../card';
import { GalleryGrid } from '../grid';

const mockLightHaptic = jest.fn();
jest.mock('react-native', () => {
  const { createElement } = jest.requireActual('react');
  return {
    Platform: { OS: 'ios' },
    Pressable: (props: object) => createElement('Pressable', props),
    StyleSheet: jest.requireActual('react-native').StyleSheet,
    Text: (props: object) => createElement('Text', props),
    View: (props: object) => createElement('View', props),
  };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 34, left: 0, right: 0, top: 47 }),
}));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'LinearGradient' }));
jest.mock('uniwind', () => ({
  useResolveClassNames: (className: string) => ({ backgroundColor: className }),
  withUniwind: (component: unknown) => component,
}));
jest.mock('@shopify/flash-list', () => ({
  FlashList: ({
    ListHeaderComponent,
    data,
    extraData,
    renderItem,
    ...rest
  }: {
    ListHeaderComponent?: unknown;
    data: unknown[];
    extraData: unknown;
    renderItem: (info: { extraData: unknown; index: number; item: unknown }) => unknown;
  }) => {
    const { createElement } = jest.requireActual('react');
    return createElement(
      'FlashList',
      rest,
      ListHeaderComponent,
      data.map((item, index) => renderItem({ extraData, index, item })),
    );
  },
}));
jest.mock('@cherrystudio/app-icons/icons/ellipsis', () => () => null);

jest.mock('@ui/layout/selection-footer', () => ({ SelectionFooter: 'SelectionFooter' }));
jest.mock('@ui/layout/use-layout-width', () => ({
  useLayoutWidth: () => ({ width: 390, onLayout: jest.fn() }),
}));
jest.mock('@ui/utils/use-theme-color', () => ({ useThemeColor: () => 'white' }));
jest.mock('@ui/haptics', () => ({ haptics: { light: () => mockLightHaptic() } }));
jest.mock('@ui/components/background-press', () => ({
  BackgroundPressExclusion: 'BackgroundPressExclusion',
}));
jest.mock('@ui/components/button', () => ({ Button: 'Button' }));
jest.mock('@ui/components/menu', () => ({ ActionMenu: 'ActionMenu' }));
jest.mock('@ui/components/content-state', () => ({ ContentState: { Loading: 'Loading' } }));
jest.mock('@ui/components/loading/spinner', () => ({ Spinner: 'Spinner' }));
jest.mock('@ui/components/progressive-blur', () => {
  const { createElement } = jest.requireActual('react');
  return {
    ProgressiveBlur: {
      Target: ({ children, ...props }: Record<string, unknown>) =>
        createElement('ProgressiveBlurTarget', props, children),
    },
  };
});
jest.mock('@ui/components/selection-indicator', () => ({
  SelectionIndicator: 'SelectionIndicator',
}));
jest.mock('../header', () => ({ GalleryHeader: 'GallerySectionHeader' }));
jest.mock('../mosaic', () => ({ Mosaic: 'Mosaic' }));
const mockSelect = jest.fn();
function Example({ editing = false }: { editing?: boolean }) {
  const card: GalleryCardProps = {
    title: 'Board',
    meta: 'One image',
    items: [],
    onPress: jest.fn(),
    onSelect: mockSelect,
    selectLabel: 'Select',
    menuLabel: 'More',
    testID: 'painting-board-board-1',
    active: true,
    cells: [],
    moreCount: 0,
    selected: editing ? true : undefined,
  };
  return (
    <GalleryGrid
      items={['one']}
      getCard={() => card}
      keyExtractor={(item) => item}
      title="Recent"
      bottomInset={90}
      wide={false}
      empty={null}
      selection={
        editing
          ? {
              disabled: false,
              toggleLabel: 'Toggle',
              confirmLabel: 'Share',
              onConfirm: jest.fn(),
              onToggleAll: jest.fn(),
            }
          : undefined
      }
    />
  );
}
describe('GalleryGrid', () => {
  let renderer: ReactTestRenderer;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    act(() => renderer.unmount());
  });

  it('omits the explicit select-files header button and enters selection on board long-press', () => {
    act(() => {
      renderer = create(<Example />);
    });

    const sectionHeader = renderer.root.findByType('GallerySectionHeader' as never);
    expect(sectionHeader.props.action).toBeUndefined();

    const boardCard = renderer.root.findByProps({ testID: 'painting-board-board-1' });
    act(() => boardCard.props.onLongPress());

    expect(mockLightHaptic).toHaveBeenCalledTimes(1);
    expect(mockSelect).toHaveBeenCalledTimes(1);
  });

  it('fades the gallery into the page behind the composer without a transparent black stop', () => {
    act(() => {
      renderer = create(<Example />);
    });

    const target = renderer.root.findByType('ProgressiveBlurTarget' as never);
    expect(target.props.className).toBe('bg-background');
    expect(target.findByType('LinearGradient' as never).props).toMatchObject({
      colors: ['bg-background', 'bg-background/0'],
      start: { x: 0.5, y: 1 },
      end: { x: 0.5, y: 0 },
    });
  });

  it('disables the gallery fade and aligns the bottom bar with chat share during selection', () => {
    act(() => {
      renderer = create(<Example editing />);
    });

    expect(renderer.root.findAllByType('LinearGradient' as never)).toHaveLength(0);

    const buttons = renderer.root.findAllByType('Button' as never);
    expect(buttons).toHaveLength(2);
    expect(buttons[0].props).toMatchObject({ shape: 'pill', size: 'lg', variant: 'secondary' });
    expect(buttons[1].props).toMatchObject({ shape: 'pill', size: 'lg' });
    const target = renderer.root.findByType('ProgressiveBlurTarget' as never);
    expect(target.findAllByType('SelectionFooter' as never)).toHaveLength(0);
    expect(renderer.root.findAllByType('SelectionFooter' as never)).toHaveLength(1);
  });
});
