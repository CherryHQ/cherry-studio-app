import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PaintingImageSelection } from '../PaintingImageSelection';

let mockReportedHeaderHeight = 0;

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@shopify/flash-list', () => ({
  FlashList: (props: {
    data: string[];
    renderItem: (info: { item: string; index: number }) => React.ReactElement;
  }) => {
    const { createElement, cloneElement } = jest.requireActual('react');
    return createElement(
      'FlashList',
      props,
      props.data.map((item, index) =>
        cloneElement(props.renderItem({ item, index }), { key: item }),
      ),
    );
  },
}));
jest.mock('react-native', () => {
  const { createElement } = jest.requireActual('react');
  return {
    StyleSheet: { absoluteFill: { bottom: 0, left: 0, position: 'absolute', right: 0, top: 0 } },
    View: (props: object) => createElement('View', props),
  };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 34, left: 0, right: 0, top: 47 }),
}));
jest.mock('expo-router', () => ({ usePreventRemove: jest.fn() }));
jest.mock('expo-router/react-navigation', () => ({
  useHeaderHeight: () => mockReportedHeaderHeight,
}));
jest.mock('../../../../../../packages/ui/src/layout/selection-footer', () => ({
  SelectionFooter: 'SelectionFooter',
}));
jest.mock('uniwind', () => ({
  useResolveClassNames: () => ({ backgroundColor: 'rgba(255,255,255,0)' }),
}));
jest.mock('../../../../../../packages/ui/src/components/button', () => ({
  get Button() {
    return jest.requireMock('@cherrystudio/ui/components').Button;
  },
}));
jest.mock('../../../../../../packages/ui/src/components/selection-indicator', () => ({
  get SelectionIndicator() {
    return jest.requireMock('@cherrystudio/ui/components').SelectionIndicator;
  },
}));
jest.mock('../../../../../../packages/ui/src/components/tactile-pressable', () => ({
  get TactilePressable() {
    return jest.requireMock('@cherrystudio/ui/components').TactilePressable;
  },
}));

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    ImageSelectionGrid: jest.requireActual('@cherrystudio/ui/components').ImageSelectionGrid,
    TactilePressable: 'TactilePressable',
    Button: (props: object) => createElement('Button', props),
    SelectionIndicator: (props: object) => createElement('SelectionIndicator', props),
  };
});
jest.mock('@/frontend/appShell/header', () => ({
  mainHeaderRowHeight: 56,
  RouteHeader: (props: object) => jest.requireActual('react').createElement('RouteHeader', props),
}));
jest.mock('@/frontend/appShell/navigation', () => ({
  resolveHeaderContentInset: (reported: number, fallback = 0) => reported || fallback,
  useFocusedBackPress: jest.fn(),
}));
jest.mock('@/frontend/components/FileEntryPreview', () => ({
  FileEntryPreview: (props: object) =>
    jest.requireActual('react').createElement('FileEntryPreview', props),
}));
jest.mock('@/frontend/components/Selection', () => ({
  orderedSelection: (selected: ReadonlySet<string>, order: readonly string[]) =>
    order.filter((id) => selected.has(id)),
  toggleSelection: (selected: ReadonlySet<string>, id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  },
}));
jest.mock('../../../../../../packages/ui/src/layout/use-layout-width', () => ({
  useLayoutWidth: () => ({ onLayout: jest.fn(), width: 390 }),
}));
jest.mock('@/frontend/hooks/useThemeColor', () => ({
  useThemeColor: () => '#ffffff',
}));

describe('PaintingImageSelection', () => {
  let renderer: ReactTestRenderer;

  beforeEach(() => {
    mockReportedHeaderHeight = 0;
  });

  afterEach(() => {
    act(() => renderer.unmount());
  });

  it('keeps header top clearance even when transparent native header reports zero height', () => {
    act(() => {
      renderer = create(
        <PaintingImageSelection
          fileIds={['img-1', 'img-2']}
          onClose={jest.fn()}
          onShare={jest.fn()}
        />,
      );
    });

    const list = renderer.root.findByType('FlashList' as never);
    expect(list.props.contentInsetAdjustmentBehavior).toBe('never');
    expect(list.props.contentContainerStyle.paddingTop).toBe(47 + 56 + 12);
  });

  it('keeps two equal columns and shares selected images in gallery order', () => {
    const onShare = jest.fn();
    act(() => {
      renderer = create(
        <PaintingImageSelection fileIds={['a', 'b', 'c']} onClose={jest.fn()} onShare={onShare} />,
      );
    });
    const list = renderer.root.findByType('FlashList' as never);
    expect(list.props.numColumns).toBe(2);
    const cells = renderer.root.findAllByType('TactilePressable' as never);
    expect(cells.map((cell) => cell.props.style.width)).toEqual([173, 173, 173]);
    act(() => cells[2].props.onPress());
    act(() => cells[0].props.onPress());
    expect(list.props.extraData).toEqual(new Set(['c', 'a']));
    expect(cells.map((cell) => cell.props.accessibilityState.checked)).toEqual([true, false, true]);
    act(() => renderer.root.findAllByType('Button' as never)[1].props.onPress());
    expect(onShare).toHaveBeenCalledWith(['a', 'c']);
  });

  it('aligns bottom controls with chat share footer pills', () => {
    act(() => {
      renderer = create(
        <PaintingImageSelection
          fileIds={['img-1', 'img-2']}
          onClose={jest.fn()}
          onShare={jest.fn()}
        />,
      );
    });

    const buttons = renderer.root.findAllByType('Button' as never);
    expect(buttons).toHaveLength(2);
    expect(buttons[0].props).toMatchObject({ shape: 'pill', size: 'footer', variant: 'tonal' });
    expect(buttons[1].props).toMatchObject({ disabled: true, shape: 'pill', size: 'footer' });
    expect(renderer.root.findAllByType('SelectionFooter' as never)).toHaveLength(1);
  });
});
