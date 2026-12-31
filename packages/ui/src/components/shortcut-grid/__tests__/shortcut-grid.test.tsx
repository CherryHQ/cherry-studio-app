import type { ReactNode } from 'react';
import { ScrollView } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { resolveShortcutGridColumns, ShortcutGrid } from '..';

jest.mock('react-native', () => {
  const actual = jest.requireActual('react-native');
  return Object.defineProperty(Object.create(actual), 'useWindowDimensions', {
    value: () => ({ fontScale: 1, height: 844, scale: 3, width: 390 }),
  });
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }),
}));
jest.mock('react-native-gesture-handler', () => ({ GestureDetector: 'GestureDetector' }));
jest.mock('@ui/components/navigation-dock/drag-handle', () => ({
  DockDragHandle: ({ children }: { children?: ReactNode }) => children,
}));
jest.mock('@ui/components/typography', () => ({
  Typography: { Body: 'TypographyBody' },
}));

describe('ShortcutGrid', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('resolves 2 or 3 columns from measured host width, max column cap, and font scale', () => {
    expect(
      resolveShortcutGridColumns({
        containerWidth: 430,
        fontScale: 1,
        horizontalPadding: 32,
        wide: false,
      }),
    ).toBe(2);

    expect(
      resolveShortcutGridColumns({
        containerWidth: 844,
        fontScale: 1,
        horizontalPadding: 120,
        wide: false,
      }),
    ).toBe(3);

    expect(
      resolveShortcutGridColumns({
        containerWidth: 700,
        fontScale: 1,
        horizontalPadding: 32,
        maxColumns: 2,
        wide: true,
      }),
    ).toBe(2);

    // Tablet Split View or iPad with docked sidebar narrows the measured host width below 3-col threshold.
    expect(
      resolveShortcutGridColumns({
        containerWidth: 520,
        fontScale: 1,
        horizontalPadding: 32,
        wide: true,
      }),
    ).toBe(2);

    // Large Dynamic Type falls back to 2 columns so module labels stay readable.
    expect(
      resolveShortcutGridColumns({
        containerWidth: 760,
        fontScale: 1.5,
        horizontalPadding: 32,
        wide: true,
      }),
    ).toBe(2);

    // Falls back to the wide posture hint before the first layout measurement arrives.
    expect(
      resolveShortcutGridColumns({
        containerWidth: 0,
        fontScale: 1,
        horizontalPadding: 32,
        wide: true,
      }),
    ).toBe(3);
  });

  test('owns host measurement, trailing clearance, and Reduce Motion-safe tile press opacity', () => {
    act(() => {
      renderer = create(
        <ShortcutGrid
          bottomClearance={0}
          hint="Hint"
          maxColumns={3}
          scrollEnabled
          scrollHandlers={{}}
          trailingClearance={64}
          wide={false}
        >
          <ShortcutGrid.Tile gesture={{} as never} icon={null} label="Skills" onPress={jest.fn()} />
          <ShortcutGrid.Tile
            gesture={{} as never}
            icon={null}
            label="Drawings"
            onPress={jest.fn()}
          />
          <ShortcutGrid.Tile gesture={{} as never} icon={null} label="Files" onPress={jest.fn()} />
        </ShortcutGrid>,
      );
    });

    const scrollView = renderer!.root.findByType(ScrollView);
    expect(scrollView.props.contentContainerStyle.paddingRight).toBe(80);
    expect(scrollView.findByProps({ gap: 'group' }).props.columns).toBe(2);

    const tilePressable = renderer!.root.findByProps({ accessibilityLabel: 'Skills' });
    expect(tilePressable.props.className).toContain('active:opacity-80');
    expect(tilePressable.props.className).not.toContain('active:scale-');

    // Measuring a wide host (> 560pt content width after padding) switches ColumnGrid from 2 to 3 columns.
    act(() => {
      scrollView.props.onLayout({ nativeEvent: { layout: { width: 720 } } });
    });
    const gridAfterLayout = scrollView.findByProps({ gap: 'group' });
    expect(gridAfterLayout.props.columns).toBe(3);
  });
});
