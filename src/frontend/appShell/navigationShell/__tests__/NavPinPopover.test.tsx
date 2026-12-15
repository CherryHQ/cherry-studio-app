import { NavigationDock } from '@cherrystudio/ui/components';
import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { NavigationPinTabId } from '@/shared/data/preference/preferenceSchema';

import { NavPinPopover } from '../NavPinPopover';
import type { NavPinPopoverState } from '../state';

const mockClosePinPopover = jest.fn();
const mockPinTabToDock = jest.fn();
const mockReorderMiddleTab = jest.fn();
const mockUnpinTabFromDock = jest.fn();
let mockPinnedTabs: NavigationPinTabId[];
let mockPopover: NavPinPopoverState | null = { id: 'drawings', source: 'more', x: 100, y: 200 };
const mockUseThemeColor = jest.fn(() => ['#111111', '#666666']);

jest.mock('@cherrystudio/app-icons/icons/chevron-left', () => 'ChevronLeftIcon');
jest.mock('@cherrystudio/app-icons/icons/chevron-right', () => 'ChevronRightIcon');
jest.mock('@cherrystudio/app-icons/icons/pin', () => 'PinIcon');
jest.mock('@cherrystudio/app-icons/icons/pin-off', () => 'PinOffIcon');

jest.mock('@test/cherry-ui/surface', () => ({
  Surface: ({ children }: { children?: ReactNode }) => children,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('uniwind', () => ({
  useCSSVariable: () => mockUseThemeColor(),
}));

jest.mock('../state', () => ({
  useNavigationShell: () => ({ pinnedTabs: mockPinnedTabs }),
  useNavigationShellActions: () => ({
    closePinPopover: mockClosePinPopover,
    pinTabToDock: mockPinTabToDock,
    reorderMiddleTab: mockReorderMiddleTab,
    unpinTabFromDock: mockUnpinTabFromDock,
  }),
  useNavigationShellInteraction: () => ({
    popover: mockPopover,
  }),
}));

test('skips popover hooks when closed', () => {
  mockPopover = null;
  let renderer: ReactTestRenderer | undefined;
  act(() => {
    renderer = create(<NavPinPopover />);
  });

  expect(renderer!.toJSON()).toBeNull();
  expect(mockUseThemeColor).not.toHaveBeenCalled();
  act(() => renderer?.unmount());
});

describe('NavPinPopover opened from More', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockPopover = { id: 'drawings', source: 'more', x: 100, y: 200 };
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.clearAllMocks();
  });

  function renderPinButton(pinnedTabs: NavigationPinTabId[]) {
    mockPinnedTabs = pinnedTabs;
    act(() => {
      renderer = create(<NavPinPopover />);
    });
    return renderer!.root.findByProps({ testID: 'nav-popover-pin-drawings' });
  }

  test('pins the tab before closing', () => {
    const button = renderPinButton(['agents']);
    expect(renderer!.root.findByType(NavigationDock.Menu).props.pin.muted).toBe(false);

    act(() => button.props.onPress());
    expect(mockPinTabToDock).toHaveBeenCalledWith('drawings');
    expect(mockClosePinPopover).toHaveBeenCalledTimes(1);
    expect(mockPinTabToDock.mock.invocationCallOrder[0]).toBeLessThan(
      mockClosePinPopover.mock.invocationCallOrder[0]!,
    );
  });

  test('marks the pin action as muted when the dock is full', () => {
    renderPinButton(['agents', 'files', 'plugins']);
    expect(renderer!.root.findByType(NavigationDock.Menu).props.pin.muted).toBe(true);
  });
});

describe('NavPinPopover opened from Dock', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.clearAllMocks();
  });

  function renderDockPopover(pinnedTabs: NavigationPinTabId[], id: NavigationPinTabId) {
    mockPinnedTabs = pinnedTabs;
    mockPopover = { id, source: 'dock', x: 160, y: 740 };
    act(() => {
      renderer = create(<NavPinPopover />);
    });
    return renderer!;
  }

  test('renders nothing when the required agents tab is the only middle tab', () => {
    const tree = renderDockPopover(['agents'], 'agents');

    expect(tree.root.findAllByProps({ testID: 'nav-pin-popover' })).toHaveLength(0);
    expect(tree.root.findAllByProps({ testID: 'nav-pin-popover-backdrop' })).toHaveLength(0);
    expect(tree.root.findAllByProps({ testID: 'nav-popover-unpin-agents' })).toHaveLength(0);
  });

  test('hides unpin while keeping move-right when agents is first of multiple middle tabs', () => {
    const tree = renderDockPopover(['agents', 'drawings'], 'agents');

    expect(tree.root.findByProps({ testID: 'nav-popover-move-right-agents' })).toBeTruthy();
    expect(tree.root.findAllByProps({ testID: 'nav-popover-move-left-agents' })).toHaveLength(0);
    expect(tree.root.findAllByProps({ testID: 'nav-popover-unpin-agents' })).toHaveLength(0);
  });

  test('hides unpin while keeping move-left when agents is not first', () => {
    const tree = renderDockPopover(['drawings', 'agents'], 'agents');

    expect(tree.root.findByProps({ testID: 'nav-popover-move-left-agents' })).toBeTruthy();
    expect(tree.root.findAllByProps({ testID: 'nav-popover-move-right-agents' })).toHaveLength(0);
    expect(tree.root.findAllByProps({ testID: 'nav-popover-unpin-agents' })).toHaveLength(0);
  });

  test.each([
    ['left', 0],
    ['right', 2],
  ] as const)('moves the middle agents tab %s without offering unpin', (direction, index) => {
    const tree = renderDockPopover(['drawings', 'agents', 'files'], 'agents');
    expect(tree.root.findAllByProps({ testID: 'nav-popover-unpin-agents' })).toHaveLength(0);
    const move = tree.root.findByProps({ testID: `nav-popover-move-${direction}-agents` });
    act(() => move.props.onPress());
    expect(mockReorderMiddleTab).toHaveBeenCalledWith('agents', index);
    expect(mockClosePinPopover).toHaveBeenCalledTimes(1);
  });

  test('offers move and unpin for removable tabs and unpins before closing', () => {
    const tree = renderDockPopover(['agents', 'drawings'], 'drawings');

    expect(tree.root.findByProps({ testID: 'nav-popover-move-left-drawings' })).toBeDefined();
    const unpinButton = tree.root.findByProps({ testID: 'nav-popover-unpin-drawings' });
    act(() => unpinButton.props.onPress());
    expect(mockUnpinTabFromDock).toHaveBeenCalledWith('drawings');
    expect(mockClosePinPopover).toHaveBeenCalledTimes(1);
    expect(mockUnpinTabFromDock.mock.invocationCallOrder[0]).toBeLessThan(
      mockClosePinPopover.mock.invocationCallOrder[0]!,
    );
  });

  test('derives move index from normalized pinned tabs even when input omits agents', () => {
    const tree = renderDockPopover(['drawings'], 'drawings');

    const moveLeft = tree.root.findByProps({ testID: 'nav-popover-move-left-drawings' });
    act(() => moveLeft.props.onPress());
    expect(mockReorderMiddleTab).toHaveBeenCalledWith('drawings', 0);
  });
});
