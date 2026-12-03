import MarkdownIt from 'markdown-it';

import { splitMermaidBlocks } from '../split-mermaid-blocks';

describe('splitMermaidBlocks', () => {
  test('preserves ordinary Markdown verbatim', () => {
    const markdown = 'Text with `mermaid` and $x$.\r\n\r\n```ts\r\nconst x = 1;\r\n```';
    expect(splitMermaidBlocks(markdown, false)).toEqual([{ kind: 'markdown', key: '0', markdown }]);
  });

  test('extracts complete diagrams in order and preserves their source fallback', () => {
    const first = '```mermaid\nflowchart LR\nA[开始] --> B[完成]\n```\n';
    const second = '~~~MERMAID\npie\n"A" : 1\n~~~~\n';
    const parts = splitMermaidBlocks(`Before\n\n${first}\nBetween\n\n${second}\nAfter`, false);

    expect(parts.map((part) => part.kind)).toEqual([
      'markdown',
      'mermaid',
      'markdown',
      'mermaid',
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
    '- Outer\n  - Inner\n\n    More inside the inner item\n\n    ```mermaid\n    A --> B\n    ```',
    '- Item\ncontinued without indentation\n  ```mermaid\n  A --> B\n  ```',
    '> Item\n -\n   ```mermaid\n   A --> B\n   ```',
    '1. Item\n\n   ```mermaid\n   flowchart LR\n   A --> B\n   ```',
    '> - Item\n>\n>   ```mermaid\n>   A --> B\n>   ```',
    '    ```mermaid\n    flowchart LR\n    A --> B\n    ```',
    '````markdown\n```mermaid\nflowchart LR\nA --> B\n```\n````',
    '<pre>\n```mermaid\nflowchart LR\nA --> B\n```\n</pre>',
    '<div>\n```mermaid\nA --> B\n```\n</div>',
    '<table>\n```mermaid\nA --> B\n```\n</table>',
    '<!--\n\n```mermaid\nA --> B\n```\n-->',
    '<?example\n\n```mermaid\nA --> B\n```\n?>',
    '<!DOCTYPE\n\n```mermaid\nA --> B\n```\n>',
    '<![CDATA[\n\n```mermaid\nA --> B\n```\n]]>',
    '<custom-tag attr="value">\n```mermaid\nA --> B\n```',
    '`\u0060`mermaid info`invalid\nA --> B\n```',
    '```mermaid-example\nflowchart LR\nA --> B\n```',
  ])('keeps nested containers and code examples intact: %s', (markdown) => {
    expect(splitMermaidBlocks(markdown, false)).toEqual([{ kind: 'markdown', key: '0', markdown }]);
  });

  test.each([
    '```mermaid\nflowchart LR\nA -->',
    '````mermaid\nflowchart LR\nA --> B\n```',
    '```mermaid\nflowchart LR\nA --> B\n~~~',
    '```mermaid\nflowchart LR\nA --> B\n``` more source',
  ])('retains incomplete fences as code: %s', (markdown) => {
    expect(splitMermaidBlocks(markdown, true)).toEqual([{ kind: 'markdown', key: '0', markdown }]);
    expect(splitMermaidBlocks(markdown, false)).toEqual([{ kind: 'markdown', key: '0', markdown }]);
  });

  test('waits for a completed closing line during streaming, but accepts EOF when finished', () => {
    const markdown = '```mermaid\nflowchart LR\nA --> B\n```';
    expect(splitMermaidBlocks(markdown, true)[0].kind).toBe('markdown');
    expect(splitMermaidBlocks(`${markdown}\n`, true)[0].kind).toBe('mermaid');
    expect(splitMermaidBlocks(markdown, false)[0].kind).toBe('mermaid');
  });

  test('uses source offsets with CRLF and keeps completed diagram keys stable as the tail grows', () => {
    const markdown = 'Before\r\n\r\n```mermaid\r\nflowchart LR\r\nA --> B\r\n```\r\n';
    const parts = splitMermaidBlocks(markdown, true);
    expect(parts[1]).toMatchObject({
      kind: 'mermaid',
      key: '10',
      source: 'flowchart LR\nA --> B\n',
    });
    expect(parts.map((part) => part.markdown).join('')).toBe(markdown);
    expect(splitMermaidBlocks(`${markdown}\r\nMore text`, true)[1]).toEqual(parts[1]);
  });

  test('strips only the opening fence indentation and preserves exact source ranges', () => {
    const before = 'Before\r\r';
    const block = '  ```mermaid title\r  A\r B\r\r\tC\r   ````\t\r';
    const after = 'After';
    expect(splitMermaidBlocks(before + block + after, false)).toEqual([
      { kind: 'markdown', key: '0', markdown: before },
      { kind: 'mermaid', key: String(before.length), markdown: block, source: 'A\nB\n\n  C\n' },
      { kind: 'markdown', key: String(before.length + block.length), markdown: after },
    ]);
    expect(splitMermaidBlocks('```mermaid\n```', false)[0]).toMatchObject({ source: '' });
    expect(splitMermaidBlocks('```mermaid\n\n```', false)[0]).toMatchObject({ source: '\n' });
  });

  test('resumes extraction after a list or HTML block ends', () => {
    const diagram = '```mermaid\nA --> B\n```';
    for (const prefix of ['- Item\n\n', '<div>\nHidden\n</div>\n\n', '<!--Hidden-->\n']) {
      expect(splitMermaidBlocks(prefix + diagram, false)[1]).toMatchObject({
        key: String(prefix.length),
        markdown: diagram,
        kind: 'mermaid',
      });
    }
  });

  test('extracts a fence after an empty ordered item and a blank line', () => {
    const diagram = '   ```mermaid\n   A --> B\n   ```';
    expect(splitMermaidBlocks('1.\n\n' + diagram, false)[1]).toMatchObject({
      kind: 'mermaid',
      source: 'A --> B\n',
    });
  });

  test.each([
    ['https://example.com/a', '[DOCS]: <https://example.com/a> ""', ''],
    ['<https://example.com/a> "Double"', '[DOCS]: <https://example.com/a> "Double"', 'Double'],
    ["https://example.com/a 'Single'", '[DOCS]: <https://example.com/a> "Single"', 'Single'],
    ['<https://example.com/a>\n  (Next)', '[DOCS]: <https://example.com/a> "Next"', 'Next'],
    [
      '<https://example.com/a> "Two\n  lines"',
      '[DOCS]: <https://example.com/a> "Two lines"',
      'Two lines',
    ],
    ['\n  <https://example.com/a>\n  "Next"', '[DOCS]: <https://example.com/a> "Next"', 'Next'],
  ])(
    'keeps reference destinations and optional titles across segments for %s',
    (target, normalized, title) => {
      const markdown =
        '[Before][docs]\n\n```mermaid\nA --> B\n```\n\n[After][docs]\n\n' +
        '[docs]: ' +
        target +
        '\n[DOCS]: https://example.com/duplicate\n\n' +
        '<!--\n[hidden]: https://example.com/html\n-->\n\n' +
        '```text\n[hidden]: https://example.com/code\n```';
      const parts = splitMermaidBlocks(markdown, false);
      const parser = new MarkdownIt({ html: true });
      for (const part of parts.filter((item) => item.kind === 'markdown')) {
        expect(part.markdown.startsWith(normalized + '\n\n')).toBe(true);
        const links = parser
          .parse(part.markdown, {})
          .flatMap((token) => token.children ?? [])
          .filter((token) => token.type === 'link_open');
        expect(links).toHaveLength(1);
        expect(links[0].attrGet('href')).toBe('https://example.com/a');
        expect(links[0].attrGet('title') ?? '').toBe(title);
      }
    },
  );

  test('never loads markdown-it, even when extracting a diagram with references', () => {
    const loadParser = jest.fn(() => {
      throw new Error('The fence scanner loaded markdown-it');
    });
    jest.doMock('markdown-it', loadParser);
    try {
      jest.isolateModules(() => {
        const { splitMermaidBlocks: split } =
          jest.requireActual<typeof import('../split-mermaid-blocks')>('../split-mermaid-blocks');
        expect(
          split('[docs]: https://example.com\n\n```mermaid\nA --> B\n```', false)[1].kind,
        ).toBe('mermaid');
      });
      expect(loadParser).not.toHaveBeenCalled();
    } finally {
      jest.dontMock('markdown-it');
    }
  });

  test('preserves document-wide references from list items and quotes with escaped and Unicode targets', () => {
    const markdown =
      '[Before][list] [Before][quote]\n\n```mermaid\nA --> B\n```\n\n' +
      '- Related\n\n  [list]: <https://example.com/中文 path> "First"\n\n' +
      '> [quote]: <https://例子.cn/测试>\n>   (Second)';
    const [first] = splitMermaidBlocks(markdown, false);
    expect(first.markdown).toBe(
      '[LIST]: <https://example.com/%E4%B8%AD%E6%96%87%20path> "First"\n' +
        '[QUOTE]: <https://xn--fsqu00a.cn/%E6%B5%8B%E8%AF%95> "Second"\n\n' +
        '[Before][list] [Before][quote]\n\n',
    );
  });

  test('preserves reference links across diagram boundaries and an unfinished trailing fence', () => {
    const markdown =
      '[Before][docs]\n\n```mermaid\nflowchart LR\nA --> B\n```\n\n' +
      '[After][docs]\n\n[docs]: https://example.com/guide "A guide"\n\n```ts\nconst value =';
    const parts = splitMermaidBlocks(markdown, true);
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
    expect(parts[1]).toMatchObject({ kind: 'mermaid', source: 'flowchart LR\nA --> B\n' });
  });
});
