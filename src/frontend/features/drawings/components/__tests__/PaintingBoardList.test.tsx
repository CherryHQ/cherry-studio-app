import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PaintingBoardList } from '../PaintingBoardList';

const mockEnterEditing = jest.fn();
const mockSelectIds = jest.fn();
const mockToggleAll = jest.fn();
const mockToggleId = jest.fn();
const mockShare = jest.fn(async () => undefined);
const mockLightHaptic = jest.fn();

let mockSelectionState = {
  isEditing: false,
  selectedIds: new Set<string>(),
};

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en', resolvedLanguage: 'en' },
    t: (key: string) => key,
  }),
}));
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
jest.mock('expo-router', () => ({
  useIsFocused: () => true,
  useRouter: () => ({ push: jest.fn() }),
}));
jest.mock('expo-linear-gradient', () => ({
  LinearGradient: (props: object) =>
    jest.requireActual('react').createElement('LinearGradient', props),
}));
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
jest.mock('@cherrystudio/ui/haptics', () => ({
  haptics: { light: () => mockLightHaptic() },
}));
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    ActionMenu: (props: object) => createElement('ActionMenu', props),
    Button: (props: object) => createElement('Button', props),
    ContentState: {
      Empty: (props: object) => createElement('ContentStateEmpty', props),
      Error: (props: object) => createElement('ContentStateError', props),
      Loading: () => null,
    },
    ScrollShadow: (props: object) => createElement('ScrollShadow', props),
    SelectionIndicator: (props: object) => createElement('SelectionIndicator', props),
    Spinner: () => null,
  };
});
jest.mock('@/frontend/appShell/layout', () => ({
  isAcross: () => false,
  useFoldRegion: () => null,
  useWindowClass: () => 'compact',
}));
jest.mock('@/frontend/appShell/navigationShell/state', () => ({
  useOptionalNavigationShellLayout: () => ({ restingDockClearance: 64, restingDockHeight: 64 }),
  useOptionalNavigationShellVisibility: () => ({ isDockVisible: true }),
  usesNativeCompactTabBar: () => true,
}));
jest.mock('@/frontend/components/EmptyIllustration', () => ({ EmptyIllustration: () => null }));
jest.mock('@/frontend/components/Selection', () => ({
  areAllSelected: (selected: ReadonlySet<string>, allIds: readonly string[]) =>
    allIds.length > 0 && allIds.every((id) => selected.has(id)),
  orderedSelection: (selected: ReadonlySet<string>, allIds: readonly string[]) =>
    allIds.filter((id) => selected.has(id)),
  useSelectionActions: () => ({
    enterEditing: mockEnterEditing,
    selectIds: mockSelectIds,
    toggleAll: mockToggleAll,
    toggleId: mockToggleId,
  }),
  useSelectionState: () => mockSelectionState,
}));
jest.mock('@/frontend/data/paintings/usePaintings', () => ({
  usePaintingBoards: () => ({
    boards: [{ id: 'board-1', title: 'First board', updatedAt: 1000 }],
    error: null,
    isLoading: false,
    isLoadingMore: false,
    loadMore: jest.fn(),
    refresh: jest.fn(),
  }),
  usePaintingBoardCards: (boards: readonly { id: string; title: string; updatedAt: number }[]) => ({
    cards: boards.map((board) => ({ board, cells: [], moreCount: 0, paintingCount: 1 })),
  }),
}));
jest.mock('@/frontend/hooks/painting', () => ({
  useSharePaintingBoards: () => ({ isSharing: false, share: mockShare }),
}));
jest.mock('@/frontend/hooks/useLayoutWidth', () => ({
  useLayoutWidth: () => ({ onLayout: jest.fn(), width: 390 }),
}));
jest.mock('@/frontend/hooks/useThemeColor', () => ({
  useThemeColor: () => '#ffffff',
}));
jest.mock('../GallerySectionHeader', () => ({
  GallerySectionHeader: (props: object) =>
    jest.requireActual('react').createElement('GallerySectionHeader', props),
}));
jest.mock('../PaintingBoardCover', () => ({
  PaintingBoardCover: (props: object) =>
    jest.requireActual('react').createElement('PaintingBoardCover', props),
}));
jest.mock('../PaintingTemplateStrip', () => ({ PaintingTemplateStrip: () => null }));

describe('PaintingBoardList', () => {
  let renderer: ReactTestRenderer;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSelectionState = { isEditing: false, selectedIds: new Set() };
  });

  afterEach(() => {
    act(() => renderer.unmount());
  });

  it('omits the explicit select-files header button and enters selection on board long-press', () => {
    act(() => {
      renderer = create(<PaintingBoardList bottomInset={90} />);
    });

    const sectionHeader = renderer.root.findByType('GallerySectionHeader' as never);
    expect(sectionHeader.props.action).toBeUndefined();

    const boardCard = renderer.root.findByProps({ testID: 'painting-board-board-1' });
    act(() => boardCard.props.onLongPress());

    expect(mockLightHaptic).toHaveBeenCalledTimes(1);
    expect(mockEnterEditing).toHaveBeenCalledTimes(1);
    expect(mockSelectIds).toHaveBeenCalledWith(['board-1']);
  });

  it('disables ScrollShadow and aligns the bottom bar with chat share during selection', () => {
    mockSelectionState = { isEditing: true, selectedIds: new Set(['board-1']) };

    act(() => {
      renderer = create(<PaintingBoardList bottomInset={90} />);
    });

    const shadow = renderer.root.findByType('ScrollShadow' as never);
    expect(shadow.props.isEnabled).toBe(false);
    expect(shadow.props.visibility).toBe('none');

    const buttons = renderer.root.findAllByType('Button' as never);
    expect(buttons).toHaveLength(2);
    expect(buttons[0].props).toMatchObject({ shape: 'pill', size: 'footer', variant: 'tonal' });
    expect(buttons[1].props).toMatchObject({ shape: 'pill', size: 'footer' });
    expect(renderer.root.findAllByType('LinearGradient' as never)).toHaveLength(1);
  });
});
