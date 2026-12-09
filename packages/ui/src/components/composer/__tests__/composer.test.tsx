import { readFileSync } from 'node:fs';
import path from 'node:path';

import { createRef, useLayoutEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { EnrichedMarkdownTextInput } from 'react-native-enriched-markdown';
import { withSpring, withTiming } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { pressMotion, spring } from '../../../motion';
import {
  type ComposerVisualDecorationProps,
  VisualThemeActivityProvider,
  type VisualThemePack,
  VisualThemeProvider,
} from '../../../visual-theme-contract';
import { Composer } from '../components/composer';
import type { ComposerInputHandle, ComposerProps } from '../composer.types';

jest.mock('react-native-worklets', () => ({ scheduleOnRN: jest.fn() }));

let mockReducedMotion = false;

jest.mock('../../button/use-button-reduced-motion', () => ({
  useButtonReducedMotion: () => mockReducedMotion,
}));

jest.mock('heroui-native/utils', () => {
  const { twMerge } = require('tailwind-merge');

  return {
    cn: (...values: unknown[]) => twMerge(values.filter(Boolean).join(' ')),
  };
});

jest.mock('uniwind', () => ({
  useCSSVariable: (names: string[]) => {
    const variables: Record<string, string> = {
      '--color-muted-foreground': '#666666',
      '--color-secondary': 'rgba(0, 0, 0, 0.05)',
    };

    return names.map((name) => variables[name]);
  },
  useUniwind: () => ({ theme: 'light' }),
  withUniwind: (component: unknown) => component,
  useResolveClassNames: jest.fn((className: string) =>
    className.includes('text-foreground')
      ? { color: '#111827', fontSize: 16 }
      : { color: '#8e8e93' },
  ),
}));

// `Composer.Menu` reaches for the portal, and heroui ships ESM that jest's
// transform whitelist does not cover. A plain host is enough here — the menu's
// own suite is where the portal behavior is pinned.
jest.mock('heroui-native/portal', () => {
  const React = require('react');
  const { View } = require('react-native');

  return {
    Portal: ({ children }: { children?: React.ReactNode }) =>
      React.createElement(View, null, children),
  };
});

// Harmless when Metro/jest resolves the Android surface instead: mocking a
// module nothing imports is a no-op.
jest.mock('expo-glass-effect', () => {
  const React = require('react');
  const { View } = require('react-native');

  return {
    GlassView: ({ children, ...props }: { children?: React.ReactNode }) =>
      React.createElement(View, { ...props, testID: 'glass-view' }, children),
    isGlassEffectAPIAvailable: () => false,
    isLiquidGlassAvailable: () => false,
  };
});

jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');

  return {
    __esModule: true,
    default: { View },
    // `bezier` and the interpolation helpers are `Composer.Menu`'s, which the
    // root pulls in even when nothing renders a menu.
    Easing: { bezier: () => 'bezier', ease: 'ease', inOut: (easing: unknown) => easing },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never', System: 'system' },
    interpolate: (value: number, _input: number[], output: number[]) =>
      output[0]! + (output[1]! - output[0]!) * value,
    runOnJS: (fn: (...args: unknown[]) => unknown) => fn,
    useAnimatedReaction: jest.fn(),
    useAnimatedStyle: (factory: () => object) => factory(),
    useDerivedValue: (read: () => unknown) => ({ get: read }),
    useReducedMotion: () => mockReducedMotion,
    useSharedValue: (initial: number) =>
      React.useRef({
        get() {
          return this.value;
        },
        set(next: number) {
          this.value = next;
        },
        value: initial,
      }).current,
    withSpring: jest.fn((value: number) => value),
    withTiming: jest.fn((value: number) => value),
  };
});

