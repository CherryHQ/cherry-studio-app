import { ScrollView, StyleSheet, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { CardPreview } from '../preview';

jest.mock('@cherrystudio/app-icons/icons/chevron-down', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/chevron-up', () => () => null);
jest.mock('@ui/components/tactile-pressable', () => ({ TactilePressable: 'TactilePressable' }));

let renderer: ReactTestRenderer;

afterEach(() => act(() => renderer.unmount()));

it.each(['inset', 'separate'] as const)(
  'keeps the %s detail aligned with its original edge while clearing the scroll indicator',
  (layout) => {
    act(() => {
      renderer = create(
        <CardPreview
          text="Review"
          detail={{ label: 'Details', layout, render: () => <Text>Long detail</Text> }}
        />,
      );
    });
    act(() => renderer.root.findByProps({ accessibilityRole: 'button' }).props.onPress());
    const { style, contentContainerStyle } = renderer.root.findByType(ScrollView).props;
    const margin = StyleSheet.flatten(style)?.marginHorizontal ?? 0;
    const padding = StyleSheet.flatten(contentContainerStyle)?.paddingHorizontal ?? 0;
    expect(padding).toBe(12);
    expect(margin + padding).toBe(layout === 'inset' ? 12 : 0);
  },
);
