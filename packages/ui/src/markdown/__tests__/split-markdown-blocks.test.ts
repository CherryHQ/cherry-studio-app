import { splitMarkdownBlocks } from '../split-markdown-blocks';

const languages = { mermaid: true, 'openui-lang': true };
const split = (markdown: string, streaming: boolean) =>
  splitMarkdownBlocks(markdown, streaming, languages);

describe('splitMarkdownBlocks', () => {
  test('preserves ordinary Markdown verbatim without loading markdown-it', () => {
    const markdown = 'Text with `mermaid` and $x$.\r\n\r\n```ts\r\nconst x = 1;\r\n```';
    const loadParser = jest.fn(() => jest.requireActual('markdown-it'));
    jest.doMock('markdown-it', loadParser);
    try {
      jest.isolateModules(() => {
        const { splitMarkdownBlocks: split } = jest.requireActual<
          typeof import('../split-markdown-blocks')
        >('../split-markdown-blocks');
        expect(split(markdown, false, languages)).toEqual([
          { kind: 'markdown', key: '0', markdown },
        ]);
      });
      expect(loadParser).not.toHaveBeenCalled();
    } finally {
      jest.dontMock('markdown-it');
    }
  });

  test('only promotes registered, complete top-level languages and preserves other fences', () => {
    const before = '~~~constructor\nkeep\n~~~\n';
    const chart = '~~~OpenUI-Lang settings\nroot = Card([])\n~~~\n';
    const after = '```mermaid\npie\n```\n';
    expect(split(before + chart + after, false)).toMatchObject([
      { kind: 'markdown', markdown: before },
      { kind: 'block', language: 'openui-lang', source: 'root = Card([])\n', markdown: chart },
      { kind: 'block', language: 'mermaid', source: 'pie\n', markdown: after },
    ]);
    expect(splitMarkdownBlocks(chart, false, { mermaid: true })).toEqual([
      { kind: 'markdown', key: '0', markdown: chart },
    ]);
  });

  test('extracts complete diagrams in order and preserves their source fallback', () => {
    const first = '```mermaid\nflowchart LR\nA[开始] --> B[完成]\n```\n';
    const second = '~~~MERMAID\npie\n"A" : 1\n~~~~\n';
    const parts = split(`Before\n\n${first}\nBetween\n\n${second}\nAfter`, false);

    expect(parts.map((part) => part.kind)).toEqual([
      'markdown',
      'block',
      'markdown',
      'block',
      'markdown',
    ]);
    expect(parts[1]).toMatchObject({
      markdown: first,
      source: 'flowchart LR\nA[开始] --> B[完成]\n',
    });
    expect(parts[3]).toMatchObject({ markdown: second, source: 'pie\n"A" : 1\n' });
    expect(parts.map((part) => part.markdown).join('')).toBe(
      `Before\n\n${first}\nBetween\n\n${second}\nAfter`,
    );
  });

  test.each([
    '> ```mermaid\n> flowchart LR\n> A --> B\n> ```',
    '- Item\n\n  ```mermaid\n  flowchart LR\n  A --> B\n  ```',
    '    ```mermaid\n    flowchart LR\n    A --> B\n    ```',
    '````markdown\n```mermaid\nflowchart LR\nA --> B\n```\n````',
    '<pre>\n```mermaid\nflowchart LR\nA --> B\n```\n</pre>',
    '```mermaid-example\nflowchart LR\nA --> B\n```',
  ])('keeps nested containers and code examples intact: %s', (markdown) => {
    expect(split(markdown, false)).toEqual([{ kind: 'markdown', key: '0', markdown }]);
  });

  test('keeps a Mermaid fence inside an ordered list immediately after a GFM table', () => {
    const markdown =
      '| Name | Value |\n| --- | --- |\n| A | B |\n' +
      '2. Details\n\n   ```mermaid\n   flowchart LR\n   A --> B\n   ```';
    expect(split(markdown, false)).toEqual([{ kind: 'markdown', key: '0', markdown }]);
  });

  test.each([
    '```mermaid\nflowchart LR\nA -->',
    '````mermaid\nflowchart LR\nA --> B\n```',
    '```mermaid\nflowchart LR\nA --> B\n~~~',
    '```mermaid\nflowchart LR\nA --> B\n``` more source',
  ])('retains incomplete fences as code: %s', (markdown) => {
    expect(split(markdown, true)).toEqual([{ kind: 'markdown', key: '0', markdown }]);
    expect(split(markdown, false)).toEqual([{ kind: 'markdown', key: '0', markdown }]);
  });

  test('waits for a completed closing line during streaming, but accepts EOF when finished', () => {
    const markdown = '```mermaid\nflowchart LR\nA --> B\n```';
    expect(split(markdown, true)[0].kind).toBe('markdown');
    expect(split(`${markdown}\n`, true)[0].kind).toBe('block');
    expect(split(markdown, false)[0].kind).toBe('block');
  });

  test('keeps identical cards distinct and stable across citation expansion', () => {
    const keys = (prefix: string) =>
      splitMarkdownBlocks(prefix + '\n\n' + '~~~openui-lang\ncard\n~~~\n'.repeat(2), false, {
        'openui-lang': true,
        mermaid: true,
      })
        .filter((part) => part.kind === 'block' && part.language === 'openui-lang')
        .map((part) => part.key);
    const before = keys('[cite:lookup-1]');
    expect(new Set(before).size).toBe(2);
    expect(keys('[1](https://example.com/long-url)\n\n~~~mermaid\na\n~~~')).toEqual(before);
  });

  test('preserves source text with CRLF and keeps completed diagram keys stable as the tail grows', () => {
    const markdown = 'Before\r\n\r\n```mermaid\r\nflowchart LR\r\nA --> B\r\n```\r\n';
    const parts = split(markdown, true);
    expect(parts[1]).toMatchObject({
      kind: 'block',
      key: 'block:mermaid:0',
      source: 'flowchart LR\nA --> B\n',
    });
    expect(parts.map((part) => part.markdown).join('')).toBe(markdown);
    expect(split(`${markdown}\r\nMore text`, true)[1]).toEqual(parts[1]);
  });

  test('preserves reference links across diagram boundaries and an unfinished trailing fence', () => {
    const markdown =
      '[Before][docs]\n\n```mermaid\nflowchart LR\nA --> B\n```\n\n' +
      '[After][docs]\n\n[docs]: https://example.com/guide "A guide"\n\n```ts\nconst value =';
    const parts = split(markdown, true);
    const MarkdownIt = jest.requireActual<typeof import('markdown-it').default>('markdown-it');
    const parser = new MarkdownIt();
    for (const part of parts.filter((item) => item.kind === 'markdown')) {
      const links = parser
        .parse(part.markdown, {})
        .flatMap((token) => token.children ?? [])
        .filter((token) => token.type === 'link_open');
      expect(links).toHaveLength(1);
      expect(links[0].attrGet('href')).toBe('https://example.com/guide');
      expect(links[0].attrGet('title')).toBe('A guide');
    }
    expect(parts[1]).toMatchObject({ kind: 'block', source: 'flowchart LR\nA --> B\n' });
  });
});
