import { readFileSync } from 'node:fs';
import path from 'node:path';

import { TextInputWrapper } from 'expo-paste-input';
import { createRef, Profiler, use, useLayoutEffect, useState } from 'react';
import { Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import { EnrichedMarkdownTextInput } from 'react-native-enriched-markdown';
import { ReduceMotion, withSpring, withTiming } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useResolveClassNames } from 'uniwind';

import { duration, easing, pressMotion, spring } from '../../../motion/tokens';
import { LiquidBackdropScope } from '../../../utils/liquid-backdrop-context';
import { findPressTarget } from '../../__tests__/_press-target';
import { Composer } from '../components/composer';
import { RecordingControl } from '../components/recording-control';
import type { ComposerInputHandle, ComposerProps } from '../composer.types';
import { ComposerMorphContext } from '../hooks/use-composer-context';
import { surfaceRadius } from '../utils/composer-layout';

jest.mock('../../background-press/background-press-adapter', () => ({
  BackgroundPressAdapter: ({ children, ...props }: { children?: React.ReactNode }) =>
    jest.requireActual('react').createElement('NativeBackgroundPress', props, children),
}));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: jest.fn() }));

let mockReducedMotion = false;
let mockAndroidGpu = false;
let mockAndroidGlassView = false;

jest.mock('../../../../../../modules/liquid-material', () => ({
  get LiquidGlassSurfaceView() {
    return mockAndroidGlassView ? 'LiquidGlassSurfaceView' : null;
  },
  liquidMaterialCapabilities: {
    get supportsAndroidGpuMaterial() {
      return mockAndroidGpu;
    },
  },
}));

jest.mock('uniwind', () => ({
  useUniwind: () => ({ theme: 'light' }),
  useCSSVariable: (names: string[]) => {
    const variables: Record<string, string> = {
      '--color-muted-foreground': 'muted-foreground',
      '--color-selection-highlight': 'selection-highlight',
      '--color-secondary': 'secondary',
    };

    return names.map((name) => variables[name]);
  },
  withUniwind: (component: unknown) => component,
  useResolveClassNames: jest.fn((className: string) =>
    className.includes('text-foreground')
      ? { color: '#111827', fontSize: 16 }
      : { color: '#8e8e93' },
  ),
}));

jest.mock('../../../motion-preferences', () => ({
  useLiveReducedMotion: () => mockReducedMotion,
}));

jest.mock('../../../transparency-preferences', () => ({
  useLiveReducedTransparency: () => false,
}));

jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');

  return {
    __esModule: true,
    default: { View },
    ...jest.requireActual('react-native-reanimated/src/interpolation'),
    Easing: jest.requireActual('react-native').Easing,
    ReduceMotion: { Never: 'never', System: 'system' },
    useAnimatedRef: () => null,
    useAnimatedReaction: jest.fn(),
    useAnimatedStyle: (factory: () => object) => factory(),
    useDerivedValue: (read: () => unknown) => ({ get: read }),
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
    mockAndroidGpu = false;
    mockAndroidGlassView = false;
    jest.clearAllMocks();
    jest.restoreAllMocks();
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

  function press(tree: ReactTestRenderer, testID: string) {
    const button = findPressTarget(tree, testID);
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
        findPressTarget(tree, 'composer-send')
          .findAll((node) => node.type === View && node.props.style?.opacity !== undefined)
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

      const config = { ...spring.morph, reduceMotion: ReduceMotion.Never };
      if (reducedMotion) {
        expect(withSpring).not.toHaveBeenCalled();
      } else {
        expect(withSpring).toHaveBeenLastCalledWith(1, config);
        act(() => tree.update(<Composer {...props} streaming />));
      }
      expect(icons()).toEqual([
        { opacity: 0, transform: [{ scale: 0.85 }] },
        { opacity: 1, transform: [{ scale: 1 }] },
      ]);

      mockReducedMotion = !reducedMotion;
      jest.mocked(withSpring).mockClear();
      act(() => tree.update(<Composer {...props} />));
      expect(pressSend(tree).props.accessibilityLabel).toBe('Send message');
      expect(onSend).toHaveBeenCalledTimes(1);
      if (mockReducedMotion) {
        expect(withSpring).not.toHaveBeenCalled();
        expect(icons().map(({ opacity }) => opacity)).toEqual([1, 0]);
      } else {
        expect(withSpring).toHaveBeenLastCalledWith(0, config);
      }
    },
  );

  it('removes and restores the mounted recording cancel transitions with Reduce Motion', () => {
    const cancel = () => <RecordingControl.Cancel label="Cancel" onCancel={jest.fn()} />;
    act(() => {
      renderer = create(cancel());
    });
    const container = renderer!.root.findByType(View);
    expect(container.props.entering).toBeDefined();
    expect(container.props.exiting).toBeDefined();

    mockReducedMotion = true;
    act(() => renderer!.update(cancel()));
    expect(container.props.entering).toBeUndefined();
    expect(container.props.exiting).toBeUndefined();

    mockReducedMotion = false;
    act(() => renderer!.update(cancel()));
    for (const [transition, opacity, scale] of [
      [container.props.entering, 1, 1],
      [container.props.exiting, 0, 0.9],
    ] as const) {
      expect(transition().animations).toEqual({ opacity, transform: [{ scale }] });
      expect(withTiming).toHaveBeenLastCalledWith(opacity, {
        duration: duration.fast,
        easing: easing.settle,
        reduceMotion: ReduceMotion.Never,
      });
      expect(withSpring).toHaveBeenLastCalledWith(scale, {
        ...spring.morph,
        reduceMotion: ReduceMotion.Never,
      });
    }
  });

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

  it('shows Stop immediately when a stream replaces the voice control', () => {
    const props = { onChangeText: jest.fn(), onSend: jest.fn(), onStop: jest.fn(), value: '' };
    const control = (streaming: boolean) => (
      <Composer {...props} streaming={streaming}>
        <Composer.Send
          renderPrimary={(primary) => (streaming ? primary : <View testID="voice" />)}
          stopTestID="stop"
          testID="send"
        />
      </Composer>
    );
    act(() => {
      renderer = create(control(false));
    });
    const tree = renderer!;
    expect(tree.root.findByProps({ testID: 'voice' })).toBeDefined();
    act(() => tree.update(control(true)));
    expect(withSpring).not.toHaveBeenCalled();
    expect(press(tree, 'stop').props.accessibilityLabel).toBe('Stop generating');
    expect(props.onStop).toHaveBeenCalledTimes(1);
    expect(props.onSend).not.toHaveBeenCalled();
  });

  it.each(['primary', 'beside-send'] as const)(
    'falls back to sending without a stop handler for %s',
    (stopPlacement) => {
      const onSend = jest.fn();
      const tree = render({ onSend, streaming: true, stopPlacement, value: 'Hello' });
      const button = pressSend(tree);

      expect(tree.root.findAllByProps({ accessibilityLabel: 'Stop generating' })).toHaveLength(0);
      expect(button.props.accessibilityLabel).toBe('Send message');
      expect(onSend).toHaveBeenCalledTimes(1);
    },
  );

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
    ['android', 'selection-highlight'],
    ['ios', 'muted-foreground'],
    ['web', 'secondary'],
  ] as const)('uses %s text selection colors from the theme', (platform, expected) => {
    jest.replaceProperty(Platform, 'OS', platform);
    const tree = render({ children: <Composer.Input /> });
    const { cursorColor, selectionColor } = tree.root.findByType(EnrichedMarkdownTextInput).props;

    expect(selectionColor).toBe(expected);
    expect(cursorColor).toBe('muted-foreground');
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

  it('resolves Composer.Input placeholder from text-muted-foreground with >=4.5:1 WCAG contrast', () => {
    render({ children: <Composer.Input placeholder="Write a message" testID="composer-input" /> });
    expect(useResolveClassNames as jest.Mock).toHaveBeenCalledWith('text-muted-foreground');
    expect(useResolveClassNames as jest.Mock).not.toHaveBeenCalledWith('text-foreground-tertiary');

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

  const findFocusArea = (tree: ReactTestRenderer, testID = 'composer-field-focus-area') =>
    tree.root
      .findAllByType('NativeBackgroundPress' as never)
      .find((node) => node.props.testID === testID)!;

  const readOverlayStyle = (tree: ReactTestRenderer, testID = 'composer-field-focus-area') => {
    const overlay = findFocusArea(tree, testID).parent!.parent!.parent!;
    return StyleSheet.flatten(overlay.props.style);
  };

  it('focuses an external-ref Composer.Input from unused field space without re-focusing while already focused', () => {
    const inputRef = createRef<ComposerInputHandle>();
    const onFocus = jest.fn();
    const onBlur = jest.fn();
    const tree = render({
      children: (
        <Composer.Editor
          active={false}
          expandLabel="Expand"
          field={
            <Composer.Input
              onBlur={onBlur}
              onFocus={onFocus}
              placeholder="Write a message"
              ref={inputRef}
            />
          }
        />
      ),
    });

    const pressArea = findFocusArea(tree);
    expect(pressArea.props.accessible).toBe(false);
    expect(pressArea.props.enabled).toBe(true);
    expect(pressArea.props.mode).toBe('background');
    expect(pressArea.parent?.parent?.parent?.props).toMatchObject({
      accessibilityElementsHidden: true,
      importantForAccessibility: 'no-hide-descendants',
    });

    act(() => pressArea.props.onBackgroundPress());
    expect(inputRef.current!.focus).toHaveBeenCalledTimes(1);

    act(() => tree.root.findByType(EnrichedMarkdownTextInput).props.onFocus?.());
    expect(onFocus).toHaveBeenCalledTimes(1);

    act(() => pressArea.props.onBackgroundPress());
    expect(inputRef.current!.focus).toHaveBeenCalledTimes(1);

    act(() => tree.root.findByType(EnrichedMarkdownTextInput).props.onBlur?.());
    expect(onBlur).toHaveBeenCalledTimes(1);

    act(() => pressArea.props.onBackgroundPress());
    expect(inputRef.current!.focus).toHaveBeenCalledTimes(2);
  });

  it('focuses an internal-ref Composer.Input and isolates registrations across sibling composers', () => {
    const secondRef = createRef<ComposerInputHandle>();
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(
        <>
          <Composer onChangeText={jest.fn()} onSend={jest.fn()} testID="first" value="">
            <Composer.Editor
              active={false}
              expandLabel="Expand"
              field={<Composer.Input placeholder="First" />}
            />
          </Composer>
          <Composer onChangeText={jest.fn()} onSend={jest.fn()} testID="second" value="">
            <Composer.Editor
              active={false}
              expandLabel="Expand"
              field={<Composer.Input placeholder="Second" ref={secondRef} />}
            />
          </Composer>
        </>,
      );
    });
    renderer = tree;

    const inputs = tree.root.findAllByType(EnrichedMarkdownTextInput);
    const firstInstance = inputs[0]!.props.ref.current as ComposerInputHandle;
    const firstArea = findFocusArea(tree, 'first-field-focus-area');
    const secondArea = findFocusArea(tree, 'second-field-focus-area');

    act(() => firstArea.props.onBackgroundPress());
    expect(firstInstance.focus).toHaveBeenCalledTimes(1);
    expect(secondRef.current!.focus).not.toHaveBeenCalled();

    act(() => secondArea.props.onBackgroundPress());
    expect(firstInstance.focus).toHaveBeenCalledTimes(1);
    expect(secondRef.current!.focus).toHaveBeenCalledTimes(1);
  });

  it('does not let an unmounting old input clear a newly mounted replacement input registration', () => {
    const firstRef = createRef<ComposerInputHandle>();
    const secondRef = createRef<ComposerInputHandle>();
    const renderInput = (key: string, ref: React.RefObject<ComposerInputHandle | null>) => (
      <Composer onChangeText={jest.fn()} onSend={jest.fn()} testID="composer" value="">
        <Composer.Input key={key} placeholder={key} ref={ref} />
      </Composer>
    );
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(renderInput('first', firstRef));
    });
    renderer = tree;
    const firstHandle = firstRef.current!;

    act(() => {
      tree.update(renderInput('second', secondRef));
    });
    const secondHandle = secondRef.current!;
    const pressArea = findFocusArea(tree);
    act(() => pressArea.props.onBackgroundPress());

    expect(firstHandle.focus).not.toHaveBeenCalled();
    expect(secondHandle.focus).toHaveBeenCalledTimes(1);

    act(() => {
      tree.update(
        <Composer onChangeText={jest.fn()} onSend={jest.fn()} testID="composer" value="">
          <Composer.Toolbar>
            <Composer.Send />
          </Composer.Toolbar>
        </Composer>,
      );
    });
    expect(() => act(() => findFocusArea(tree).props.onBackgroundPress())).not.toThrow();
    expect(secondHandle.focus).toHaveBeenCalledTimes(1);
  });

  it('moves one Stop control and its reserved space without resetting the focused field', () => {
    const inputRef = createRef<ComposerInputHandle>();
    const onStop = jest.fn();
    const onSend = jest.fn();
    const editor = (stopPlacement: ComposerProps['stopPlacement'], canSend = false) => (
      <Composer
        labels={{ send: 'Submit', stop: 'Cancel' }}
        onChangeText={jest.fn()}
        onSend={onSend}
        onStop={onStop}
        canSend={canSend}
        stopPlacement={stopPlacement}
        streaming
        testID="composer"
        value="Draft"
      >
        <Composer.Editor
          active={false}
          expandLabel="Expand"
          field={<Composer.Input ref={inputRef} />}
        >
          <Composer.EditorTrailing>
            <Composer.Send
              renderPrimary={(primary) => <View testID="primary">{primary}</View>}
              stopTestID="stop"
              testID="send"
            />
          </Composer.EditorTrailing>
        </Composer.Editor>
      </Composer>
    );
    act(() => {
      renderer = create(editor('primary'));
    });
    const tree = renderer!;
    const field = inputRef.current!;
    act(() => tree.root.findByType(EnrichedMarkdownTextInput).props.onFocus());
    const actions = () =>
      tree.root
        .findAll(
          (node) => typeof node.type === 'string' && node.props.accessibilityRole === 'button',
        )
        .filter((node) => node.props.testID === 'stop' || node.props.testID === 'send')
        .map(({ props }) => [
          props.testID,
          props.accessibilityLabel,
          props.accessibilityState.disabled,
        ]);
    expect(actions()).toEqual([['stop', 'Cancel', false]]);
    expect(readOverlayStyle(tree).right).toBe(50);
    act(() => tree.update(editor('beside-send')));
    expect(actions()).toEqual([
      ['stop', 'Cancel', false],
      ['send', 'Submit', true],
    ]);
    expect(readOverlayStyle(tree).right).toBe(90);
    expect(
      tree.root.findByProps({ testID: 'primary' }).findAllByProps({ testID: 'stop' }),
    ).toHaveLength(0);
    press(tree, 'send');
    expect(onSend).not.toHaveBeenCalled();
    press(tree, 'stop');
    expect(onStop).toHaveBeenCalledTimes(1);
    act(() => tree.update(editor('beside-send', true)));
    press(tree, 'send');
    expect(onSend).toHaveBeenCalledTimes(1);
    act(() => tree.update(editor('primary')));
    expect(actions()).toEqual([['stop', 'Cancel', false]]);
    expect(readOverlayStyle(tree).right).toBe(50);
    press(tree, 'stop');
    expect(onStop).toHaveBeenCalledTimes(2);
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(inputRef.current).toBe(field);
    act(() => findFocusArea(tree).props.onBackgroundPress());
    expect(field.focus).not.toHaveBeenCalled();
    expect(field.blur).not.toHaveBeenCalled();
    expect(field.setValue).not.toHaveBeenCalled();
    expect(field.setSelection).not.toHaveBeenCalled();
  });

  it.each([undefined, 1])(
    'keeps the field and editor independent of button updates (resting override: %s)',
    (restingTrailingActionCount) => {
      const onRender = jest.fn();
      const props = {
        onChangeText: jest.fn(),
        onSend: jest.fn(),
        onStop: jest.fn(),
        streaming: true,
        testID: 'composer',
        value: 'Draft',
        children: (
          <Profiler id="editor" onRender={onRender}>
            <Composer.Editor
              active={false}
              expandLabel="Expand"
              field={<Composer.Input />}
              restingTrailingActionCount={restingTrailingActionCount}
            />
          </Profiler>
        ),
      };
      const tree = render(props);
      expect(readOverlayStyle(tree).right).toBe(50);
      onRender.mockClear();
      act(() => tree.update(<Composer {...props} canSend={false} labels={{ send: 'Submit' }} />));
      expect(onRender).not.toHaveBeenCalled();
      act(() => tree.update(<Composer {...props} streaming={false} />));
      expect(onRender).not.toHaveBeenCalled();
      expect(readOverlayStyle(tree).right).toBe(50);

      act(() => tree.update(<Composer {...props} stopPlacement="beside-send" />));
      expect(readOverlayStyle(tree).right).toBe(restingTrailingActionCount === 1 ? 50 : 90);
      if (restingTrailingActionCount === 1) expect(onRender).not.toHaveBeenCalled();
    },
  );

  it('bounds Composer.Editor focus geometry to unused field space across resting slots, accessories, and active mode', () => {
    const renderEditor = (props: {
      active: boolean;
      compactAccessory?: React.ReactNode;
      restingTrailingActionCount?: number;
    }) => (
      <Composer onChangeText={jest.fn()} onSend={jest.fn()} testID="composer" value="">
        <Composer.Editor
          active={props.active}
          compactAccessory={props.compactAccessory}
          expandLabel="Expand"
          field={<Composer.Input placeholder="Write a message" />}
          restingTrailingActionCount={props.restingTrailingActionCount}
        />
      </Composer>
    );

    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(renderEditor({ active: false, restingTrailingActionCount: 1 }));
    });
    renderer = tree;
    // Resting pill: 32pt field + 9pt top + 9pt bottom = 50pt; clears leading (10+40) and trailing (10+40).
    expect(readOverlayStyle(tree)).toMatchObject({ height: 50, left: 50, right: 50, top: 0 });

    act(() => {
      tree.update(renderEditor({ active: false, restingTrailingActionCount: 2 }));
    });
    expect(readOverlayStyle(tree)).toMatchObject({ height: 50, left: 50, right: 90, top: 0 });

    act(() => {
      tree.update(
        renderEditor({
          active: false,
          compactAccessory: <View testID="compact-accessory" />,
          restingTrailingActionCount: 1,
        }),
      );
    });
    expect(readOverlayStyle(tree)).toMatchObject({ height: 50, left: 90, right: 50, top: 0 });

    // Accessories mounted above the editor shift editor layout.y past surfacePaddingTop (9).
    const editorContainer = tree.root
      .findAllByType(View)
      .find((node) => node.props.className === 'relative overflow-hidden' && node.props.onLayout);
    act(() => {
      editorContainer!.props.onLayout({ nativeEvent: { layout: { height: 32, y: 64 } } });
    });
    expect(readOverlayStyle(tree)).toMatchObject({ height: 41, left: 90, right: 50, top: 64 });

    // Active mode spans full field width without encroaching on the bottom toolbar row.
    act(() => {
      tree.update(renderEditor({ active: true, restingTrailingActionCount: 1 }));
    });
    expect(readOverlayStyle(tree)).toMatchObject({ height: 32, left: 10, right: 10, top: 64 });
  });

  it('bounds standalone Composer.Input focus geometry without covering accessories or toolbar', () => {
    const inputRef = createRef<ComposerInputHandle>();
    const tree = render({
      children: (
        <>
          <Composer.Input placeholder="Prompt" ref={inputRef} />
          <Composer.Toolbar>
            <Composer.Send />
          </Composer.Toolbar>
        </>
      ),
    });

    const wrapper = tree.root.findByType(TextInputWrapper);
    act(() => {
      wrapper.props.onLayout?.({ nativeEvent: { layout: { height: 28, y: 9 } } });
    });
    expect(readOverlayStyle(tree)).toMatchObject({ height: 37, left: 10, right: 10, top: 0 });

    act(() => {
      wrapper.props.onLayout?.({ nativeEvent: { layout: { height: 28, y: 52 } } });
    });
    expect(readOverlayStyle(tree)).toMatchObject({ height: 28, left: 10, right: 10, top: 52 });

    act(() => {
      findFocusArea(tree).props.onBackgroundPress();
    });
    expect(inputRef.current!.focus).toHaveBeenCalledTimes(1);
  });

  test.each([
    { gpu: false, view: true },
    { gpu: true, view: false },
    { gpu: true, view: true },
  ])(
    'uses a subtle Android shadow layer without a dark glass outline (GPU $gpu, view $view)',
    ({ gpu, view }) => {
      jest.replaceProperty(Platform, 'OS', 'android');
      mockAndroidGpu = gpu;
      mockAndroidGlassView = view;
      act(() => {
        renderer = create(
          <LiquidBackdropScope backdropId="chat">
            <Composer onChangeText={jest.fn()} onSend={jest.fn()} value="">
              <View />
            </Composer>
          </LiquidBackdropScope>,
        );
      });
      const shadowLayer = renderer!.root.find(
        (node) =>
          node.type === View &&
          node.props.className ===
            'shadow-sm shadow-constant-black/8 dark:shadow-constant-black/35',
      );
      expect(shadowLayer.props.pointerEvents).toBe('none');
      expect(StyleSheet.flatten(shadowLayer.props.style)).toMatchObject({
        borderRadius: surfaceRadius,
        opacity: 1,
      });
      const outlines = renderer!.root.findAll(
        (node) => node.type === View && node.props.className === 'border-border-selected',
      );
      expect(outlines).toHaveLength(0);
    },
  );

  it('clips and shifts Android Composer surface and content while Composer.Editor holds an active morph', () => {
    const originalOS = Platform.OS;
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    const observedMorph: { current: React.ContextType<typeof ComposerMorphContext> } = {
      current: null,
    };
    function MorphObserver() {
      observedMorph.current = use(ComposerMorphContext);
      return null;
    }
    try {
      const renderAndroidEditor = (active: boolean) => (
        <Composer onChangeText={jest.fn()} onSend={jest.fn()} testID="composer" value="">
          <MorphObserver />
          <Composer.Editor
            active={active}
            expandLabel="Expand"
            field={<Composer.Input placeholder="Write a message" />}
          />
        </Composer>
      );
      let tree!: ReactTestRenderer;
      act(() => {
        tree = create(renderAndroidEditor(false));
      });
      renderer = tree;

      const surfaceShell = () =>
        tree.root.find((node) => node.type === View && node.props.pointerEvents === 'auto');
      const shadowLayer = () =>
        tree.root.find(
          (node) =>
            node.type === View &&
            node.props.className ===
              'shadow-sm shadow-constant-black/8 dark:shadow-constant-black/35',
        );
      // At rest, Android surface stays unclipped while the subtle shadow layer stays visible.
      expect(StyleSheet.flatten(surfaceShell().props.style).overflow).toBeUndefined();
      expect(StyleSheet.flatten(shadowLayer().props.style).opacity).toBe(1);
      expect(observedMorph.current?.isMorphHeldSignal.get()).toBe(false);

      // Entering active editing holds the morph clip on Android without remounting SurfaceFrame;
      // while morphShift > 0 the shadow fades out so the taller frame never casts a floating halo,
      // then returns once the morph settles (morphShift === 0).
      act(() => {
        tree.update(renderAndroidEditor(true));
      });
      expect(StyleSheet.flatten(surfaceShell().props.style).overflow).toBe('hidden');
      expect(observedMorph.current?.isMorphHeldSignal.get()).toBe(true);
      expect(observedMorph.current?.morphShift.get()).toBe(42);
      expect(StyleSheet.flatten(shadowLayer().props.style).opacity).toBe(0);

      observedMorph.current?.morphShift.set(0);
      act(() => {
        tree.update(renderAndroidEditor(true));
      });
      expect(StyleSheet.flatten(shadowLayer().props.style).opacity).toBe(1);
    } finally {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: originalOS });
    }
  });

  it('keeps morph state local to Composer.Editor on iOS without publishing ComposerMorphContext updates', () => {
    const originalOS = Platform.OS;
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
    const observedMorphValues: unknown[] = [];
    let setActive!: (next: boolean) => void;
    function MorphProbe() {
      observedMorphValues.push(use(ComposerMorphContext));
      return null;
    }
    function LocalEditor() {
      const [active, setLocalActive] = useState(false);
      setActive = setLocalActive;
      return (
        <Composer.Editor
          active={active}
          expandLabel="Expand"
          field={<Composer.Input placeholder="Write a message" />}
        />
      );
    }
    try {
      let tree!: ReactTestRenderer;
      act(() => {
        tree = create(
          <Composer onChangeText={jest.fn()} onSend={jest.fn()} testID="composer" value="">
            <MorphProbe />
            <LocalEditor />
          </Composer>,
        );
      });
      renderer = tree;
      expect(observedMorphValues).toEqual([null]);

      act(() => setActive(true));
      act(() => setActive(false));
      expect(observedMorphValues).toEqual([null]);
    } finally {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: originalOS });
    }
  });
});
