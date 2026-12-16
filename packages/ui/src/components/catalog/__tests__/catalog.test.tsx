import type { ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { layoutSpacing } from '../../../layout/spacing';
import { Catalog } from '../catalog';

let mockPlatformOS: 'ios' | 'android' = 'ios';
let mockWide = false;
const mockEntries = [{ key: 'first' }, { key: 'second' }];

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
  useSafeAreaInsets: () => ({ bottom: 34, left: 0, right: 0, top: 59 }),
}));

jest.mock('uniwind', () => ({
  useResolveClassNames: (className: string) =>
    className === 'pt-2' ? { paddingTop: 8 } : { flex: 1 },
}));

jest.mock('../../../layout/reading-frame', () => ({
  useReadingWidthConstrained: () => mockWide,
}));

jest.mock('@legendapp/list/react-native', () => {
  const { Fragment, createElement } = jest.requireActual<typeof import('react')>('react');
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
          : data.map((item, index) =>
              createElement(Fragment, { key: index }, renderItem({ index, item })),
            ),
      ),
  };
});

describe('Catalog', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockPlatformOS = 'ios';
    mockWide = false;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('keeps Catalog.Browse and Catalog.List header spacing aligned and avoids duplicate iOS bottom insets', () => {
    mockWide = true;
    act(() => {
      renderer = create(
        <>
          <Catalog.Browse
            bottomClearance={68}
            contentInsetAdjustmentBehavior="automatic"
            header={
              <Catalog.Controls>
                <View />
              </Catalog.Controls>
            }
          >
            <View />
          </Catalog.Browse>
          <Catalog.List
            bottomClearance={68}
            contentInsetAdjustmentBehavior="automatic"
            empty={<Text>Empty</Text>}
            entries={mockEntries}
            header={
              <Catalog.Controls>
                <View />
              </Catalog.Controls>
            }
            renderEntry={(entry) => <Text>{entry.key}</Text>}
          />
        </>,
      );
    });

    const browse = renderer!.root.findByType(ScrollView);
    const list = renderer!.root.findByType('LegendList' as never);

    expect(browse.props.alwaysBounceVertical).toBe(false);
    expect(browse.props.showsVerticalScrollIndicator).toBe(false);
    expect(browse.props.contentContainerClassName).toBe('gap-4 pt-2');
    expect(browse.props.contentContainerStyle).toEqual({
      paddingBottom: 68 + layoutSpacing.listBottomPadding,
    });

    expect(list.props.alwaysBounceVertical).toBe(false);
    expect(list.props.contentContainerStyle).toEqual({
      paddingTop: 8,
      paddingBottom: 68 + layoutSpacing.listBottomPadding,
    });
  });

  it('forwards alwaysBounceVertical toggles and includes Android bottom inset under never/android', () => {
    mockPlatformOS = 'android';
    act(() => {
      renderer = create(
        <Catalog.List
          alwaysBounceVertical
          bottomClearance={68}
          contentInsetAdjustmentBehavior="never"
          empty={<Text>Empty</Text>}
          entries={mockEntries}
          renderEntry={(entry) => <Text>{entry.key}</Text>}
        />,
      );
    });

    const list = renderer!.root.findByType('LegendList' as never);
    expect(list.props.alwaysBounceVertical).toBe(true);
    expect(list.props.contentContainerStyle.paddingBottom).toBe(
      34 + 68 + layoutSpacing.listBottomPadding,
    );
  });
});
