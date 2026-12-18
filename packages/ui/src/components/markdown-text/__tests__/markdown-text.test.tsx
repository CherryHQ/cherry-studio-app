import { createElement, memo, type ReactElement } from 'react';
import { Platform } from 'react-native';
import { StreamdownText } from 'react-native-streamdown';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useCSSVariable } from 'uniwind';

import {
  streamingAppends,
  streamingSamples,
} from '../../../../stories/message-parts/streaming-replay';
import { MarkdownStyleProvider, MarkdownText } from '../components/markdown-text';

jest.mock('react-native-enriched-markdown', () => {
  const { createElement } = jest.requireActual('react');
  return {
    EnrichedMarkdownText: (props: object) => createElement('EnrichedMarkdownText', props),
  };
});

jest.mock('react-native-streamdown', () => {
  const { createElement } = jest.requireActual('react');
  return { StreamdownText: jest.fn((props: object) => createElement('StreamdownText', props)) };
});

jest.mock('@cherrystudio/app-icons/icons/maximize', () => {
  const { createElement } = jest.requireActual('react');
  return (props: object) => createElement('MaximizeIcon', props);
});

let mockTheme = 'light';

jest.mock('uniwind', () => ({
  useCSSVariable: jest.fn((names: string[]) =>
    names.map((name) =>
      name === '--font-mono' ? 'GeistMono-Regular' : name.replace('--color-', ''),
    ),
  ),
  useResolveClassNames: (name: string) =>
    (
      ({
        'rounded-xl': { borderRadius: 12 },
        'rounded-sm': { borderRadius: 4 },
        'font-semibold': { fontWeight: 600 },
        'font-medium': { fontWeight: 500 },
      }) as Record<string, object>
    )[name] ?? {},
  useUniwind: () => ({ theme: mockTheme }),
}));

