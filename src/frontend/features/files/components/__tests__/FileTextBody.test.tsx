import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { FileTextBody, splitMarkdownBlocks } from '../FileTextBody';

jest.mock('heroui-native/utils', () => ({
  cn: (...values: unknown[]) => values.filter(Boolean).join(' '),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 34, left: 0, right: 0, top: 0 }),
}));
jest.mock('@/frontend/components/MarkdownText', () => ({ MarkdownText: () => null }));
jest.mock('@legendapp/list/react-native', () => {
  const React = jest.requireActual('react');
  return { LegendList: (props: object) => React.createElement('LegendList', props) };
});

function bottomPadding(element: React.ReactElement) {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(element);
  });
  const [node] = renderer.root.findAll((candidate) => (candidate.type as unknown) === 'LegendList');
  const padding = node!.props.contentContainerStyle.paddingBottom;
  act(() => renderer.unmount());
  return padding;
}

it.each(['markdown', 'text', 'source'] as const)(
  'keeps the %s list clear of the bottom safe area unless a footer owns it',
  (variant) => {
    expect(bottomPadding(<FileTextBody text="Body" variant={variant} />)).toBe(50);
    expect(bottomPadding(<FileTextBody bottomInset={0} text="Body" variant={variant} />)).toBe(16);
  },
);

describe('splitMarkdownBlocks', () => {
  it('keeps short documents in one block', () => {
    const text = '# One\n\nBody\n\n## Two\n';
    expect(splitMarkdownBlocks(text)).toEqual([text]);
  });

  it('chunks large documents at paragraph boundaries without changing their text', () => {
    const text = 'A paragraph.\r\n\r\n'.repeat(600);
    const blocks = splitMarkdownBlocks(text);
    expect(blocks.length).toBeGreaterThan(1);
    expect(blocks.every((block) => block.length <= 3000 && block.startsWith('A paragraph.'))).toBe(
      true,
    );
    expect(blocks.join('')).toBe(text);
  });

  it('splits before ATX headings without requiring a blank line', () => {
    const first = '# Start\n' + 'x'.repeat(2991) + '\n';
    const second = '###### Continue\nBody';
    expect(splitMarkdownBlocks(first + second)).toEqual([first, second]);
  });

  it.each(['````', '~~~'])('keeps %s fences intact across blank lines and headings', (fence) => {
    const protectedBlock = `${fence}example\n${'x'.repeat(3100)}\n\n# Inside\n\n\`\`\`\n${fence}\n\n`;
    const next = '# After\nParagraph';
    expect(splitMarkdownBlocks(protectedBlock + next)).toEqual([protectedBlock, next]);
  });

  it.each([
    ['$$', '$$'],
    ['\\[', '\\]'],
  ])('keeps display math %s intact', (open, close) => {
    const math = `${open}\n${'x'.repeat(3100)}\n\n# Inside\n${close}\n\n`;
    const next = '# After\nParagraph';
    expect(splitMarkdownBlocks(math + next)).toEqual([math, next]);
  });

  it('keeps contiguous table rows with the table header', () => {
    const table = '| Name | Value |\n| --- | --- |\n' + '| A | # Row |\n'.repeat(250) + '\n';
    const next = 'After the table';
    expect(splitMarkdownBlocks(table + next)).toEqual([table, next]);
  });

  it('keeps reference links in the same document as their definitions', () => {
    const text = '[Link][reference]\n\n' + 'paragraph\n\n'.repeat(400) + '[reference]: /target';
    expect(splitMarkdownBlocks(text)).toEqual([text]);
  });
});
