import { ModalOverlay } from '@ui/components/dialog/modal-overlay';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { Alert } from '../components/alert/alert.android';

jest.mock('@ui/components/dialog/modal-overlay', () => {
  const React = require('react');
  const { View } = require('react-native');

  return {
    ModalOverlay: ({ children, open, ...props }: { children?: React.ReactNode; open?: boolean }) =>
      open
        ? React.createElement(View, { ...props, mockComponent: 'modal-overlay', open }, children)
        : null,
  };
});

jest.mock('@ui/components/button', () => {
  const React = require('react');
  const { Pressable, Text } = require('react-native');

  function Button({ children, ...props }: { children?: React.ReactNode }) {
    return React.createElement(
      Pressable,
      { ...props, mockComponent: 'cherry-button' },
      React.createElement(Text, null, children),
    );
  }

  return { Button };
});

jest.mock('@ui/components/input', () => {
  const React = require('react');
  const { TextInput } = require('react-native');

  return {
    Input: (props: object) =>
      React.createElement(TextInput, { ...props, mockComponent: 'cherry-input' }),
  };
});

jest.mock('@ui/components/text-field', () => {
  const React = require('react');
  const { View } = require('react-native');

  return {
    TextField: (props: object) =>
      React.createElement(View, { ...props, mockComponent: 'cherry-text-field' }),
  };
});

describe('Alert (Android)', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('renders the pure CherryUI modal overlay and alert anatomy', () => {
    expect(ModalOverlay).toBeDefined();

    act(() => {
      renderer = create(
        <Alert
          actions={[{ label: 'OK' }]}
          description="Try again later."
          isOpen
          onOpenChange={jest.fn()}
          testID="connection-alert"
          title="Connection failed"
        />,
      );
    });

    const overlay = renderer!.root.findByProps({ mockComponent: 'modal-overlay' });

    expect(overlay.props.open).toBe(true);
    expect(overlay.props.testID).toBe('connection-alert');
    expect(overlay.props.contentClassName).toBe('max-w-120');
    expect(renderer!.root.findAllByType(Text).map((node) => node.props.children)).toEqual(
      expect.arrayContaining(['Connection failed', 'Try again later.', 'OK']),
    );
  });

  test('invokes an action before closing and maps its role to the pill Button variant', () => {
    const order: string[] = [];
    const onOpenChange = jest.fn(() => order.push('close'));
    const onPress = jest.fn(() => order.push('action'));

    act(() => {
      renderer = create(
        <Alert
          actions={[{ label: 'Delete', onPress, role: 'destructive' }]}
          isOpen
          onOpenChange={onOpenChange}
          title="Delete?"
        />,
      );
    });

    const button = renderer!.root.findByProps({ mockComponent: 'cherry-button' });

    expect(button.props.shape).toBe('pill');
    expect(button.props.size).toBe('sm');
    expect(button.props.variant).toBe('destructive');
    act(() => button.props.onPress());
    expect(order).toEqual(['action', 'close']);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test('renders and controls an optional Cherry UI input', () => {
    const onChangeText = jest.fn();

    act(() => {
      renderer = create(
        <Alert
          actions={[{ label: 'Save' }]}
          input={{
            accessibilityLabel: 'Topic name',
            autoFocus: true,
            maxLength: 40,
            onChangeText,
            placeholder: 'Enter a name',
            value: 'New topic',
          }}
          isOpen
          onOpenChange={jest.fn()}
          title="Rename topic"
        />,
      );
    });

    expect(renderer!.root.findByProps({ mockComponent: 'cherry-text-field' })).toBeTruthy();
    const input = renderer!.root.findByProps({ mockComponent: 'cherry-input' });

    expect(input.props.accessibilityLabel).toBe('Topic name');
    expect(input.props.autoFocus).toBe(true);
    expect(input.props.maxLength).toBe(40);
    expect(input.props.placeholder).toBe('Enter a name');
    expect(input.props.value).toBe('New topic');

    act(() => input.props.onChangeText('Updated topic'));
    expect(onChangeText).toHaveBeenCalledWith('Updated topic');
  });
});
