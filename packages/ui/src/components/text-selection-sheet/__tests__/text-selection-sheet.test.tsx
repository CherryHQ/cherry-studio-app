import type { ReactNode } from 'react';
import { Platform, TextInput } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { TextSelectionSheet } from '../text-selection-sheet';

jest.mock('uniwind', () => ({
  useCSSVariable: jest.fn((names: string[]) => names.map((name) => name.replace('--color-', ''))),
}));

jest.mock('../../bottom-sheet', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    BottomSheet: ({
      children,
      footer,
      open,
      testID,
      title,
    }: {
      children?: ReactNode;
      footer?: ReactNode;
      open: boolean;
      testID?: string;
      title?: string;
    }) => (open ? React.createElement(View, { testID, title }, children, footer) : null),
  };
});

jest.mock('../../button', () => {
  const React = require('react');
  const { Pressable, Text: RNText } = require('react-native');
  const Button = ({
    children,
    disabled,
    onPress,
    size,
    testID,
  }: {
    children?: ReactNode;
    disabled?: boolean;
    onPress?: () => void;
    size?: string;
    testID?: string;
  }) => React.createElement(Pressable, { disabled, onPress, size, testID }, children);
  Button.Label = ({ children }: { children?: ReactNode }) =>
    React.createElement(RNText, null, children);
  return { Button };
});

jest.mock('../../typography/glyph', () => ({ Glyph: () => null }));
jest.mock('@cherrystudio/app-icons/icons/copy', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/message-square-text', () => () => null);

const labels = {
  close: 'Close',
  copy: 'Copy all',
  copySelection: 'Copy selection',
  hint: 'Press and drag to select',
  quote: 'Quote message',
  quoteSelection: 'Quote selection',
  selectedHint: (count: number) => `Selected: ${count}`,
  title: 'Select text',
};

describe('TextSelectionSheet', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.restoreAllMocks();
  });

  test.each(['ios', 'android'] as const)('copies and quotes the native selection on %s', (os) => {
    jest.replaceProperty(Platform, 'OS', os);
    const onCopy = jest.fn();
    const onQuote = jest.fn();

    act(() => {
      renderer = create(
        <TextSelectionSheet
          labels={labels}
          onClose={jest.fn()}
          onCopy={onCopy}
          onQuote={onQuote}
          open
          text={'First paragraph.\n\nSecond paragraph.'}
        />,
      );
    });

    const input = renderer!.root.findByType(TextInput);
    expect(input.props.editable).toBe(os === 'android');
    expect(input.props.showSoftInputOnFocus).toBe(false);
    expect(input.props.multiline).toBe(true);
    expect(renderer!.root.findByProps({ testID: 'text-selection-sheet-hint' }).props.children).toBe(
      'Press and drag to select',
    );

    // Without a range selection, Copy acts on the whole text using valid CherryUI Button sizes.
    const copyButton = renderer!.root.findByProps({ testID: 'text-selection-sheet-copy' });
    const quoteButton = renderer!.root.findByProps({ testID: 'text-selection-sheet-quote' });
    expect(copyButton.props.size).toBe('default');
    expect(quoteButton.props.size).toBe('default');
    act(() => copyButton.props.onPress());
    expect(onCopy).toHaveBeenLastCalledWith('First paragraph.\n\nSecond paragraph.');

    // Selecting a range updates hint/labels and narrows Copy & Quote to the selected slice.
    act(() => input.props.onSelectionChange({ nativeEvent: { selection: { start: 0, end: 16 } } }));
    expect(renderer!.root.findByProps({ testID: 'text-selection-sheet-hint' }).props.children).toBe(
      'Selected: 16',
    );
    act(() => renderer!.root.findByProps({ testID: 'text-selection-sheet-copy' }).props.onPress());
    expect(onCopy).toHaveBeenLastCalledWith('First paragraph.');
    act(() => renderer!.root.findByProps({ testID: 'text-selection-sheet-quote' }).props.onPress());
    expect(onQuote).toHaveBeenLastCalledWith('First paragraph.');

    act(() =>
      input.props.onSelectionChange({ nativeEvent: { selection: { start: 16, end: 18 } } }),
    );
    expect(
      renderer!.root.findByProps({ testID: 'text-selection-sheet-quote' }).props.disabled,
    ).toBe(true);
    act(() =>
      input.props.onSelectionChange({ nativeEvent: { selection: { start: 18, end: 18 } } }),
    );
    act(() => renderer!.root.findByProps({ testID: 'text-selection-sheet-quote' }).props.onPress());
    expect(onQuote).toHaveBeenLastCalledWith('First paragraph.\n\nSecond paragraph.');
  });

  test('copies a partial range on Android without a quote action', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const onCopy = jest.fn();

    act(() => {
      renderer = create(
        <TextSelectionSheet
          labels={labels}
          onClose={jest.fn()}
          onCopy={onCopy}
          open
          text="Android message text"
        />,
      );
    });

    const content = renderer!.root.findByType(TextInput);
    act(() =>
      content.props.onSelectionChange({ nativeEvent: { selection: { start: 8, end: 15 } } }),
    );
    expect(renderer!.root.findAllByProps({ testID: 'text-selection-sheet-quote' })).toHaveLength(0);

    act(() => renderer!.root.findByProps({ testID: 'text-selection-sheet-copy' }).props.onPress());
    expect(onCopy).toHaveBeenCalledWith('message');
  });
});