describe('MarkdownText', () => {
  beforeEach(() => {
    mockTheme = 'light';
    jest.mocked(useCSSVariable).mockClear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test.each([
    ['android', 'selection-highlight'],
    ['ios', 'muted-foreground'],
    ['web', 'secondary'],
  ] as const)('uses %s text selection colors from the theme', (platform, expected) => {
    jest.replaceProperty(Platform, 'OS', platform);
    const renderer = render(
      <MarkdownText
        accessibilityLabels={{ codeBlock: { unwrap: 'Disable wrap', wrap: 'Wrap lines' } }}
        fontSizeStep={0}
        markdown="Select this text"
        onLinkPress={jest.fn()}
      />,
    );
    const { accessibilityLabels, markdownStyle, selectionColor, selectionHandleColor } =
      renderer.root.findByType('EnrichedMarkdownText').props;

    expect(accessibilityLabels).toEqual({
      codeBlock: { unwrap: 'Disable wrap', wrap: 'Wrap lines' },
    });
    expect(selectionColor).toBe(expected);
    expect(selectionHandleColor).toBe('muted-foreground');
    expect(markdownStyle.h1.fontWeight).toBe('600');
    expect(markdownStyle.list.markerFontWeight).toBe('500');
    expect(markdownStyle.codeBlock.borderRadius).toBe(12);
    expect(markdownStyle.table.borderRadius).toBe(12);
    expect(markdownStyle.table.headerBackgroundColor).toBe('secondary');
    expect(markdownStyle.highlight.backgroundColor).toBe('secondary');
    act(() => renderer.unmount());
  });

  test('shares theme subscriptions and style objects across mounted Markdown messages', () => {
    const onLinkPress = jest.fn();
    const tree = (fontSizeStep: 0 | 2) => (
      <MarkdownStyleProvider>
        <MarkdownText
          citationLinkPrefix="cite:"
          fontSizeStep={fontSizeStep}
          markdown="First"
          onLinkPress={onLinkPress}
        />
        <MarkdownText
          citationLinkPrefix="cite:"
          fontSizeStep={fontSizeStep}
          markdown="Second"
          onLinkPress={onLinkPress}
        />
      </MarkdownStyleProvider>
    );
    const renderer = render(tree(0));
    const styles = () =>
      renderer.root.findAllByType('EnrichedMarkdownText').map((node) => node.props.markdownStyle);
    expect(useCSSVariable).toHaveBeenCalledTimes(1);
    const [initial, second] = styles();
    expect(initial).toBe(second);
    expect(initial.linkVariants).toEqual({ '^cite:': { color: 'foreground-tertiary' } });

    mockTheme = 'dark';
    act(() => renderer.update(tree(0)));
    expect(useCSSVariable).toHaveBeenCalledTimes(2);
    const [dark, secondDark] = styles();
    expect(dark).toBe(secondDark);
    expect(dark).not.toBe(initial);
    expect(dark.codeBlock.syntaxColors).not.toEqual(initial.codeBlock.syntaxColors);

    act(() => renderer.update(tree(2)));
    const [large, secondLarge] = styles();
    expect(large).toBe(secondLarge);
    expect(large.paragraph.fontSize).toBeGreaterThan(dark.paragraph.fontSize);
    act(() => renderer.update(tree(0)));
    expect(styles()[0]).toBe(dark);
    act(() => renderer.unmount());
  });

  test.each([
    [true, 'StreamdownText', 'EnrichedMarkdownText'],
    [false, 'EnrichedMarkdownText', 'StreamdownText'],
  ] as const)(
    'isStreaming=%p uses %s with shared typography',
    (isStreaming, expected, excluded) => {
      const onLinkPress = jest.fn();
      const renderer = render(
        <MarkdownText
          fontSizeStep={2}
          isStreaming={isStreaming}
          markdown="Hello"
          onLinkPress={onLinkPress}
        />,
      );
      const props = renderer.root.findByType(expected).props;

      expect(props).toEqual(
        expect.objectContaining({
          allowTrailingMargin: false,
          flavor: 'github',
          markdown: 'Hello',
          md4cFlags: { latexMath: true, superscript: true, underline: false },
          selectable: true,
          streamingAnimation: isStreaming,
        }),
      );
      expect(props.markdownStyle).toEqual(
        expect.objectContaining({
          paragraph: expect.objectContaining({
            color: 'foreground',
            fontSize: 20,
            lineHeight: 28,
            marginBottom: 12,
            marginTop: 0,
          }),
          h1: expect.objectContaining({ color: 'foreground', fontSize: 32, lineHeight: 40 }),
          h2: expect.objectContaining({
            color: 'foreground',
            fontSize: 24,
            lineHeight: 32,
            marginBottom: 8,
            marginTop: 0,
          }),
          list: expect.objectContaining({
            fontSize: 20,
            gapWidth: 10,
            lineHeight: 28,
            marginLeft: 8,
            marginTop: 0,
            markerMinWidth: 30,
          }),
          code: expect.objectContaining({
            backgroundColor: 'inline-code',
            borderColor: 'inline-code',
            color: 'inline-code-foreground',
            fontFamily: 'GeistMono-Regular',
            fontSize: 18,
          }),
          codeBlock: expect.objectContaining({
            backgroundColor: 'code-block',
            borderColor: 'border',
            color: 'foreground',
            fontFamily: 'GeistMono-Regular',
            fontSize: 18,
            lineHeight: 28,
          }),
          math: expect.objectContaining({
            backgroundColor: 'transparent',
            color: 'foreground',
            fontSize: 20,
            marginBottom: 12,
            marginTop: 0,
            padding: 12,
            textAlign: 'center',
          }),
          superscript: { baselineOffsetScale: 0.3, fontScale: 0.75 },
        }),
      );
      expect(renderer.root.findAllByType(excluded)).toHaveLength(0);

      act(() => props.onLinkPress({ url: 'https://cherry-ai.com' }));
      expect(onLinkPress).toHaveBeenCalledWith('https://cherry-ai.com');
    },
  );

  test.each([
    [true, 'StreamdownText'],
    [false, 'EnrichedMarkdownText'],
  ] as const)(
    'keeps the link handler stable on content updates with isStreaming=%p',
    (isStreaming, component) => {
      const onLinkPress = jest.fn();
      const tree = (markdown: string, handler = onLinkPress) => (
        <MarkdownText
          fontSizeStep={0}
          isStreaming={isStreaming}
          markdown={markdown}
          onLinkPress={handler}
        />
      );
      const renderer = render(tree('First'));
      const linkHandler = () => renderer.root.findByType(component).props.onLinkPress;
      const initialHandler = linkHandler();

      act(() => renderer.update(tree('Updated')));
      expect(linkHandler()).toBe(initialHandler);

      const nextOnLinkPress = jest.fn();
      act(() => renderer.update(tree('Updated', nextOnLinkPress)));
      act(() => linkHandler()({ url: 'https://cherry-ai.com' }));
      expect(nextOnLinkPress).toHaveBeenCalledWith('https://cherry-ai.com');
      expect(onLinkPress).not.toHaveBeenCalled();
      act(() => renderer.unmount());
    },
  );

  test.each(['light', 'dark'] as const)('%s mode highlights code with its own palette', (mode) => {
    mockTheme = mode;
    const renderer = render(
      <MarkdownText fontSizeStep={0} markdown="Hello" onLinkPress={jest.fn()} />,
    );
    const { syntaxColors } =
      renderer.root.findByType('EnrichedMarkdownText').props.markdownStyle.codeBlock;

    expect(syntaxColors).toEqual(
      expect.objectContaining({
        comment: 'muted-foreground',
        keyword: mode === 'dark' ? '#C792EA' : '#A626A4',
      }),
    );
  });

  test('renders citation links in a low-emphasis neutral, apart from other links', () => {
    const renderer = render(
      <MarkdownText
        citationLinkPrefix="cite:"
        fontSizeStep={0}
        markdown="Claim [1](cite:https%3A%2F%2Fexample.com)"
        onLinkPress={jest.fn()}
      />,
    );
    const { link, linkVariants } =
      renderer.root.findByType('EnrichedMarkdownText').props.markdownStyle;

    expect(link).toEqual({ color: 'link', underline: false });
    expect(linkVariants).toEqual({ '^cite:': { color: 'foreground-tertiary' } });
  });

  test.each([
    [true, 'StreamdownText'],
    [false, 'EnrichedMarkdownText'],
  ] as const)('normalizes TeX formulas for isStreaming=%p', (isStreaming, component) => {
    const renderer = render(
      <MarkdownText
        fontSizeStep={0}
        isStreaming={isStreaming}
        markdown={'Inline \\(x\\).\n\n\\[\nE\n= 1\n\\]'}
        onLinkPress={jest.fn()}
      />,
    );

    expect(renderer.root.findByType(component).props.markdown).toBe('Inline $x$.\n\n$$ E = 1 $$');
    act(() => renderer.unmount());
  });

  test.each([
    ['with the last text update', 'Partial', 'Complete'],
    ['with an incomplete formula', String.raw`Partial \[E =`, String.raw`Partial \[E =`],
    [
      'without another text update',
      '| Item |\n| --- |\n| Final row',
      '| Item |\n| --- |\n| Final row',
    ],
  ])('settles the native tail %s without remounting the renderer', (_label, partial, complete) => {
    const onLinkPress = jest.fn();
    const renderer = render(
      <MarkdownText fontSizeStep={0} isStreaming markdown={partial} onLinkPress={onLinkPress} />,
    );
    const block = renderer.root.findByType('StreamdownText');
    expect(block.props.streamingAnimation).toBe(true);

    act(() => {
      renderer.update(
        <MarkdownText
          fontSizeStep={0}
          isStreaming={false}
          markdown={complete}
          onLinkPress={onLinkPress}
        />,
      );
    });

    expect(renderer.root.findByType('StreamdownText')).toBe(block);
    expect(block.props.markdown).toBe(complete);
    expect(block.props.streamingAnimation).toBe(false);
    expect(renderer.root.findAllByType('EnrichedMarkdownText')).toHaveLength(0);

    act(() => renderer.unmount());
  });

  test('keeps Mermaid fences as code blocks without a diagram presenter', () => {
    const markdown = 'Intro\n\n```mermaid\nflowchart LR\nA --> B\n```\n';
    const renderer = render(
      <MarkdownText fontSizeStep={0} markdown={markdown} onLinkPress={jest.fn()} />,
    );

    expect(renderer.root.findByType('EnrichedMarkdownText').props.markdown).toBe(markdown);
    act(() => renderer.unmount());
  });

  test('remounts mounted EnrichedMarkdownText with fresh colors when switching Light and Dark themes', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const mockColorsByTheme: Record<string, Record<string, string>> = {
      dark: {
        '--color-foreground': '#ededed',
        '--color-inline-code': 'rgba(255,255,255,0.07)',
        '--color-inline-code-foreground': '#00c753',
        '--color-selection-highlight': 'rgba(255,255,255,0.24)',
      },
      light: {
        '--color-foreground': '#171717',
        '--color-inline-code': 'rgba(0,0,0,0.05)',
        '--color-inline-code-foreground': '#008a3c',
        '--color-selection-highlight': 'rgba(0,0,0,0.21)',
      },
    };
    jest
      .mocked(useCSSVariable)
      .mockImplementation((names) =>
        (Array.isArray(names) ? names : [names]).map((name) =>
          name === '--font-mono'
            ? 'GeistMono-Regular'
            : (mockColorsByTheme[mockTheme]?.[name] ?? name.replace('--color-', '')),
        ),
      );
    const onLinkPress = jest.fn();
    const MemoRow = memo(function MemoRow({ markdown }: { markdown: string }) {
      return <MarkdownText fontSizeStep={0} markdown={markdown} onLinkPress={onLinkPress} />;
    });
    const tree = (markdown: string) => (
      <MarkdownStyleProvider>
        <MemoRow markdown={markdown} />
        <MemoRow markdown="Sibling message" />
      </MarkdownStyleProvider>
    );

    mockTheme = 'dark';
    const renderer = render(tree('Hello `code`'));
    const [darkInstance, darkSibling] = renderer.root.findAllByType('EnrichedMarkdownText');
    expect(darkInstance.props.markdownStyle).toBe(darkSibling.props.markdownStyle);
    expect(darkInstance.props.markdownStyle.paragraph.color).toBe('#ededed');
    expect(darkInstance.props.markdownStyle.code.backgroundColor).toBe('rgba(255,255,255,0.07)');
    expect(darkInstance.props.markdownStyle.code.color).toBe('#00c753');
    expect(darkInstance.props.selectionColor).toBe('rgba(255,255,255,0.24)');

    // Same-theme content updates keep the same native view instance and cached style object.
    act(() => renderer.update(tree('Hello `code` updated')));
    const [darkUpdated] = renderer.root.findAllByType('EnrichedMarkdownText');
    expect(darkUpdated).toBe(darkInstance);
    expect(darkUpdated.props.markdownStyle).toBe(darkInstance.props.markdownStyle);

    // Dark -> Light switch remounts native views with fresh light-mode colors across memo rows.
    mockTheme = 'light';
    act(() => renderer.update(tree('Hello `code` updated')));
    const [lightInstance, lightSibling] = renderer.root.findAllByType('EnrichedMarkdownText');
    expect(lightInstance).not.toBe(darkInstance);
    expect(lightInstance.props.markdownStyle).toBe(lightSibling.props.markdownStyle);
    expect(lightInstance.props.markdownStyle.paragraph.color).toBe('#171717');
    expect(lightInstance.props.markdownStyle.code.backgroundColor).toBe('rgba(0,0,0,0.05)');
    expect(lightInstance.props.markdownStyle.code.color).toBe('#008a3c');
    expect(lightInstance.props.selectionColor).toBe('rgba(0,0,0,0.21)');

    // Light -> Dark switch round-trips cleanly back to dark-mode colors.
    mockTheme = 'dark';
    act(() => renderer.update(tree('Hello `code` updated')));
    const [darkAgain] = renderer.root.findAllByType('EnrichedMarkdownText');
    expect(darkAgain).not.toBe(lightInstance);
    expect(darkAgain.props.markdownStyle.paragraph.color).toBe('#ededed');
    expect(darkAgain.props.markdownStyle.code.backgroundColor).toBe('rgba(255,255,255,0.07)');
    expect(darkAgain.props.selectionColor).toBe('rgba(255,255,255,0.24)');

    act(() => renderer.unmount());
  });

  test('keeps streaming source out of native Markdown until the card is ready', () => {
    const renderBlock = Object.assign(
      jest.fn(({ fallback, isStreaming }) => (isStreaming ? fallback : <>Card</>)),
      { streamingFallback: <>Preparing</> },
    );
    const make = (markdown: string) => (
      <MarkdownText
        fontSizeStep={0}
        markdown={markdown}
        isStreaming
        onLinkPress={jest.fn()}
        blockRenderers={{ 'openui-lang': renderBlock }}
      />
    );
    const renderer = render(make('Intro\n~~~openui-lang\n$days = 2'));
    expect(renderer.root.findAllByType('StreamdownText').map((n) => n.props.markdown)).toEqual([
      'Intro\n',
    ]);
    expect(JSON.stringify(renderer.toJSON())).toContain('Preparing');
    expect(renderBlock).toHaveBeenCalledWith(
      expect.objectContaining({
        blockKey: 'block:openui-lang:0',
        source: '$days = 2',
        isStreaming: true,
      }),
    );
    act(() => renderer.update(make('Intro\n~~~openui-lang\n$days = 2\n~~~\nAfter')));
    expect(renderBlock).toHaveBeenCalledWith(
      expect.objectContaining({ source: '$days = 2\n', isStreaming: false }),
    );
    expect(renderer.root.findAllByType('StreamdownText').map((n) => n.props.markdown)).toEqual([
      'Intro\n',
      'After',
    ]);
    act(() => renderer.unmount());
  });

  test('passes the registered renderer its own native fallback and leaves unknown fences alone', () => {
    const first = '```constructor\nexample\n```\n';
    const second = '~~~OpenUI-Lang\nunknown()\n~~~';
    const renderBlock = jest.fn(({ fallback }: { fallback: ReactElement }) => fallback);
    const renderer = render(
      <MarkdownText
        fontSizeStep={0}
        markdown={first + second}
        onLinkPress={jest.fn()}
        blockRenderers={{ 'openui-lang': renderBlock }}
      />,
    );
    expect(renderBlock).toHaveBeenCalledWith(
      expect.objectContaining({ blockKey: 'block:openui-lang:0', source: 'unknown()\n' }),
    );
    expect(
      renderer.root.findAllByType('EnrichedMarkdownText').map((text) => text.props.markdown),
    ).toEqual([first, second]);
    act(() => renderer.unmount());
  });

  test('reuses completed prose and only sends the growing tail to the streaming renderer', () => {
    const prefix = '清晰可读的段落。'.repeat(540) + '\n\n';
    const props = {
      fontSizeStep: 0,
      onLinkPress: jest.fn(),
      blockRenderers: { mermaid: jest.fn() },
    } as const;
    const view = (text: string, live = true) => (
      <MarkdownText {...props} isStreaming={live} markdown={text} />
    );
    const renderer = render(view(prefix));
    const blocks = () => renderer.root.findAllByType('StreamdownText');
    const first = blocks()[0];
    act(() => renderer.update(view(prefix + '正文')));
    expect(blocks().map((b) => [b.props.markdown, b.props.streamingAnimation])).toEqual([
      [prefix, false],
      ['正文', true],
    ]);
    expect(blocks()[0]).toBe(first);
    const tail = blocks()[1];
    jest.mocked(StreamdownText).mockClear();
    act(() => renderer.update(view(prefix + '正文继续')));
    expect(jest.mocked(StreamdownText).mock.calls.map(([props]) => props.markdown)).toEqual([
      '正文继续',
    ]);
    expect(blocks()[1]).toBe(tail);
    act(() => renderer.update(view(prefix + '正文继续', false)));
    expect(blocks()[0]).toBe(first);
    expect(blocks()[1]).toBe(tail);
    expect(blocks().every((b) => b.props.selectable && !b.props.streamingAnimation)).toBe(true);
    expect(
      blocks()
        .map((b) => b.props.markdown)
        .join(''),
    ).toBe(prefix + '正文继续');
    act(() => renderer.update(view('替换后的正文')));
    expect(blocks().map((b) => b.props.markdown)).toEqual(['替换后的正文']);
    act(() => renderer.unmount());
  });

  test.each(Object.entries(streamingSamples))(
    'bounds repeated layout input for the %s device replay',
    (name, initial) => {
      const props = {
        fontSizeStep: 0,
        onLinkPress: jest.fn(),
        blockRenderers: { mermaid: jest.fn() },
      } as const;
      const view = (markdown: string, live = true) => (
        <MarkdownText {...props} isStreaming={live} markdown={markdown} />
      );
      let text = initial;
      const renderer = render(view(text));
      const blocks = () => renderer.root.findAllByType('StreamdownText');
      const first = blocks()[0];
      const calls = jest.mocked(StreamdownText);
      calls.mockClear();
      for (const chunk of streamingAppends) {
        text += chunk;
        act(() => renderer.update(view(text)));
        expect(
          blocks()
            .map((block) => block.props.markdown)
            .join(''),
        ).toBe(text);
      }
      act(() => renderer.update(view(text, false)));
      expect(blocks()[0]).toBe(first);
      expect(
        blocks()
          .map((block) => block.props.markdown)
          .join(''),
      ).toBe(text);
      // Include the final render and any page transitions in the budget. Count actual
      // renderer input, so reparsing an unchanged page fails even on a fast machine.
      const units = calls.mock.calls.reduce((sum, [props]) => sum + props.markdown.length, 0);
      if (process.env.STREAMING_METRICS === '1') {
        process.stdout.write(
          JSON.stringify({ sample: name, calls: calls.mock.calls.length, units }) + '\n',
        );
      }
      expect(units).toBeLessThanOrEqual(5_000 * streamingAppends.length);
      act(() => renderer.unmount());
    },
  );

  test('presents a completed streamed fence without remounting the text before it', () => {
    const renderMermaid = jest.fn(({ source }: { source: string }) => (
      <MermaidDiagram source={source} />
    ));
    const intro = 'Intro\n\n';
    const fence = '```mermaid\nflowchart LR\nA --> B\n```';
    const renderer = render(
      <MarkdownText
        fontSizeStep={0}
        isStreaming
        markdown={`${intro}${fence}`}
        onLinkPress={jest.fn()}
        blockRenderers={{ mermaid: renderMermaid }}
      />,
    );
    const [streamed] = renderer.root.findAllByType('StreamdownText');
    expect(renderMermaid).not.toHaveBeenCalled();

    act(() => {
      renderer.update(
        <MarkdownText
          fontSizeStep={0}
          isStreaming
          markdown={`${intro}${fence}\nAfter`}
          onLinkPress={jest.fn()}
          blockRenderers={{ mermaid: renderMermaid }}
        />,
      );
    });

    const texts = renderer.root.findAllByType('StreamdownText');
    expect(texts[0]).toBe(streamed);
    expect(texts.map((text) => [text.props.markdown, text.props.streamingAnimation])).toEqual([
      [intro, false],
      ['After', true],
    ]);
    expect(renderer.root.findByType('MermaidDiagram').props.source).toBe('flowchart LR\nA --> B\n');
    act(() => renderer.unmount());
  });

  test('explicitly disabling native selection suppresses menu items and clearing the override restores them', () => {
    const onSelectionAction = jest.fn();
    const renderer = render(
      <MarkdownText
        fontSizeStep={0}
        markdown="Browsing text"
        onLinkPress={jest.fn()}
        selectable={false}
        selectionAction={{ label: 'Quote', onPress: onSelectionAction }}
      />,
    );
    const browsingProps = renderer.root.findByType('EnrichedMarkdownText').props;
    expect(browsingProps.selectable).toBe(false);
    expect(browsingProps.contextMenuItems).toBeUndefined();

    act(() => {
      renderer.update(
        <MarkdownText
          fontSizeStep={0}
          markdown="Browsing text"
          onLinkPress={jest.fn()}
          selectionAction={{ label: 'Quote', onPress: onSelectionAction }}
        />,
      );
    });
    const selectableProps = renderer.root.findByType('EnrichedMarkdownText').props;
    expect(selectableProps.selectable).toBe(true);
    expect(selectableProps.contextMenuItems).toHaveLength(1);
    act(() => selectableProps.contextMenuItems[0].onPress({ text: 'Browsing' }));
    expect(onSelectionAction).toHaveBeenCalledWith('Browsing');
    act(() => renderer.unmount());
  });

  test('renders referenced links in split tables and expands only the raw table source', () => {
    const onExpandTable = jest.fn();
    const tableMarkdown = '| Metric | Value |\n| --- | ---: |\n| [Docs][d] | 42ms |';
    const renderer = render(
      <MarkdownText
        accessibilityLabels={{ table: { expand: 'Expand table' } }}
        fontSizeStep={0}
        markdown={`Intro\n\n${tableMarkdown}\n\n[d]: https://example.org/docs`}
        onExpandTable={onExpandTable}
        onLinkPress={jest.fn()}
      />,
    );

    const renderedTable = renderer.root.findAllByType('EnrichedMarkdownText')[1].props.markdown;
    expect(renderedTable).toContain('[D]: <https://example.org/docs>');
    expect(renderedTable).toContain(tableMarkdown);
    const trigger = renderer.root.findByProps({ testID: 'markdown-table-expand' });
    expect(trigger.props.accessibilityLabel).toBe('Expand table');
    expect(trigger.findByType('MaximizeIcon' as never)).toBeDefined();
    expect(trigger.findAllByType('Text' as never)).toHaveLength(0);
    act(() => trigger.props.onPress());
    expect(onExpandTable).toHaveBeenCalledWith({
      markdown: tableMarkdown,
      tableKey: 'table:0',
    });
    act(() => renderer.unmount());
  });
});

function MermaidDiagram(props: { source: string }) {
  return createElement('MermaidDiagram', props);
}

function render(element: ReactElement): ReactTestRenderer {
  let renderer: ReactTestRenderer | undefined;
  act(() => {
    renderer = create(element);
  });
  if (!renderer) {
    throw new Error('Renderer was not created');
  }
  return renderer;
}
