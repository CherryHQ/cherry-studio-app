import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PaintingImageSelection } from '../PaintingImageSelection';

let mockReportedHeaderHeight = 0;

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('react-native', () => {
  const { createElement } = jest.requireActual('react');
  return {
    FlatList: (props: object) => createElement('FlatList', props),
    Pressable: (props: object) => createElement('Pressable', props),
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
jest.mock('expo-linear-gradient', () => ({
  LinearGradient: (props: object) =>
    jest.requireActual('react').createElement('LinearGradient', props),
}));
jest.mock('uniwind', () => ({
  useResolveClassNames: () => ({ backgroundColor: 'rgba(255,255,255,0)' }),
}));
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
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
jest.mock('@/frontend/hooks/useLayoutWidth', () => ({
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

    const list = renderer.root.findByType('FlatList' as never);
    expect(list.props.contentInsetAdjustmentBehavior).toBe('never');
    expect(list.props.contentContainerStyle.paddingTop).toBe(47 + 56 + 12);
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
    expect(renderer.root.findAllByType('LinearGradient' as never)).toHaveLength(1);
  });
});
