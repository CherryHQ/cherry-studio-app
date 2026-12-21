import { memo, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { layoutSpacing } from '../../../layout/spacing';
import { ArchiveList } from '../archive-list';

let mockPlatformOS: 'ios' | 'android' = 'ios';
let mockBottomInset = 34;

jest.mock('react-native', () => {
  const actual = jest.requireActual('react-native');
  return Object.defineProperty(Object.create(actual), 'Platform', {
    value: Object.defineProperties(Object.create(actual.Platform), {
      OS: { get: () => mockPlatformOS },
      select: {
        value: <T,>(spec: Partial<Record<'ios' | 'android' | 'default', T>>) =>
          spec[mockPlatformOS] ?? spec.default,
      },
    }),
  });
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: mockBottomInset, left: 10, right: 12, top: 47 }),
}));

jest.mock('@legendapp/list/react-native', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return {
    LegendList: ({
      ListEmptyComponent,
      ListHeaderComponent,
      data,
      renderItem,
      ...rest
    }: {
      ListEmptyComponent?: ReactNode;
      ListHeaderComponent?: ReactNode;
      data: unknown[];
      renderItem: (info: { index: number; item: unknown }) => ReactNode;
    }) =>
      createElement(
        'LegendList',
        rest,
        ListHeaderComponent,
        data.length === 0
          ? ListEmptyComponent
          : data.map((item, index) => renderItem({ index, item })),
      ),
  };
});

describe('ArchiveList', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockPlatformOS = 'ios';
    mockBottomInset = 34;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('avoids flexGrow and duplicate iOS bottom safe area while preserving pull-to-refresh bounce', () => {
    act(() => {
      renderer = create(
        <ArchiveList
          data={[]}
          ListEmptyComponent={<Text>Empty</Text>}
          notice="Retention notice"
          onRefresh={jest.fn()}
          refreshing={false}
          renderItem={() => <View />}
          topInset={98}
        />,
      );
    });

    const list = renderer!.root.findByType('LegendList' as never);
    expect(list.props.alwaysBounceVertical).toBeUndefined();
    expect(list.props.showsVerticalScrollIndicator).toBe(false);
    expect(list.props.contentInsetAdjustmentBehavior).toBe('automatic');
    expect(list.props.contentContainerStyle).toEqual({
      paddingHorizontal: layoutSpacing.pageGutter,
      paddingBottom: layoutSpacing.listBottomPadding,
    });
    expect(list.props.contentContainerStyle.flexGrow).toBeUndefined();

    mockPlatformOS = 'android';
    act(() => {
      renderer!.update(
        <ArchiveList
          data={[]}
          ListEmptyComponent={<Text>Empty</Text>}
          notice="Retention notice"
          renderItem={() => <View />}
          topInset={0}
        />,
      );
    });
    const androidList = renderer!.root.findByType('LegendList' as never);
    expect(androidList.props.contentContainerStyle.paddingBottom).toBe(
      mockBottomInset + layoutSpacing.listBottomPadding,
    );
  });

  it('centers ListEmptyComponent in the remaining viewport height without creating overflow', () => {
    act(() => {
      renderer = create(
        <ArchiveList
          data={[]}
          ListEmptyComponent={<Text testID="empty-marker">Empty</Text>}
          notice="Retention notice"
          renderItem={() => <View />}
          topInset={98}
        />,
      );
    });

    const rootView = renderer!.root.findAllByType(View)[0]!;
    const headerView = renderer!.root
      .findAllByType(View)
      .find((node) => typeof node.props.onLayout === 'function' && node !== rootView)!;

    act(() => {
      rootView.props.onLayout({ nativeEvent: { layout: { height: 844 } } });
      headerView.props.onLayout({ nativeEvent: { layout: { height: 120 } } });
    });

    const emptyWrapper = renderer!.root.findByProps({ testID: 'empty-marker' }).parent!;
    // 844 - topInset(98) - automaticBottomInset(34) - header(120) - paddingBottom(24) = 568
    expect(emptyWrapper.props.style).toEqual({
      minHeight: 844 - 98 - 34 - 120 - layoutSpacing.listBottomPadding,
    });
  });

  it('supports React.memo components passed as ListEmptyComponent', () => {
    const MemoEmpty = memo(function MemoEmpty() {
      return <Text testID="memo-empty">Memo Empty</Text>;
    });

    act(() => {
      renderer = create(
        <ArchiveList
          data={[]}
          ListEmptyComponent={MemoEmpty}
          notice="Retention notice"
          renderItem={() => <View />}
        />,
      );
    });

    expect(renderer!.root.findByProps({ testID: 'memo-empty' }).props.children).toBe('Memo Empty');
  });
});
