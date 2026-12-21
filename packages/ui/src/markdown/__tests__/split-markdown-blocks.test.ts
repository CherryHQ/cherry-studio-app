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

  test('only opted-in streaming fences reserve their slot before completion', () => {
    const registry = {
      'openui-lang': Object.assign(jest.fn(), { streamingFallback: 'Loading' }),
      mermaid: jest.fn(),
    };
    // Bare markers can still introduce any language. Do not flash a card for ordinary code.
    expect(splitMarkdownBlocks('~~~', true, registry)).toEqual([]);
    expect(splitMarkdownBlocks('Intro\n~~~', true, registry)).toEqual([
      { kind: 'markdown', key: '0', markdown: 'Intro\n' },
    ]);
    for (const tail of [
      '~~~OpEnUI-',
      '~~~openui-lang',
      '~~~openui-lang\n$days = 2',
      '~~~openui-lang\n$days = 2\n~~~',
    ]) {
      expect(splitMarkdownBlocks('Intro\n' + tail, true, registry)).toMatchObject([
        { kind: 'markdown', markdown: 'Intro\n' },
        { kind: 'block', key: 'block:openui-lang:0', pending: true },
      ]);
    }
    for (const text of [
      '~~~js',
      '~~~\nplain code',
      '~~~mermaid\ngraph',
      '~~~other\nx',
      '> ~~~openui-lang\n> card',
    ]) {
      expect(splitMarkdownBlocks(text, true, registry)).toEqual([
        { kind: 'markdown', markdown: text, key: '0' },
      ]);
    }
    const complete = '~~~openui-lang\n$days = 2\n~~~\n';
    const [block] = splitMarkdownBlocks(complete, true, registry);
    expect(block).toMatchObject({
      kind: 'block',
      key: 'block:openui-lang:0',
      source: '$days = 2\n',
    });
    expect(block).not.toHaveProperty('pending');
    expect(splitMarkdownBlocks('~~~openui-lang\nunfinished', false, registry)[0].kind).toBe(
      'markdown',
    );
  });

  test('streaming a second card never exposes its partial body or replaces the first one', () => {
    const registry = { 'openui-lang': Object.assign(jest.fn(), { streamingFallback: 'Loading' }) };
    const complete = '```openui-lang\r\nfirst\r\n```\r\n';
    const next = '```openui-lang\r\n$days = 2\r\nroot = Card("Plan", [days])\r\n```';
    expect(splitMarkdownBlocks(complete + next.slice(0, 3), true, registry)).toHaveLength(1);
    for (let end = 4; end <= next.length; end++) {
      expect(splitMarkdownBlocks(complete + next.slice(0, end), true, registry)).toMatchObject([
        { kind: 'block', key: 'block:openui-lang:0', source: 'first\n' },
        { kind: 'block', key: 'block:openui-lang:1', pending: true },
      ]);
    }
    expect(splitMarkdownBlocks(complete + next, true, registry)[1]).toMatchObject({
      source: '$days = 2\nroot = Card("Plan", [days])\n',
      pending: true,
    });
    expect(splitMarkdownBlocks(complete + next, false, registry)[1]).toMatchObject({
      key: 'block:openui-lang:1',
      source: expect.stringContaining('root = Card'),
    });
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

test('only registered answer renderers can recover an unterminated program', () => {
  const markdown = 'Intro\n\n~~~openui-lang\nroot = Card("Trip", [a])\na =';
  const renderer = Object.assign(jest.fn(), { interruptedFallback: jest.fn() });
  const recovered = splitMarkdownBlocks(markdown, false, { 'openui-lang': renderer });
  expect(recovered[1]).toMatchObject({
    kind: 'block',
    pending: true,
    key: 'block:openui-lang:0',
    source: expect.stringContaining('Card'),
  });
  expect(splitMarkdownBlocks(markdown, false, { 'openui-lang': true })).toEqual([
    { kind: 'markdown', key: '0', markdown },
  ]);
});

test('source mode preserves every line once when projecting multiple blocks and references', () => {
  const markdown =
    'Intro [link][n]\r\n\r\n~~~openui-lang\r\nfirst\r\n~~~\r\n\r\nSee [link][n]\r\n\r\n[n]: https://example.org\r\n~~~openui-lang\r\nsecond';
  const blocks = splitMarkdownBlocks(markdown, false, languages, 'source');
  expect(blocks.map((block) => block.markdown).join('')).toBe(markdown);
  expect(blocks.filter((block) => block.kind === 'block').map((block) => block.key)).toEqual([
    'block:openui-lang:0',
    'block:openui-lang:1',
  ]);
});
