import type { ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-screens/experimental';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { Catalog } from '..';
import { layoutSpacing } from '../../../layout/spacing';
import { supportsLiquidGlass } from '../../../materials/glass-capability';
import { CompactRow } from '../compact-row';
import { IdentityList } from '../identity-list';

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

jest.mock('react-native-screens/experimental', () => ({ SafeAreaView: 'ScreenSafeAreaView' }));

jest.mock('../../../materials/glass-capability', () => ({
  supportsLiquidGlass: jest.fn(() => false),
}));

jest.mock('uniwind', () => ({
  useResolveClassNames: (className: string) =>
    className === 'pt-2' ? { paddingTop: 8 } : { flex: 1 },
  withUniwind: (component: unknown) => component,
}));

jest.mock('../../image', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return {
    Image: (props: object) => createElement('CatalogMarkImage', props),
  };
});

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
    jest.mocked(supportsLiquidGlass).mockReturnValue(false);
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

  it.each([
    { glass: true, wide: false, inset: true },
    { glass: true, wide: true, inset: false },
    { glass: false, wide: false, inset: false },
  ])(
    'reserves the top inset for fixed tabs only under a transparent header (glass=$glass, wide=$wide)',
    ({ glass, wide, inset }) => {
      mockWide = wide;
      jest.mocked(supportsLiquidGlass).mockReturnValue(glass);
      act(() => {
        renderer = create(
          <IdentityList.Controls>
            <View testID="tabs" />
          </IdentityList.Controls>,
        );
      });

      const areas = renderer!.root.findAllByType(SafeAreaView);
      expect(areas).toHaveLength(inset ? 1 : 0);
      expect((areas[0] ?? renderer!.root).findByProps({ testID: 'tabs' })).toBeDefined();
      if (inset) {
        expect(areas[0].props.edges).toEqual({ top: true });
        expect(areas[0].props.style.flex).toBe(0);
      }
    },
  );

  it('uses concentric rounded press surfaces on IdentityList.Row and CompactRow selection rows', () => {
    const Icon = () => null;
    act(() => {
      renderer = create(
        <>
          <IdentityList.Slice first last>
            <IdentityList.Row
              accessibilityLabel="Assistant"
              action={{ icon: Icon, label: 'Edit', onPress: jest.fn() }}
              avatar={<View />}
              layout="split"
              onPress={jest.fn()}
              testID="split-row"
              title="Assistant"
            />
            <IdentityList.Row
              accessibilityLabel="Researcher"
              action={{ icon: Icon, label: 'Edit', onPress: jest.fn() }}
              avatar={<View />}
              layout="sortable"
              onPress={jest.fn()}
              testID="sortable-row"
              title="Researcher"
            />
          </IdentityList.Slice>
          <CompactRow
            accessibilityLabel="Model A"
            avatar={<View />}
            label="Model A"
            selection={{
              isSelected: false,
              onToggle: jest.fn(),
              recyclingKey: 'model-a',
            }}
          />
        </>,
      );
    });

    const splitPressable = renderer!.root.find(
      (node) => node.props?.testID === 'split-row' && typeof node.props?.children === 'function',
    );
    expect(splitPressable.props.className).toContain('py-0.5 pl-1.5');
    const splitPressed = splitPressable.props.children({ pressed: true });
    expect(splitPressed.props.className).toContain('rounded-lg');
    expect(splitPressed.props.className).toContain('border-continuous');
    expect(splitPressed.props.className).toContain('bg-foreground/5');

    const sortablePressable = renderer!.root.find(
      (node) => node.props?.testID === 'sortable-row' && typeof node.props?.children === 'function',
    );
    expect(sortablePressable.props.className).toContain('px-1.5 py-0.5');
    const sortablePressed = sortablePressable.props.children({ pressed: true });
    expect(sortablePressed.props.className).toContain('rounded-lg');
    expect(sortablePressed.props.className).toContain('border-continuous');
    expect(sortablePressed.props.className).toContain('bg-foreground/5');

    const compactPressable = renderer!.root.find(
      (node) =>
        node.props?.accessibilityLabel === 'Model A' && typeof node.props?.children === 'function',
    );
    expect(compactPressable.props.className).toContain('px-2 py-0.5');
    const compactPressed = compactPressable.props.children({ pressed: true });
    expect(compactPressed.props.className).toContain('rounded-xl');
    expect(compactPressed.props.className).toContain('border-continuous');
    expect(compactPressed.props.className).toContain('bg-foreground/5');
  });

  it('renders two-tier CompactRow with middle-ellipsized identifier and non-nested trailing control', () => {
    const onPress = jest.fn();
    act(() => {
      renderer = create(
        <CompactRow
          accessibilityLabel="DeepSeek R1, deepseek/deepseek-r1:free"
          avatar={<View />}
          identifier="deepseek/deepseek-r1:free"
          label="DeepSeek R1"
          onPress={onPress}
          struck
        >
          <View accessibilityRole="button" testID="trailing-endpoint" />
        </CompactRow>,
      );
    });

    const texts = renderer!.root.findAllByType(Text);
    const labelText = texts.find((node) => node.props.children === 'DeepSeek R1');
    const idText = texts.find((node) => node.props.children === 'deepseek/deepseek-r1:free');
    expect(labelText?.props.ellipsizeMode).toBe('middle');
    expect(labelText?.props.className).toContain('line-through');
    expect(idText?.props.ellipsizeMode).toBe('middle');
    expect(idText?.props.className).toContain('font-mono');
    expect(idText?.props.className).not.toContain('line-through');

    const primaryButton = renderer!.root.findByProps({
      accessibilityLabel: 'DeepSeek R1, deepseek/deepseek-r1:free',
      accessibilityRole: 'button',
    });
    expect(primaryButton.findAllByProps({ testID: 'trailing-endpoint' })).toHaveLength(0);
    act(() => primaryButton.props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('renders Catalog.Mark image over fallback icon and falls back cleanly when image load fails', () => {
    const FallbackIcon = (props: { className?: string }) => (
      <Text testID="mark-fallback">{props.className}</Text>
    );
    act(() => {
      renderer = create(
        <Catalog.Mark
          icon={FallbackIcon}
          imageUri="https://github.com/anthropics.png?size=96"
          size="large"
        />,
      );
    });

    expect(renderer!.root.findByProps({ testID: 'mark-fallback' }).props.children).toContain(
      'size-8',
    );
    const image = renderer!.root.find(
      (node) => node.props?.source?.uri === 'https://github.com/anthropics.png?size=96',
    );
    expect(image.props.cachePolicy).toBe('memory-disk');
    expect(image.props.recyclingKey).toBe('https://github.com/anthropics.png?size=96');

    act(() => image.props.onError());
    expect(
      renderer!.root.findAll(
        (node) => node.props?.source?.uri === 'https://github.com/anthropics.png?size=96',
      ),
    ).toHaveLength(0);
    expect(renderer!.root.findByProps({ testID: 'mark-fallback' })).toBeDefined();
  });

  it('renders Catalog.FilterBar items and forwards selection changes', () => {
    const onValueChange = jest.fn();
    act(() => {
      renderer = create(
        <Catalog.FilterBar
          accessibilityLabel="Categories"
          items={[
            { label: 'All', testID: 'cat-all', value: '' },
            { label: 'Design', testID: 'cat-design', value: 'Design' },
          ]}
          leading={<Text testID="source-trigger">CherryIN</Text>}
          onValueChange={onValueChange}
          value=""
        />,
      );
    });

    expect(renderer!.root.findByProps({ testID: 'source-trigger' })).toBeDefined();
    const designChip = renderer!.root.find(
      (node) => node.props?.testID === 'cat-design' && typeof node.props?.onPress === 'function',
    );
    act(() => designChip.props.onPress());
    expect(onValueChange).toHaveBeenCalledWith('Design');
  });
});
