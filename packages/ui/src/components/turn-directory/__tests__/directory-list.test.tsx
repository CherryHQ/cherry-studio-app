import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { pressSurface } from '../../../utils/press-surface';
import { DirectoryList } from '../directory-list';

const resolvedClassNames: string[] = [];

jest.mock('uniwind', () => ({
  useResolveClassNames: (className: string) => {
    resolvedClassNames.push(className);
    return { padding: 6 };
  },
}));

jest.mock('@legendapp/list/react-native', () => {
  const { Fragment, createElement } = jest.requireActual<typeof import('react')>('react');
  return {
    LegendList: ({
      data,
      extraData,
      renderItem,
      ...rest
    }: {
      data: unknown[];
      extraData: unknown;
      renderItem: (info: { extraData: unknown; index: number; item: unknown }) => ReactNode;
    }) =>
      createElement(
        'LegendList',
        rest,
        data.map((item, index) =>
          createElement(Fragment, { key: index }, renderItem({ extraData, index, item })),
        ),
      ),
  };
});

describe('DirectoryList concentric panel press geometry', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    resolvedClassNames.length = 0;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('uses symmetric 6px container padding and keeps scrollbar clearance inside the rounded-xl row', () => {
    act(() => {
      renderer = create(
        <DirectoryList
          hasNextPage={false}
          isFetchNextPageError={false}
          isFetchingNextPage={false}
          labels={{
            loadingLabel: 'Loading',
            moreLabel: 'More',
            noText: 'No text',
            retryLabel: 'Retry',
            rowLabel: (number, preview) => `${number}: ${preview}`,
          }}
          listKey="turns"
          loadMore={jest.fn()}
          numbersFromLatest={false}
          onSelect={jest.fn()}
          rows={[{ id: 't1', preview: 'First turn' }]}
        />,
      );
    });

    expect(resolvedClassNames).toContain(pressSurface.panel.containerPaddingClassName);

    const list = renderer!.root.findByType('LegendList' as never);
    expect(list.props.style).toMatchObject({ height: 56, maxHeight: 300 });

    const row = renderer!.root.find(
      (node) =>
        node.props?.accessibilityLabel === '1: First turn' &&
        typeof node.props?.className === 'string',
    );
    const rowClasses = String(row.props.className).split(/\s+/);
    expect(rowClasses).toContain('rounded-xl');
    expect(rowClasses).toContain('border-continuous');
    expect(rowClasses).toContain('pr-4');
    expect(rowClasses).toContain('pl-2.5');
    expect(rowClasses).toContain('active:bg-secondary');
  });
});
