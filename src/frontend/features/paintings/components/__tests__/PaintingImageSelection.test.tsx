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
    Platform: { OS: 'ios' },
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
jest.mock('@test/cherry-ui/selection-footer', () => ({
  SelectionFooter: 'SelectionFooter',
}));
jest.mock('uniwind', () => ({
  useResolveClassNames: () => ({ backgroundColor: 'rgba(255,255,255,0)' }),
}));
jest.mock('@test/cherry-ui/button', () => jest.requireActual('@test/cherry-ui').forward('Button'));
jest.mock('@test/cherry-ui/selection-indicator', () =>
  jest.requireActual('@test/cherry-ui').forward('SelectionIndicator'),
);
jest.mock('@test/cherry-ui/tactile-pressable', () =>
  jest.requireActual('@test/cherry-ui').forward('TactilePressable'),
);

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
  RouteHeader: (props: object) => jest.requireActual('react').createElement('RouteHeader', props),
}));
jest.mock('@/frontend/appShell/navigation', () => ({
  useFocusedBackPress: jest.fn(),
}));
jest.mock('@/frontend/components/FileEntryPreview', () => ({
  FileEntryPreview: (props: object) =>
    jest.requireActual('react').createElement('FileEntryPreview', props),
}));
jest.mock('@/frontend/components/Selection', () =>
  jest.requireActual('@/frontend/components/Selection/selection'),
);
jest.mock('@test/cherry-ui/use-layout-width', () => ({
  useLayoutWidth: () => ({ onLayout: jest.fn(), width: 390 }),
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
    act(() => renderer.root.findByProps({ children: 'common.share' }).props.onPress());
    expect(onShare).toHaveBeenCalledWith(['a', 'c']);
  });

  it('selects all distinct images and disables sharing again after clearing the selection', () => {
    const onShare = jest.fn();
    act(() => {
      renderer = create(
        <PaintingImageSelection fileIds={['a', 'b', 'a']} onClose={jest.fn()} onShare={onShare} />,
      );
    });

    const action = (label: string) => renderer.root.findByProps({ children: label });
    expect(action('common.share').props.disabled).toBe(true);
    act(() => action('common.selection.selectAll').props.onPress());
    expect(action('common.share').props.disabled).toBe(false);
    act(() => action('common.share').props.onPress());
    expect(onShare).toHaveBeenCalledWith(['a', 'b']);
    act(() => action('common.selection.deselectAll').props.onPress());
    expect(action('common.share').props.disabled).toBe(true);
  });
});
