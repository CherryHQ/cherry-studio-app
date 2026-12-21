import { StyleSheet, Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { EdgeScrim } from '../../materials/edge-scrim';
import { SelectionExcerpt } from '../selection-excerpt';
jest.mock('../../materials/edge-scrim', () => ({ EdgeScrim: () => null }));
jest.mock('../../utils/use-theme-color', () => ({
  useThemeColor: () => ['white', 'rgba(0, 0, 0, 0.05)'],
}));
jest.mock('uniwind', () => ({
  useResolveClassNames: (className: string) => ({
    backgroundColor: className === 'bg-secondary/0' ? 'rgba(0, 0, 0, 0)' : 'rgba(255, 255, 255, 0)',
  }),
}));

test.each([false, true])(
  'fades the clipped part with its selection background (selected: %s)',
  (selected) => {
    let row!: ReactTestRenderer;
    act(() => {
      row = create(
        <SelectionExcerpt selected={selected}>
          <Text>{'line\n'.repeat(2000)}</Text>
        </SelectionExcerpt>,
      );
    });
    try {
      const excerpt = row.root
        .findAllByType(View)
        .find((view) => StyleSheet.flatten(view.props.style)?.maxHeight === 234);
      expect(excerpt?.props.style).toMatchObject({ maxHeight: 234, overflow: 'hidden' });
      const content = excerpt!.findAllByType(View).find((view) => view.props.onLayout)!;
      const fadeColors = () =>
        excerpt!.findAllByType(EdgeScrim).map((gradient) => gradient.props.colors);
      const resize = (height: number) =>
        act(() => content.props.onLayout({ nativeEvent: { layout: { height } } }));

      expect(fadeColors()).toEqual([]);
      resize(235);
      expect(fadeColors()).toEqual(
        selected
          ? [
              ['rgba(255, 255, 255, 0)', 'white'],
              ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0.05)'],
            ]
          : [['rgba(255, 255, 255, 0)', 'white']],
      );
      resize(234);
      expect(fadeColors()).toEqual([]);
    } finally {
      act(() => row.unmount());
    }
  },
);
