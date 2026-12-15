import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { GalleryCardProps } from '../card';
import { GalleryGrid } from '../grid';

const mockLightHaptic = jest.fn();
jest.mock('react-native', () => {
  const { createElement } = jest.requireActual('react');
  return {
    Platform: { OS: 'ios' },
    Pressable: (props: object) => createElement('Pressable', props),
    StyleSheet: { absoluteFill: { bottom: 0, left: 0, position: 'absolute', right: 0, top: 0 } },
    Text: (props: object) => createElement('Text', props),
    View: (props: object) => createElement('View', props),
  };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 34, left: 0, right: 0, top: 47 }),
}));
jest.mock('heroui-native/utils', () => ({ cn: jest.requireActual('tailwind-merge').twMerge }));
jest.mock('uniwind', () => ({
  useResolveClassNames: () => ({ backgroundColor: 'rgba(255,255,255,0)' }),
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

jest.mock('../../../layout/selection-footer', () => ({ SelectionFooter: 'SelectionFooter' }));
jest.mock('../../../layout/use-layout-width', () => ({
  useLayoutWidth: () => ({ width: 390, onLayout: jest.fn() }),
}));
jest.mock('../../../utils/use-theme-color', () => ({ useThemeColor: () => 'white' }));
jest.mock('../../../haptics', () => ({ haptics: { light: () => mockLightHaptic() } }));
jest.mock('../../scroll-shadow', () => ({ ScrollShadow: 'ScrollShadow' }));
jest.mock('../../background-press', () => ({
  BackgroundPressExclusion: 'BackgroundPressExclusion',
}));
jest.mock('../../button', () => ({ Button: 'Button' }));
jest.mock('../../menu', () => ({ ActionMenu: 'ActionMenu' }));
jest.mock('../../content-state', () => ({ ContentState: { Loading: 'Loading' } }));
jest.mock('../../loading/spinner', () => ({ Spinner: 'Spinner' }));
jest.mock('../../selection-indicator', () => ({ SelectionIndicator: 'SelectionIndicator' }));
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

  it('disables ScrollShadow and aligns the bottom bar with chat share during selection', () => {
    act(() => {
      renderer = create(<Example editing />);
    });

    const shadow = renderer.root.findByType('ScrollShadow' as never);
    expect(shadow.props.isEnabled).toBe(false);
    expect(shadow.props.visibility).toBe('none');

    const buttons = renderer.root.findAllByType('Button' as never);
    expect(buttons).toHaveLength(2);
    expect(buttons[0].props).toMatchObject({ shape: 'pill', size: 'footer', variant: 'tonal' });
    expect(buttons[1].props).toMatchObject({ shape: 'pill', size: 'footer' });
    expect(renderer.root.findAllByType('SelectionFooter' as never)).toHaveLength(1);
  });
});
