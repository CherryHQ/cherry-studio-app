import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SearchPanel } from '..';

jest.mock('@cherrystudio/app-icons/icons/x', () => () => null);
jest.mock('@legendapp/list/react-native', () => ({ LegendList: 'LegendList' }));
jest.mock('react-native-keyboard-controller', () => ({
  KeyboardAvoidingView: 'KeyboardAvoidingView',
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }),
}));
jest.mock('@ui/components/button', () => ({ Button: 'Button' }));
jest.mock('@ui/components/content-state', () => ({ ContentState: {} }));
jest.mock('@ui/components/loading/spinner', () => ({ Spinner: 'Spinner' }));
jest.mock('@ui/components/search-field', () => ({ SearchField: 'SearchField' }));
jest.mock('@ui/components/surface', () => ({ Surface: 'Surface' }));

describe('SearchPanel.Result press surface geometry', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('uses list inset (px-2 py-0.5) and continuous rounded-xl highlights', () => {
    act(() => {
      renderer = create(
        <SearchPanel.Result accessibilityLabel="Match" onPress={jest.fn()} selected>
          <Text>Match</Text>
        </SearchPanel.Result>,
      );
    });

    const pressable = renderer!.root.find(
      (node) =>
        node.props?.accessibilityLabel === 'Match' && typeof node.props?.children === 'function',
    );
    expect(pressable.props.className).toContain('px-2 py-0.5');

    const pressedSurface = pressable.props.children({ pressed: true });
    const classes = String(pressedSurface.props.className).split(/\s+/);
    expect(classes).toContain('rounded-xl');
    expect(classes).toContain('border-continuous');
    expect(classes).toContain('bg-foreground/5');
  });
});
