import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AudioOptions } from '../audio-options';

jest.mock('@cherrystudio/app-icons/icons/play', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/square', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/check', () => () => null);
jest.mock('@ui/utils/use-theme-color', () => ({ useThemeColor: () => '#000' }));
jest.mock('@ui/components/bottom-sheet/sheet-content', () => {
  const React = jest.requireActual('react');
  const { View: MockView } = jest.requireActual('react-native');
  return {
    SheetContent: ({ children }: { children?: React.ReactNode }) =>
      React.createElement(MockView, null, children),
  };
});
jest.mock('@ui/components/button', () => {
  const React = jest.requireActual('react');
  const { View: MockView } = jest.requireActual('react-native');
  return {
    Button: (props: object) => React.createElement(MockView, { ...props, mockComponent: 'button' }),
  };
});

describe('AudioOptions concentric card press geometry', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('uses card-concentric rounded-lg press highlights inside the rounded-2xl preview row', () => {
    act(() => {
      renderer = create(
        <AudioOptions
          options={[
            {
              accessibilityLabel: 'Alloy',
              id: 'alloy',
              isPreviewing: true,
              label: 'Alloy',
              onPreview: jest.fn(),
              onSelect: jest.fn(),
              previewDisabled: false,
              previewLabel: 'Preview Alloy',
              previewTestID: 'preview-alloy',
              selected: true,
            },
          ]}
        />,
      );
    });

    const rowCard = renderer!.root.find(
      (node) =>
        node.type === View &&
        typeof node.props?.className === 'string' &&
        node.props.className.includes('bg-secondary/60'),
    );
    expect(rowCard.props.className).toContain('rounded-2xl');
    expect(rowCard.props.className).toContain('border-continuous');
    expect(rowCard.props.className).toContain('py-1');

    const radioPressable = renderer!.root.find(
      (node) =>
        node.props?.accessibilityRole === 'radio' && typeof node.props?.children === 'function',
    );
    expect(radioPressable.props.className).toContain('py-0.5');

    const pressedSurface = radioPressable.props.children({ pressed: true });
    const pressedClasses = String(pressedSurface.props.className).split(/\s+/);
    expect(pressedClasses).toContain('rounded-lg');
    expect(pressedClasses).toContain('border-continuous');
    expect(pressedClasses).toContain('bg-secondary');
    expect(pressedClasses).not.toContain('rounded-xl');
  });
});
