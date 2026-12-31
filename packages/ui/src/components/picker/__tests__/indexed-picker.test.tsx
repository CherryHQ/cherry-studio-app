import { InsideBottomSheetContext } from '@ui/components/bottom-sheet/sheet-presentation-context';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { IndexedPicker } from '../indexed-picker';

const mockScrollToIndex = jest.fn();

jest.mock('@legendapp/list/react-native', () => {
  const { useImperativeHandle } = jest.requireActual<typeof import('react')>('react');
  const { View: MockView } = jest.requireActual('react-native');
  return {
    LegendList: ({
      data,
      ref,
      renderItem,
    }: {
      data: readonly string[];
      ref: React.Ref<unknown>;
      renderItem: (info: { item: string; index: number }) => ReactNode;
    }) => {
      useImperativeHandle(
        ref,
        () => ({
          getState: () => ({ isAtEnd: false }),
          scrollToIndex: mockScrollToIndex,
        }),
        [],
      );
      return data.map((item, index) => (
        <MockView key={item}>{renderItem({ index, item })}</MockView>
      ));
    },
  };
});

jest.mock('@ui/components/progressive-blur', () => {
  const { View: MockView } = jest.requireActual('react-native');
  return {
    ProgressiveBlur: {
      Scope: ({ children }: { children: ReactNode }) => children,
      Target: MockView,
    },
  };
});

jest.mock('@ui/components/index-rail', () => ({
  IndexRail: Object.assign(() => null, { width: 48 }),
}));

jest.mock('@ui/components/selection-indicator', () => ({
  SelectionIndicator: () => null,
}));

jest.mock('@ui/utils/cn', () => ({
  cn: (...values: unknown[]) => values.filter(Boolean).join(' '),
}));

describe('IndexedPicker', () => {
  let renderer: ReactTestRenderer | undefined;
  const rows = ['row-0', 'row-1', 'row-2', 'row-3', 'row-4', 'row-5'];

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0);
      return 1;
    });
    jest.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => {});
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.restoreAllMocks();
  });

  function renderPicker(props: { isOpen: boolean; selectedIndex: number }) {
    const element = (
      <IndexedPicker
        bottomInset={0}
        data={rows}
        density="default"
        empty={<View />}
        isOpen={props.isOpen}
        keyExtractor={(item) => item}
        rail={{
          accessibilityHint: 'Jump',
          accessibilityLabel: 'Index',
          accessibilityValueText: (anchor) => anchor.label,
          anchorIndexByListIndex: rows.map(() => 0),
          anchors: [{ key: 'a', label: 'A', listIndex: 0 }],
          itemCount: rows.length,
          renderIcon: () => null,
        }}
        renderItem={({ item }) => <Text>{item}</Text>}
        selectedIndex={props.selectedIndex}
      />
    );
    act(() => {
      if (renderer) renderer.update(element);
      else renderer = create(element);
    });
  }

  test('marks initial positioning settled for top-3 selections so later changes while open do not jump', () => {
    renderPicker({ isOpen: true, selectedIndex: 0 });
    expect(mockScrollToIndex).not.toHaveBeenCalled();

    // User manually scrolls down and selects a deeper item while the sheet stays open.
    renderPicker({ isOpen: true, selectedIndex: 5 });
    expect(mockScrollToIndex).not.toHaveBeenCalled();

    // Reopening with a deep selection scrolls to it once.
    renderPicker({ isOpen: false, selectedIndex: 5 });
    renderPicker({ isOpen: true, selectedIndex: 5 });
    expect(mockScrollToIndex).toHaveBeenCalledTimes(1);
    expect(mockScrollToIndex).toHaveBeenCalledWith({
      animated: false,
      index: 5,
      viewPosition: 0.35,
    });
  });

  test('waits for an async selection to appear when initially -1', () => {
    renderPicker({ isOpen: true, selectedIndex: -1 });
    expect(mockScrollToIndex).not.toHaveBeenCalled();

    renderPicker({ isOpen: true, selectedIndex: 4 });
    expect(mockScrollToIndex).toHaveBeenCalledTimes(1);
    expect(mockScrollToIndex).toHaveBeenCalledWith({
      animated: false,
      index: 4,
      viewPosition: 0.35,
    });
  });

  test('paints the enclosing page or bottom sheet surface inside ProgressiveBlur.Target', () => {
    renderPicker({ isOpen: true, selectedIndex: 0 });
    const pageTarget = renderer!.root.find(
      (node) => node.type === View && node.props.className === 'bg-background',
    );
    expect(pageTarget).toBeDefined();
    expect(
      pageTarget.findAll((node) => node.props.className === 'absolute inset-0 dark:bg-secondary'),
    ).toHaveLength(0);

    act(() => {
      renderer!.update(
        <InsideBottomSheetContext value={true}>
          <IndexedPicker
            bottomInset={0}
            data={rows}
            density="default"
            empty={<View />}
            isOpen
            keyExtractor={(item) => item}
            rail={{
              accessibilityHint: 'Jump',
              accessibilityLabel: 'Index',
              accessibilityValueText: (anchor) => anchor.label,
              anchorIndexByListIndex: rows.map(() => 0),
              anchors: [{ key: 'a', label: 'A', listIndex: 0 }],
              itemCount: rows.length,
              renderIcon: () => null,
            }}
            renderItem={({ item }) => <Text>{item}</Text>}
            selectedIndex={0}
          />
        </InsideBottomSheetContext>,
      );
    });

    const sheetTarget = renderer!.root.find(
      (node) => node.type === View && node.props.className === 'bg-background dark:bg-popover',
    );
    expect(sheetTarget).toBeDefined();
    expect(
      sheetTarget.findAll(
        (node) =>
          node.type === View &&
          node.props.className === 'absolute inset-0 dark:bg-secondary' &&
          node.props.pointerEvents === 'none',
      ),
    ).toHaveLength(1);
  });
});
