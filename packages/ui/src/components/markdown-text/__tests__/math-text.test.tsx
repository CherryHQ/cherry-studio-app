import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useResolveClassNames, useUniwind } from 'uniwind';

import { CardMathText } from '../components/math-text';

let mockTheme = 'light';
let mockResolvedStyles: Record<string, object> = {
  'text-base text-foreground': { color: '#111111', fontSize: 16, lineHeight: 24 },
  'text-sm text-foreground': { color: '#222222', fontSize: 14, lineHeight: 20 },
  'text-sm font-medium text-foreground': {
    color: '#222222',
    fontSize: 14,
    fontWeight: 500,
    lineHeight: 20,
  },
  'text-xs text-muted-foreground': { color: '#666666', fontSize: 13, lineHeight: 18 },
};

jest.mock('react-native-enriched-markdown', () => {
  const { createElement } = jest.requireActual('react');
  return {
    EnrichedMarkdownText: (props: object) => createElement('EnrichedMarkdownText', props),
  };
});

jest.mock('uniwind', () => ({
  useResolveClassNames: jest.fn((className: string) => mockResolvedStyles[className] ?? {}),
  useUniwind: jest.fn(() => ({ theme: mockTheme })),
}));

let renderer: ReactTestRenderer;

beforeEach(() => {
  mockTheme = 'light';
  mockResolvedStyles = {
    'text-base text-foreground': { color: '#111111', fontSize: 16, lineHeight: 24 },
    'text-sm text-foreground': { color: '#222222', fontSize: 14, lineHeight: 20 },
    'text-sm font-medium text-foreground': {
      color: '#222222',
      fontSize: 14,
      fontWeight: 500,
      lineHeight: 20,
    },
    'text-xs text-muted-foreground': { color: '#666666', fontSize: 13, lineHeight: 18 },
  };
  jest.mocked(useResolveClassNames).mockClear();
  jest.mocked(useUniwind).mockClear();
});

afterEach(() => {
  if (renderer) act(() => renderer.unmount());
});

test.each(['Plain text', 'Price $5-$10', 'Budget $1,400'])(
  'renders fallback directly without mounting native markdown or calling hooks for %s',
  (text) => {
    act(() => {
      renderer = create(
        <CardMathText fallback={<Text testID="fallback">{text}</Text>} role="body" text={text} />,
      );
    });

    expect(renderer.root.findByProps({ testID: 'fallback' }).props.children).toBe(text);
    expect(renderer.root.findAllByType('EnrichedMarkdownText' as never)).toHaveLength(0);
    expect(useResolveClassNames).not.toHaveBeenCalled();
    expect(useUniwind).not.toHaveBeenCalled();
  },
);

test('mounts EnrichedMarkdownText with expected flags and escaped markdown for math copy', () => {
  act(() => {
    renderer = create(
      <CardMathText
        fallback={<Text>fallback</Text>}
        role="compactMedium"
        selectable
        text={String.raw`- $\frac{1}{2}$`}
      />,
    );
  });

  const node = renderer.root.findByType('EnrichedMarkdownText' as never);
  expect(node.props).toEqual(
    expect.objectContaining({
      allowTrailingMargin: false,
      enableBlockContextMenu: false,
      flavor: 'github',
      markdown: String.raw`\- $\frac{1}{2}$`,
      selectable: true,
      md4cFlags: {
        admonitions: false,
        hardSoftBreaks: true,
        highlight: false,
        latexMath: true,
        strikethrough: false,
        subscript: false,
        superscript: false,
        underline: false,
      },
    }),
  );
  expect(node.props.markdownStyle.paragraph).toEqual(
    expect.objectContaining({
      color: '#222222',
      fontSize: 14,
      fontWeight: '500',
      lineHeight: 20,
      marginBottom: 4,
      marginTop: 0,
    }),
  );
  expect(node.props.markdownStyle.inlineMath).toEqual({ color: '#222222' });
  expect(node.props.markdownStyle.math).toEqual(
    expect.objectContaining({
      backgroundColor: 'transparent',
      color: '#222222',
      fontSize: 14,
      marginBottom: 4,
      marginTop: 0,
      padding: 6,
      textAlign: 'center',
    }),
  );
  expect(renderer.root.findAllByProps({ pointerEvents: 'none' })).toHaveLength(0);
});

test('wraps non-interactive slots with pointerEvents none and forces selectable false', () => {
  act(() => {
    renderer = create(
      <CardMathText
        fallback={<Text>fallback</Text>}
        interactive={false}
        role="compact"
        selectable
        text={String.raw`$\cos(\alpha+\beta)$`}
      />,
    );
  });

  const shield = renderer.root.findByType(View);
  expect(shield.props.pointerEvents).toBe('none');
  const node = renderer.root.findByType('EnrichedMarkdownText' as never);
  expect(node.props.selectable).toBe(false);
});

test('remounts with fresh colors on theme switch and follows font size updates', () => {
  const tree = () => (
    <CardMathText fallback={<Text>fallback</Text>} role="body" text={String.raw`$\frac{1}{2}$`} />
  );

  act(() => {
    renderer = create(tree());
  });
  const lightNode = renderer.root.findByType('EnrichedMarkdownText' as never);
  expect(lightNode.props.markdownStyle.paragraph.color).toBe('#111111');
  expect(lightNode.props.markdownStyle.paragraph.fontSize).toBe(16);

  mockTheme = 'dark';
  mockResolvedStyles = {
    ...mockResolvedStyles,
    'text-base text-foreground': { color: '#ededed', fontSize: 20, lineHeight: 28 },
  };
  act(() => {
    renderer.update(tree());
  });

  const darkNode = renderer.root.findByType('EnrichedMarkdownText' as never);
  expect(darkNode).not.toBe(lightNode);
  expect(darkNode.props.markdownStyle.paragraph.color).toBe('#ededed');
  expect(darkNode.props.markdownStyle.inlineMath.color).toBe('#ededed');
  expect(darkNode.props.markdownStyle.math.color).toBe('#ededed');
  expect(darkNode.props.markdownStyle.paragraph.fontSize).toBe(20);
  expect(darkNode.props.markdownStyle.paragraph.lineHeight).toBe(28);
  expect(darkNode.props.markdownStyle.math.fontSize).toBe(20);
});
