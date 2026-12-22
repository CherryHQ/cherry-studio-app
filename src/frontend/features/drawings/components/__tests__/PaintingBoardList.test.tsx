import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PaintingBoardList } from '../PaintingBoardList';

const mockEnterEditing = jest.fn();
const mockSelectIds = jest.fn();
const mockToggleAll = jest.fn();
const mockToggleId = jest.fn();
const mockShare = jest.fn(async () => undefined);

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
jest.mock('expo-router', () => ({
  useIsFocused: () => true,
  useRouter: () => ({ push: jest.fn() }),
}));
jest.mock('@cherrystudio/ui/components', () => ({
  Gallery: 'Gallery',
  EmptyIllustration: () => null,
  ContentState: { Empty: () => null, Error: () => null },
}));
jest.mock('@/frontend/appShell/layout', () => ({
  isAcross: () => false,
  useFoldRegion: () => null,
  useWindowClass: () => 'compact',
}));
jest.mock('@/frontend/appShell/navigationShell/state', () => ({
  useOptionalNavigationShellLayout: () => ({ restingDockClearance: 64, restingDockHeight: 64 }),
}));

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

  it('enters selection with the pressed board id', () => {
    act(() => {
      renderer = create(<PaintingBoardList bottomInset={90} />);
    });
    const { items, getCard, selection } = renderer.root.findByType('Gallery' as never).props;
    expect(selection).toBeUndefined();
    const card = getCard(items[0]);
    expect(card.testID).toBe('painting-board-board-1');
    expect(card.selected).toBeUndefined();
    act(() => card.onSelect());
    expect(mockEnterEditing).toHaveBeenCalledTimes(1);
    expect(mockSelectIds).toHaveBeenCalledWith(['board-1']);
  });

  it('passes selected state and uses gallery order for sharing', () => {
    mockSelectionState = { isEditing: true, selectedIds: new Set(['board-1']) };
    act(() => {
      renderer = create(<PaintingBoardList bottomInset={90} />);
    });
    const { items, getCard, selection } = renderer.root.findByType('Gallery' as never).props;
    const card = getCard(items[0]);
    expect(card.selected).toBe(true);
    act(() => card.onPress());
    expect(mockToggleId).toHaveBeenCalledWith('board-1');
    act(() => selection.onConfirm());
    expect(mockShare).toHaveBeenCalledWith(['board-1']);
  });
});
