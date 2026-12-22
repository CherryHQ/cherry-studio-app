import { View, StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { EdgeScrim } from '../../materials/edge-scrim';
import { SelectionFooter } from '../selection-footer';

jest.mock('../../materials/edge-scrim', () => ({ EdgeScrim: () => null }));
jest.mock('../../utils/use-theme-color', () => ({ useThemeColor: (tone: string) => tone }));
jest.mock('uniwind', () => ({
  useResolveClassNames: (className: string) => ({ backgroundColor: className }),
}));

test.each([
  ['page', 'background', 6, 12],
  ['transcript', 'chat-background', 34, 34],
] as const)(
  'reserves the safe area once on a %s surface',
  (tone, color, bottomInset, paddingBottom) => {
    let tree!: ReactTestRenderer;
    const onHeightChange = jest.fn();
    act(() => {
      tree = create(
        <SelectionFooter
          bottomInset={bottomInset}
          sideInsets={{ left: 12, right: 0 }}
          tone={tone}
          onHeightChange={onHeightChange}
        />,
      );
    });
    try {
      const fade = tree.root.findByType(EdgeScrim);
      expect(fade.props.colors).toEqual([`bg-${color}/0`, color, color]);
      const footer = tree.root.findByType(View);
      expect(StyleSheet.flatten(footer.props.style)).toMatchObject({
        paddingBottom,
        paddingLeft: 28,
        paddingRight: 16,
      });
      act(() => footer.props.onLayout({ nativeEvent: { layout: { height: 123 } } }));
      expect(onHeightChange).toHaveBeenCalledWith(123);
    } finally {
      act(() => tree.unmount());
    }
  },
);