describe('Composer', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockReducedMotion = false;
    jest.clearAllMocks();
  });

  function render(props: Partial<ComposerProps> = {}) {
    act(() => {
      renderer = create(
        <Composer
          onChangeText={jest.fn()}
          onSend={jest.fn()}
          testID="composer"
          value=""
          {...props}
        />,
      );
    });

    return renderer!;
  }

  // A testID matches both the component that declares it and the `Pressable` it
  // renders; the innermost one carries what a tap actually hits.
  function press(tree: ReactTestRenderer, testID: string) {
    const matches = tree.root
      .findAllByProps({ testID })
      .filter((node) => typeof node.props.onPress === 'function');
    const button = matches[matches.length - 1]!;

    act(() => {
      button.props.onPress();
    });

    return button;
  }

  function pressSend(tree: ReactTestRenderer) {
    return press(tree, 'composer-send');
  }

  it('blocks the send action until there is text', () => {
    const onSend = jest.fn();
    const tree = render({ onSend });
    const button = pressSend(tree);

    expect(button.props.disabled).toBe(true);
    expect(button.props.accessibilityState).toEqual({ disabled: true });
    expect(onSend).not.toHaveBeenCalled();
  });

  it('treats whitespace-only text as empty', () => {
    const onSend = jest.fn();

    pressSend(render({ onSend, value: '   \n ' }));

    expect(onSend).not.toHaveBeenCalled();
  });

  it('sends on text alone', () => {
    const onSend = jest.fn();

    pressSend(render({ onSend, value: 'Hello' }));

    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('stops instead of sending while streaming', () => {
    const onSend = jest.fn();
    const onStop = jest.fn();
    const tree = render({ onSend, onStop, streaming: true, value: 'Hello' });
    const button = pressSend(tree);

    expect(button.props.accessibilityLabel).toBe('Stop generating');
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(onSend).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'swaps send and stop in place with reduced motion set to %s',
    (reducedMotion) => {
      mockReducedMotion = reducedMotion;
      const onSend = jest.fn();
      const onStop = jest.fn();
      const props = { onChangeText: jest.fn(), onSend, onStop, testID: 'composer', value: 'Hello' };
      const tree = render(props);
      const icons = () =>
        tree.root
          .findAll(
            (node) =>
              node.type === View &&
              node.props.className?.startsWith('absolute inset-0') &&
              node.props.style?.opacity !== undefined,
          )
          .map((node) => node.props.style);

      expect(icons()).toEqual([
        { opacity: 1, transform: [{ scale: 1 }] },
        { opacity: 0, transform: [{ scale: 0.85 }] },
      ]);
      expect(withSpring).not.toHaveBeenCalled();

      act(() => tree.update(<Composer {...props} streaming />));
      const stopButton = pressSend(tree);
      expect(stopButton.props.accessibilityLabel).toBe('Stop generating');
      expect(stopButton.props.style).toEqual({ marginLeft: 'auto' });
      expect(onStop).toHaveBeenCalledTimes(1);
      expect(onSend).not.toHaveBeenCalled();

      if (!reducedMotion) {
        expect(withSpring).toHaveBeenLastCalledWith(1, spring.morph);
      }
      act(() => tree.update(<Composer {...props} streaming />));
      expect(icons()).toEqual([
        { opacity: 0, transform: [{ scale: 0.85 }] },
        { opacity: 1, transform: [{ scale: 1 }] },
      ]);

      act(() => tree.update(<Composer {...props} />));
      expect(pressSend(tree).props.accessibilityLabel).toBe('Send message');
      expect(onSend).toHaveBeenCalledTimes(1);
      if (reducedMotion) {
        expect(withSpring).not.toHaveBeenCalled();
      } else {
        expect(withSpring).toHaveBeenLastCalledWith(0, spring.morph);
      }
    },
  );

  it.each([
    ['Action', false, false, pressMotion.scale],
    ['Pill', false, false, pressMotion.subtleScale],
    ['Action', true, false, undefined],
    ['Pill', false, true, undefined],
  ] as const)(
    'gates %s press motion (disabled %s, reduced %s)',
    (part, disabled, reduced, scale) => {
      mockReducedMotion = reduced;
      const Control = Composer[part];
      const tree = render({
        children: (
          <Control accessibilityLabel="Tool" disabled={disabled} onPress={jest.fn()} testID="tool">
            <Text>Tool</Text>
          </Control>
        ),
      });
      const button = tree.root
        .findAllByProps({ testID: 'tool' })
        .find((node) => typeof node.props.onPressIn === 'function')!;
      act(() => {
        button.props.onPressIn();
        button.props.onPressOut();
      });
      expect(withTiming).toHaveBeenCalledTimes(scale === undefined ? 0 : 1);
      expect(withSpring).toHaveBeenCalledTimes(scale === undefined ? 0 : 1);
      if (scale !== undefined) {
        expect(withTiming).toHaveBeenCalledWith(scale, expect.any(Object));
        expect(withSpring).toHaveBeenCalledWith(1, expect.any(Object));
      }
    },
  );

  it('falls back to sending when streaming without a stop handler', () => {
    const onSend = jest.fn();
    const button = pressSend(render({ onSend, streaming: true, value: 'Hello' }));

    expect(button.props.accessibilityLabel).toBe('Send message');
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('defers sendability to the caller when canSend is supplied', () => {
    const onSend = jest.fn();

    // An image model that has not been picked yet: there is a prompt, but the
    // composer cannot know that sending would fail.
    pressSend(render({ canSend: false, onSend, value: 'A cat wearing a hat' }));

    expect(onSend).not.toHaveBeenCalled();

    // …and the inverse: an attachment the caller holds, or a mode that needs no
    // prompt at all.
    pressSend(render({ canSend: true, onSend, value: '' }));

    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('hands the whole layout over to children, sending included', () => {
    const onSend = jest.fn();
    const tree = render({
      children: (
        <Composer.Toolbar>
          <Composer.Action accessibilityLabel="Attach" testID="custom-tool">
            <View />
          </Composer.Action>
        </Composer.Toolbar>
      ),
      onSend,
      value: 'Hello',
    });

    expect(tree.root.findAllByProps({ testID: 'custom-tool' }).length).toBeGreaterThan(0);
    // Nothing is mandatory: no text field, no send button, no complaint.
    expect(tree.root.findAllByProps({ testID: 'composer-send' })).toHaveLength(0);
    expect(tree.root.findAllByProps({ testID: 'composer-input' })).toHaveLength(0);
  });

  it('runs a custom tool action', () => {
    const onPress = jest.fn();
    const tree = render({
      children: (
        <Composer.Toolbar>
          <Composer.Action accessibilityLabel="Attach" onPress={onPress} testID="custom-tool">
            <View />
          </Composer.Action>
        </Composer.Toolbar>
      ),
    });

    const button = press(tree, 'custom-tool');

    expect(onPress).toHaveBeenCalledTimes(1);
    expect(button.props.accessibilityLabel).toBe('Attach');
  });

  it('hands pastes to the caller unfiltered', () => {
    const onPaste = jest.fn();
    const tree = render({
      children: <Composer.Input onPaste={onPaste} testID="composer-input" />,
    });
    const wrapper = tree.root.find((node) => typeof node.props.onPaste === 'function');

    act(() => {
      wrapper.props.onPaste({ type: 'images', uris: ['file:///pasted.jpg'] });
    });

    // Including the kinds the composer has no use for: only the caller knows
    // whether a pasted file is an attachment or something to ignore.
    act(() => {
      wrapper.props.onPaste({ type: 'unsupported' });
    });

    expect(onPaste).toHaveBeenNthCalledWith(1, {
      type: 'images',
      uris: ['file:///pasted.jpg'],
    });
    expect(onPaste).toHaveBeenNthCalledWith(2, { type: 'unsupported' });
  });

  it('resolves the base typography for the native rich-text field', () => {
    const tree = render({
      children: <Composer.Input testID="composer-input" />,
    });
    const input = tree.root.findByType(TextInput);

    expect(input.props.style).toEqual(expect.objectContaining({ color: '#111827', fontSize: 16 }));
  });

  it.each([
    { value: '', defaultValue: undefined },
    { value: 'Hello', defaultValue: 'Hello' },
  ])('sets the native initial value for draft "$value"', ({ value, defaultValue }) => {
    const tree = render({ value, children: <Composer.Input placeholder="Write a message" /> });

    expect(tree.root.findByType(EnrichedMarkdownTextInput).props.defaultValue).toBe(defaultValue);
  });

  it.each([
    { value: '', restingCap: 32 },
    { value: 'An automatically wrapping draft. '.repeat(12), restingCap: 132 },
    { value: '第一行\n第二行', restingCap: 132 },
  ])('uses a resting height cap of $restingCap for the current draft', ({ value, restingCap }) => {
    const editor = (active: boolean) => (
      <Composer.Editor
        active={active}
        expandLabel="Expand"
        field={<Composer.Input placeholder="Write a message" />}
      />
    );
    const tree = render({ value, children: editor(false) });
    const nativeStyle = () => StyleSheet.flatten(tree.root.findByType(TextInput).props.style);

    expect(nativeStyle()).toMatchObject({ maxHeight: restingCap, paddingVertical: 0 });

    act(() => {
      tree.update(
        <Composer onChangeText={jest.fn()} onSend={jest.fn()} value={value}>
          {editor(true)}
        </Composer>,
      );
    });
    expect(nativeStyle()).toMatchObject({ maxHeight: 132, paddingVertical: 4 });
  });

  function renderReturnInput(submitOnReturn: boolean, insertNewlineLabel = 'Insert newline') {
    const inputRef = createRef<ComposerInputHandle>();
    const onReturnSubmit = jest.fn();
    const onChangeText = jest.fn();
    function Harness() {
      const [value, setValue] = useState('');
      return (
        <Composer
          onChangeText={(next) => {
            onChangeText(next);
            setValue(next);
          }}
          onSend={jest.fn()}
          value={value}
        >
          <Composer.Input
            insertNewlineLabel={insertNewlineLabel}
            onReturnSubmit={onReturnSubmit}
            ref={inputRef}
            submitOnReturn={submitOnReturn}
          />
        </Composer>
      );
    }
    act(() => {
      renderer = create(<Harness />);
    });
    const edit = (next: string) =>
      act(() => renderer!.root.findByType(TextInput).props.onChangeText(next));
    const submit = (markdown: string) =>
      act(() => renderer!.root.findByType(EnrichedMarkdownTextInput).props.onSubmit?.(markdown));
    return { edit, inputRef, onChangeText, onReturnSubmit, submit };
  }

  it('submits the native Markdown snapshot without inserting or rolling back text', async () => {
    const { edit, inputRef, onChangeText, onReturnSubmit, submit } = renderReturnInput(true);
    edit('abc');
    submit('abc');

    expect(onReturnSubmit).toHaveBeenCalledWith('abc');
    expect(onChangeText.mock.calls).toEqual([['abc']]);
    expect(await inputRef.current!.getMarkdown()).toBe('abc');
    expect(inputRef.current!.setValue).not.toHaveBeenCalled();
  });

  it('keeps Return as a newline when submission is disabled', async () => {
    const { edit, inputRef, onChangeText, onReturnSubmit, submit } = renderReturnInput(false);
    edit('abc');
    edit('abc\n');
    submit('abc');

    expect(onReturnSubmit).not.toHaveBeenCalled();
    expect(onChangeText).toHaveBeenLastCalledWith('abc\n');
    expect(await inputRef.current!.getMarkdown()).toBe('abc\n');
  });

  it.each(['abc\n', 'ab\nc', 'abc\n- ', 'abc\npasted\ntext', '中文'])(
    'keeps a native text change (%j) as an edit with submission enabled',
    async (next) => {
      const { edit, inputRef, onChangeText, onReturnSubmit } = renderReturnInput(true);
      edit('abc');
      edit(next);

      expect(onReturnSubmit).not.toHaveBeenCalled();
      expect(onChangeText).toHaveBeenLastCalledWith(next);
      expect(await inputRef.current!.getMarkdown()).toBe(next);
    },
  );

  it('keeps explicit insertion on the native edit path before a later keyboard submission', () => {
    const { edit, inputRef, onReturnSubmit, submit } = renderReturnInput(true);
    edit('abc');
    act(() => inputRef.current!.insertText('\n'));
    edit('abc\n');
    expect(onReturnSubmit).not.toHaveBeenCalled();
    expect(inputRef.current!.insertText).toHaveBeenCalledWith('\n');
    submit('abc\n');
    expect(onReturnSubmit).toHaveBeenCalledWith('abc\n');
  });

  it.each([
    { start: 1, end: 1 },
    { start: 0, end: 3 },
    { start: 3, end: 0 },
  ])(
    'inserts a menu newline after selection %j without replacing it or submitting',
    (selection) => {
      const { inputRef, onReturnSubmit } = renderReturnInput(true, '换行');
      const input = inputRef.current!;
      const commands: unknown[] = [];
      jest.spyOn(input, 'setSelection').mockImplementation((start, end) => {
        commands.push(['selection', start, end]);
      });
      jest.spyOn(input, 'insertText').mockImplementation((text) => {
        commands.push(['insert', text]);
      });
      const menuItems = renderer!.root.findByType(EnrichedMarkdownTextInput).props.contextMenuItems;

      expect(menuItems).toHaveLength(1);
      expect(menuItems[0].text).toBe('换行');
      act(() => menuItems[0].onPress({ selection }));

      const cursor = Math.max(selection.start, selection.end);
      expect(commands).toEqual([
        ['selection', cursor, cursor],
        ['insert', '\n'],
      ]);
      expect(input.setValue).not.toHaveBeenCalled();
      expect(onReturnSubmit).not.toHaveBeenCalled();
    },
  );

  it('keeps the native menu unchanged when Return does not submit', () => {
    renderReturnInput(false);
    expect(renderer!.root.findByType(EnrichedMarkdownTextInput).props.contextMenuItems).toEqual([]);
  });

  // The field owns its own buffer, so a caller-side value has to be pushed into
  // it. Send clearing the draft is the case this exists for.
  it('pushes a caller-side clear into the native field during the same commit', async () => {
    const inputRef = createRef<ComposerInputHandle>();
    const onChangeText = jest.fn();
    const onSend = jest.fn();
    const draftsAtCommit: Promise<string>[] = [];

    function ControlledComposer({ value }: { value: string }) {
      useLayoutEffect(() => {
        if (inputRef.current) draftsAtCommit.push(inputRef.current.getMarkdown());
      }, [value]);

      return (
        <Composer onChangeText={onChangeText} onSend={onSend} value={value}>
          <Composer.Input ref={inputRef} testID="composer-input" />
        </Composer>
      );
    }

    act(() => {
      renderer = create(<ControlledComposer value="draw a cat" />);
    });
    act(() => {
      renderer!.update(<ControlledComposer value="" />);
    });

    // A parent sees the same cleared draft as the submitted-message UI, before
    // passive effects or other post-commit work can delay the native command.
    expect(await Promise.all(draftsAtCommit)).toEqual(['draw a cat', '']);
    expect(inputRef.current?.setValue).toHaveBeenCalledWith('');
    expect(renderer!.root.findByType(TextInput).props.value).toBe('');
  });

  // Round-tripping a keystroke would put the caret back where the field had
  // just moved it away from, which is what makes typing unusable.
  it('does not push a value that came from the field itself', () => {
    const inputRef = createRef<ComposerInputHandle>();
    const onSend = jest.fn();
    let value = '';
    const onChangeText = jest.fn((next: string) => {
      value = next;
    });
    const children = <Composer.Input ref={inputRef} testID="composer-input" />;
    const tree = render({ children, onChangeText, onSend, value });

    act(() => {
      tree.root.findByType(TextInput).props.onChangeText('draw');
    });
    act(() => {
      tree.update(
        <Composer onChangeText={onChangeText} onSend={onSend} value={value}>
          {children}
        </Composer>,
      );
    });

    expect(onChangeText).toHaveBeenCalledWith('draw');
    expect(inputRef.current?.setValue).not.toHaveBeenCalled();
  });

  it('carries an icon and a label in a pill without letting the icon shrink', () => {
    const onPress = jest.fn();
    const tree = render({
      children: (
        <Composer.Toolbar>
          <Composer.Pill
            accessibilityLabel="Change model"
            icon={<View testID="pill-icon" />}
            onPress={onPress}
            testID="model-pill"
          >
            <Text testID="pill-label">Claude Opus</Text>
          </Composer.Pill>
        </Composer.Toolbar>
      ),
    });

    const icon = tree.root.findByProps({ testID: 'pill-icon' });

    expect(tree.root.findByProps({ testID: 'pill-label' }).props.children).toBe('Claude Opus');
    // The pill gives up width before the toolbar does, so the icon has to be
    // held out of that: a long model name must squeeze the text, not the logo.
    expect(icon.parent?.props.className).toContain('shrink-0');
    expect(press(tree, 'model-pill').props.accessibilityLabel).toBe('Change model');
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('rejects a part rendered outside a composer', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

    expect(() =>
      act(() => {
        create(<Composer.Send />);
      }),
    ).toThrow('Composer.Send must be rendered inside a Composer');

    consoleError.mockRestore();
  });
  it('mounts zero decoration views under default theme and injects sibling decoration when pack active', () => {
    function MockComposerDecoration(props: ComposerVisualDecorationProps) {
      return (
        <View
          testID={`composer-decor-${props.colorScheme}-${props.cornerRadius}-${String(props.paused)}`}
        />
      );
    }
    const pack: VisualThemePack = {
      id: 'living-light',
      surfaces: { composer: MockComposerDecoration },
    };

    const defaultTree = render({ value: '' });
    expect(
      defaultTree.root
        .findAllByType(View)
        .filter((node) => node.props.testID === 'composer-visual-decoration'),
    ).toHaveLength(0);

    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <VisualThemeProvider pack={pack}>
          <Composer onChangeText={jest.fn()} onSend={jest.fn()} value="" />
        </VisualThemeProvider>,
      );
    });
    expect(
      tree!.root
        .findAllByType(View)
        .filter((node) => node.props.testID === 'composer-visual-decoration'),
    ).toHaveLength(1);
    expect(
      tree!.root
        .findAllByType(View)
        .filter((node) => node.props.testID === 'composer-decor-light-26-false'),
    ).toHaveLength(1);

    act(() => {
      tree!.update(
        <VisualThemeProvider pack={pack}>
          <Composer decorationPaused onChangeText={jest.fn()} onSend={jest.fn()} value="" />
        </VisualThemeProvider>,
      );
    });
    expect(
      tree!.root
        .findAllByType(View)
        .filter((node) => node.props.testID === 'composer-decor-light-26-true'),
    ).toHaveLength(1);

    act(() => {
      tree!.update(
        <VisualThemeProvider pack={pack}>
          <VisualThemeActivityProvider paused>
            <Composer onChangeText={jest.fn()} onSend={jest.fn()} value="" />
          </VisualThemeActivityProvider>
        </VisualThemeProvider>,
      );
    });
    expect(
      tree!.root
        .findAllByType(View)
        .filter((node) => node.props.testID === 'composer-decor-light-26-true'),
    ).toHaveLength(1);

    act(() => {
      tree!.unmount();
    });
  });

  it('resolves Composer.Input placeholder from text-muted-foreground with >=4.5:1 WCAG contrast', () => {
    const { useResolveClassNames } = require('uniwind') as { useResolveClassNames: jest.Mock };
    render({ children: <Composer.Input placeholder="Write a message" testID="composer-input" /> });
    expect(useResolveClassNames).toHaveBeenCalledWith('text-muted-foreground');
    expect(useResolveClassNames).not.toHaveBeenCalledWith('text-foreground-tertiary');

    const css = readFileSync(
      path.resolve(__dirname, '../../../../../design-tokens/src/styles/native.css'),
      'utf8',
    );
    const parseL = (block: string, token: string): number => {
      const m = block.match(new RegExp(`${token}:\\s*oklch\\(([0-9.]+)\\s+0\\s+0\\)`));
      if (!m) throw new Error(`Missing achromatic oklch token ${token}`);
      return Number(m[1]) ** 3;
    };
    const contrast = (y1: number, y2: number) =>
      (Math.max(y1, y2) + 0.05) / (Math.min(y1, y2) + 0.05);

    const lightBlock = css.slice(css.indexOf('@variant light'), css.indexOf('@variant dark'));
    const darkBlock = css.slice(css.indexOf('@variant dark'));
    expect(lightBlock).toContain('--muted-foreground: var(--gray-900);');
    expect(darkBlock).toContain('--muted-foreground: var(--gray-900);');
    expect(
      contrast(parseL(lightBlock, '--background-100'), parseL(lightBlock, '--gray-900')),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(parseL(darkBlock, '--gray-100'), parseL(darkBlock, '--gray-900')),
    ).toBeGreaterThanOrEqual(4.5);
  });
});
