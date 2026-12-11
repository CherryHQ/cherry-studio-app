import type { CherryMessagePart } from '@/shared/data/types/message';
import { speakableText } from '@/shared/utils/speechText';

import {
  citationIds,
  conversationCitationSources,
  resolveMessageCitations,
  stripInternalCitationTokens,
  stripMessageCitations,
  type CitationSource,
} from '../messageCitations';

test('shares tool and citation extraction across history snapshots, scanning only after a prior source exists', () => {
  const source = { id: 'earlier', title: 'Earlier source', url: 'https://example.com' };
  const readToolOutput = jest.fn(() => [source]);
  const readText = jest.fn(() => 'Answer [cite:earlier]');
  const tool = {
    type: 'tool-web_search',
    toolCallId: 'search',
    state: 'output-available',
    input: {},
    get output() {
      return readToolOutput();
    },
  } satisfies CherryMessagePart;
  const answer = {
    id: 'answer',
    parts: [
      {
        type: 'text',
        get text() {
          return readText();
        },
      },
    ] satisfies CherryMessagePart[],
    sources: [],
  };

  expect(conversationCitationSources([answer]).get('answer')).toEqual([]);
  expect(readText).not.toHaveBeenCalled();
  const earlier = { id: 'first', parts: [tool], sources: [] };
  expect(conversationCitationSources([earlier, answer]).get('answer')).toEqual([
    expect.objectContaining(source),
  ]);
  const firstReadCount = readText.mock.calls.length;
  expect(firstReadCount).toBeGreaterThan(0);
  expect(conversationCitationSources([{ ...earlier }, { ...answer }]).get('answer')).toEqual([
    expect.objectContaining(source),
  ]);
  expect(readText).toHaveBeenCalledTimes(firstReadCount);
  expect(readToolOutput).toHaveBeenCalledTimes(1);
});

test('reuses the same citation IDs without reading unchanged message parts again', () => {
  const readText = jest.fn(() => 'Answer [cite:lookup-1]');
  const parts: readonly CherryMessagePart[] = [
    {
      type: 'text',
      get text() {
        return readText();
      },
    },
  ];
  const ids = citationIds(parts);
  expect(ids).toEqual(['lookup-1']);
  expect(citationIds(parts)).toBe(ids);
  expect(readText).toHaveBeenCalledTimes(1);
});

test('citation IDs skip Markdown scanning for text without a citation marker', () => {
  const prose = 'Ordinary prose with `inline code` and [link](target).';
  const split = jest.spyOn(String.prototype, 'split');
  let ids: readonly string[];
  let scanned: boolean;
  try {
    ids = citationIds([{ type: 'text', text: prose }]);
    scanned = split.mock.contexts.some((context) => String(context) === prose);
  } finally {
    split.mockRestore();
  }
  expect(ids).toEqual([]);
  expect(scanned).toBe(false);
  expect(citationIds([{ type: 'text', text: '\uE200cite\uE202tool-1\uE201' }])).toEqual(['tool-1']);
});

test('initializes one Markdown parser only when stripping citation markers for speech', () => {
  const loadParser = jest.fn(() =>
    jest.fn(jest.requireActual<typeof import('markdown-it').default>('markdown-it')),
  );
  jest.doMock('markdown-it', loadParser);
  try {
    jest.isolateModules(() => {
      const { resolveMessageCitations, stripInternalCitationTokens, stripMessageCitations } =
        jest.requireActual<typeof import('../messageCitations')>('../messageCitations');
      const text = 'Answer [cite:source-1].';
      const parts = [
        { type: 'text', text },
        { type: 'source-url', sourceId: 'source-1', url: 'https://example.com' },
      ] satisfies CherryMessagePart[];
      resolveMessageCitations(parts);
      expect(stripInternalCitationTokens(text)).toBe('Answer.');
      expect(loadParser).not.toHaveBeenCalled();

      expect(stripMessageCitations(parts).get(0)).toBe('Answer.');
      stripMessageCitations(parts);
      expect(loadParser).toHaveBeenCalledTimes(1);
      expect(loadParser.mock.results[0].value).toHaveBeenCalledTimes(1);
    });
  } finally {
    jest.dontMock('markdown-it');
  }
});

describe('stripInternalCitationTokens', () => {
  test.each([
    ['cite:f0d3a345', ''],
    ['cite:f0d3a345-', ''],
    ['\t\u00a0cite:F0D3A345-\u3000', ''],
    ['cite:f0d3a345-1][cite:2418b905-', ''],
    ['cite:f0d3a345-1; cite:2418b905-', ''],
    ['cite:f0d3a345-1, 2418b905-2', ''],
    ['Sky is blue [cite:f0d3a345-1, 2418b905-', 'Sky is blue'],
    ['Sky is blue [cite: f0d3a345-1; cite:2418b905\u00a0', 'Sky is blue'],
    ['cite:f0d3a345-1][cite:2418b905-1', ''],
    ['Sky is blue [cite:f0d3a345-1][cite:2418b905-1', 'Sky is blue'],
    ['cite:f0d3a345-1][cite:2418b905-1] is true', 'is true'],
    ['See [cite:cite:result-1; cite:result-2].', 'See.'],
    ['cite:f0d3a345-1, 2418b905-1', ''],
    ['Answer \uE200cite\uE202turn0search0\uE202turn0search1\uE201.', 'Answer.'],
    ['word[cite:a][cite:b]next', 'word next'],
    ['说明 [cite:a] 。', '说明。'],
    ['\t\u00a0cite:F0D3A345-1] answer [cite:2418b905-2;\tcite:f0d3a345-1\u3000', 'answer'],
    ['Answer [cite:', 'Answer'],
    ['Answer [cite:result-fragment', 'Answer'],
    [
      '\tcite\uE202turn0search0\uE201 answer \uE200cite\uE202turn0search1\uE202turn0search2\u00a0',
      'answer',
    ],
    ['cite\uE202turn0search0\uE202turn0search1', ''],
    ['  🌤️ [cite:a].\r\nNext line  ', '  🌤️.\r\nNext line  '],
  ])('cleans %j', (text, expected) => {
    expect(stripInternalCitationTokens(text)).toBe(expected);
  });

  test.each([
    'cite:example',
    '`cite:example`',
    'Keep cite:f0d3a345-',
    'cite:f0d3a345- more',
    'cite:f0d3a345-]',
    'cite:f0d3a345-, 2418b905-1',
    'cite:f0d3a345-\r\n',
    'cite:Smith',
    'Please cite: Smith (2024)',
    'cite:foo bar',
    'Keep [cite:Smith for the notes',
    'cite:Smith]',
    'cite:f0d3a345-0]',
    'Keep cite:f0d3a345-1] here',
    'Keep [cite:f0d3a345-1 here',
    'Keep [cite:f0d3a345-1\r\n',
    'Keep cite\uE202turn0search0\uE201 here',
    'Keep \uE200cite\uE202turn0search0 here',
    '[Cite:a]',
    '[1]',
    'array[0][1]',
    '[docs](https://example.com)',
    '[guide](cite:Smith2024)',
    'Answer ❶❷.',
    '  line one\r\nline two  ',
    'See [cite:todo\nship it]',
  ])('preserves %j verbatim', (text) => {
    expect(stripInternalCitationTokens(text)).toBe(text);
  });
});

describe('resolveMessageCitations', () => {
  test('numbers Markdown eagerly and memoizes the enumerable plain-text projection on first use', () => {
    const text = 'Answer [cite:two] [cite:one]';
    const split = jest.spyOn(String.prototype, 'split');
    const scanCount = () =>
      split.mock.contexts.filter((context) => String(context) === text).length;
    try {
      const citations = resolveMessageCitations(
        [{ type: 'text', text }],
        [
          { id: 'one', title: 'One' },
          { id: 'two', title: 'Two' },
        ],
      );
      const resolved = citations.textByPartIndex.get(0)!;
      expect(resolved.markdown).toBe('Answer ❶ ❷');
      expect(citations.sourceNumberById).toEqual(
        new Map([
          ['one', 2],
          ['two', 1],
        ]),
      );
      expect(scanCount()).toBe(1);
      expect(resolved.plainText).toBe('Answer [1] [2]');
      expect({ ...resolved }).toEqual({ markdown: 'Answer ❶ ❷', plainText: 'Answer [1] [2]' });
      expect(resolved).toEqual({ markdown: 'Answer ❶ ❷', plainText: 'Answer [1] [2]' });
      expect(scanCount()).toBe(2);
    } finally {
      split.mockRestore();
    }
  });

  function streamingMarkdown(
    text: string,
    sources: readonly CitationSource[] = [],
    streaming = true,
  ) {
    return (
      resolveMessageCitations(
        [{ type: 'text', state: 'streaming', text }],
        sources,
        'display',
        undefined,
        streaming,
      ).textByPartIndex.get(0)?.markdown ?? text
    );
  }

  test.each(['[cite:lookup]', '\uE200cite\uE202lookup\uE201'])(
    'publishes %s atomically as the marker streams',
    (marker) => {
      const sources = [{ id: 'lookup', title: 'Source' }];
      for (let length = 1; length < marker.length; length++) {
        expect(streamingMarkdown('Answer ' + marker.slice(0, length), sources)).toBe('Answer ');
      }
      expect(streamingMarkdown('Answer ' + marker, sources)).toBe('Answer ❶');
    },
  );

  test('releases incomplete markers on settlement and invalid syntax immediately', () => {
    expect(streamingMarkdown('Answer [cite:lookup')).toBe('Answer ');
    expect(streamingMarkdown('Answer [cite:lookup', [], false)).toBe('Answer [cite:lookup');
    expect(streamingMarkdown('Answer [cite:lookup!')).toBe('Answer [cite:lookup!');
    expect(streamingMarkdown('Answer [cite:lookup\n')).toBe('Answer [cite:lookup\n');
    expect(streamingMarkdown('Answer [word')).toBe('Answer [word');
    expect(streamingMarkdown('Answer [1234')).toBe('Answer [1234');
  });

  test.each(['\\[cite:lookup', '`[cite:lookup', '```md\n[cite:lookup', '    [cite:lookup'])(
    'preserves unfinished examples in %j',
    (text) => expect(streamingMarkdown(text)).toBe(text),
  );

  test('still permits corrections when a source or a Markdown link destination arrives late', () => {
    const text = 'Answer [cite:lookup]';
    expect(streamingMarkdown(text)).toBe(text);
    expect(streamingMarkdown(text, [{ id: 'lookup', title: 'Late source' }])).toBe('Answer ❶');

    const resolve = (text: string) =>
      resolveMessageCitations(
        [
          { type: 'source-url', sourceId: 'citation-0', url: 'https://example.com' },
          { type: 'text', state: 'streaming', text },
        ],
        [],
        'display',
        undefined,
        true,
      ).textByPartIndex.get(1)?.markdown;
    expect(resolve('Answer [1')).toBe('Answer ');
    expect(resolve('Answer [1]')).toContain('❶');
    expect(resolve('Answer [1](')).toBe('Answer [1](');
  });

  test('reuses settled parts and their numbering across chunks and late plain-text reads', () => {
    const sources = [
      { id: 'first', title: 'First' },
      { id: 'second', title: 'Second' },
    ];
    const readText = jest.fn(() => 'First [cite:first]');
    const earlier = {
      type: 'text',
      state: 'done',
      get text() {
        return readText();
      },
    } satisfies CherryMessagePart;
    const resolve = (text: string) =>
      resolveMessageCitations(
        [earlier, { type: 'text', text }],
        sources,
        'display',
        undefined,
        true,
      );
    const earlierResult = resolve('Later [cite:sec').textByPartIndex.get(0);
    const latest = resolve('Later [cite:second]');
    expect(latest.textByPartIndex.get(0)).toBe(earlierResult);
    expect(readText).toHaveBeenCalledTimes(1);
    expect(latest.textByPartIndex.get(1)?.markdown).toBe('Later ❷');
    expect(earlierResult?.plainText).toBe('First [1]');
    expect(latest.sourceNumberById.get('second')).toBe(2);
  });

  test('makes native provider citations clickable while retaining plain-text numbering', () => {
    const parts: CherryMessagePart[] = [
      { type: 'text', text: 'Answer [cite:native-1]' },
      {
        type: 'source-url',
        sourceId: 'native-1',
        url: 'https://example.com/a',
        providerMetadata: { cherry: { nativeWeb: true } },
      },
    ];
    expect(resolveMessageCitations(parts).textByPartIndex.get(0)).toEqual({
      markdown: 'Answer [❶](cite:https%3A%2F%2Fexample.com%2Fa)',
      plainText: 'Answer [1]',
    });
  });
  test('resolves IDs from projected source URL parts', () => {
    const parts = [
      {
        sourceId: 'aaaa1111-1',
        title: 'Cherry Studio',
        type: 'source-url',
        url: 'https://cherry-ai.com',
      },
      { text: 'See [cite:aaaa1111-1].', type: 'text' },
    ] satisfies CherryMessagePart[];

    const citations = resolveMessageCitations(parts);

    expect(citations.textByPartIndex.get(1)).toEqual({
      markdown: 'See [❶](cite:https%3A%2F%2Fcherry-ai.com).',
      plainText: 'See [1].',
    });
    expect(citations.sourceNumberById.get('aaaa1111-1')).toBe(1);
  });

  test.each([
    ['https://example.com/a)b', 'https%3A%2F%2Fexample.com%2Fa%29b'],
    ['https://example.com/a(b', 'https%3A%2F%2Fexample.com%2Fa%28b'],
    ['https://example.com/a(b)', 'https%3A%2F%2Fexample.com%2Fa%28b%29'],
    [
      'https://example.com/search?q=a(b)#section)c',
      'https%3A%2F%2Fexample.com%2Fsearch%3Fq%3Da%28b%29%23section%29c',
    ],
    ['https://example.com/a%28b%29', 'https%3A%2F%2Fexample.com%2Fa%2528b%2529'],
  ])('keeps URL parentheses inside the citation link: %s', (url, target) => {
    const parts = [
      { type: 'source-url', sourceId: 'result-1', url },
      { type: 'text', text: 'Answer [cite:result-1].' },
    ] satisfies CherryMessagePart[];

    expect(resolveMessageCitations(parts).textByPartIndex.get(1)).toEqual({
      markdown: `Answer [❶](cite:${target}).`,
      plainText: 'Answer [1].',
    });
  });

  test('resolves message-local tool result IDs by first marker appearance', () => {
    const parts = [
      {
        input: { query: 'Cherry Studio' },
        output: [
          { content: 'A', id: 'aaaa1111-1', title: 'A', url: 'https://a.example' },
          { content: 'B', id: 'aaaa1111-2', title: 'B', url: 'https://b.example' },
        ],
        state: 'output-available',
        toolCallId: 'call-1',
        type: 'tool-web_search',
      },
      { text: 'Second [cite:aaaa1111-2], first [cite:aaaa1111-1].', type: 'text' },
    ] as CherryMessagePart[];

    const citations = resolveMessageCitations(parts);

    expect(citations.textByPartIndex.get(1)).toEqual({
      markdown:
        'Second [❶](cite:https%3A%2F%2Fb.example), first [❷](cite:https%3A%2F%2Fa.example).',
      plainText: 'Second [1], first [2].',
    });
    expect(citations.sourceNumberById).toEqual(
      new Map([
        ['aaaa1111-1', 2],
        ['aaaa1111-2', 1],
      ]),
    );
  });

  test('renders consecutive search citations as separate links without literal carets', () => {
    const parts = [
      {
        output: [
          { id: 'result-1', title: 'A', url: 'https://a.example' },
          { id: 'result-2', title: 'B', url: 'https://b.example' },
        ],
        state: 'output-available',
        toolCallId: 'call-1',
        type: 'tool-web_search',
      },
      { text: 'Answer [cite:result-1][cite:result-2].', type: 'text' },
    ] as CherryMessagePart[];

    expect(resolveMessageCitations(parts).textByPartIndex.get(1)).toEqual({
      markdown: 'Answer [❶](cite:https%3A%2F%2Fa.example)[❷](cite:https%3A%2F%2Fb.example).',
      plainText: 'Answer [1][2].',
    });
  });

  test('keeps citations without URLs readable without inventing links or caret delimiters', () => {
    const parts = [
      {
        output: [
          { id: 'result-1', title: 'A', content: 'First excerpt' },
          { id: 'result-2', title: 'B', content: 'Second excerpt' },
        ],
        state: 'output-available',
        toolCallId: 'call-1',
        type: 'tool-kb_search',
      },
      { text: 'Answer [cite:result-1][cite:result-2].', type: 'text' },
    ] as CherryMessagePart[];

    expect(resolveMessageCitations(parts).textByPartIndex.get(1)).toEqual({
      markdown: 'Answer ❶❷.',
      plainText: 'Answer [1][2].',
    });
  });

  test('keeps unknown markers and code examples literal', () => {
    const parts = [
      {
        output: [{ id: 'aaaa1111-1', title: 'A', url: 'https://a.example' }],
        state: 'output-available',
        toolCallId: 'call-1',
        type: 'tool-web_search',
      },
      {
        text: '`[cite:aaaa1111-1]` [cite:missing] [cite:aaaa1111-1]',
        type: 'text',
      },
    ] as CherryMessagePart[];

    expect(resolveMessageCitations(parts).textByPartIndex.get(1)?.markdown).toBe(
      '`[cite:aaaa1111-1]` [cite:missing] [❶](cite:https%3A%2F%2Fa.example)',
    );
  });

  test('deduplicates repeated URLs across lookup calls', () => {
    const parts = [
      {
        output: [{ id: 'aaaa1111-1', title: 'A', url: 'https://a.example' }],
        state: 'output-available',
        toolCallId: 'call-1',
        type: 'tool-web_search',
      },
      {
        output: [{ id: 'bbbb2222-1', title: 'A again', url: 'https://a.example' }],
        state: 'output-available',
        toolCallId: 'call-2',
        type: 'tool-web_search',
      },
      { text: 'A [cite:aaaa1111-1] B [cite:bbbb2222-1]', type: 'text' },
    ] as CherryMessagePart[];

    const citations = resolveMessageCitations(parts);

    expect(citations.textByPartIndex.get(2)?.plainText).toBe('A [1] B [1]');
    expect(citations.sourceNumberById).toEqual(
      new Map([
        ['aaaa1111-1', 1],
        ['bbbb2222-1', 1],
      ]),
    );
  });
});

describe('stripMessageCitations', () => {
  const sources = [{ id: 'known', title: 'Confirmed source' }];
  const partsWithText = (text: string): CherryMessagePart[] => [
    { type: 'source-url', sourceId: 'citation-0', url: 'https://example.com' },
    { type: 'text', text },
  ];
  const strip = (text: string) =>
    stripMessageCitations(partsWithText(text), sources).get(1) ?? text;

  test.each([
    ['[Details](https://example.com)', ''],
    ['[Details][defined]', '\n\n[defined]: https://example.com'],
  ])('resolves and strips confirmed named markers adjacent to %s', (link, definition) => {
    const text = `See [cite:known]${link}.${definition}`;
    const stripped = strip(text);
    expect(stripped).toBe(`See ${link}.${definition}`);
    expect(speakableText(stripped)).toBe('See Details.');
    expect(resolveMessageCitations(partsWithText(text), sources).textByPartIndex.get(1)).toEqual({
      markdown: `See ❶${link}.${definition}`,
      plainText: `See [1]${link}.${definition}`,
    });

    // Baseline treats numeric [1][Details] identically to unresolved [1][ref] in display and speech.
    const numeric = `See [1]${link}.${definition}`;
    expect(strip(numeric)).toBe(numeric);
    expect(resolveMessageCitations(partsWithText(numeric), sources).textByPartIndex.get(1)).toEqual(
      {
        markdown: numeric,
        plainText: numeric,
      },
    );
  });

  test('preserves confirmed citations glued to prose parentheses, unfinished brackets, and table pipes', () => {
    const tableSources: CitationSource[] = [
      { id: 'a', title: 'Source A', url: 'https://a.example' },
      { id: 'b', title: 'Source B', url: 'https://b.example' },
    ];
    const run = (text: string) => ({
      resolved: resolveMessageCitations([{ type: 'text', text }], tableSources).textByPartIndex.get(
        0,
      ),
      stripped: stripMessageCitations([{ type: 'text', text }], tableSources).get(0),
    });

    const parenthesized = run('结果[cite:a](2024)。补充[cite:b]。');
    expect(parenthesized.resolved).toEqual({
      markdown:
        '结果[❶](cite:https%3A%2F%2Fa.example)(2024)。补充[❷](cite:https%3A%2F%2Fb.example)。',
      plainText: '结果[1](2024)。补充[2]。',
    });
    expect(parenthesized.stripped).toBe('结果(2024)。补充。');

    const adjacentBracket = run('结果[cite:a][待核实]');
    expect(adjacentBracket.resolved).toEqual({
      markdown: '结果[❶](cite:https%3A%2F%2Fa.example)[待核实]',
      plainText: '结果[1][待核实]',
    });
    expect(adjacentBracket.stripped).toBe('结果[待核实]');

    const tableRow = run('| [ | [cite:a] ](https://example.test) |\n| --- | --- |');
    expect(tableRow.resolved).toEqual({
      markdown: '| [ | [❶](cite:https%3A%2F%2Fa.example) ](https://example.test) |\n| --- | --- |',
      plainText: '| [ | [1] ](https://example.test) |\n| --- | --- |',
    });
    expect(tableRow.stripped).toBe('| [ |](https://example.test) |\n| --- | --- |');
  });

  test('uses confirmed native, provider and tool sources while retaining unknown IDs', () => {
    const text = [
      'Start [1][cite:known].',
      'Pair [cite:known, missing, cite:also-missing], then [5].',
      'Provider citecitation-0known and unknown citeknownmissing.',
      'Tool [cite:tool-source].',
    ].join('\n');
    const stripped = stripMessageCitations(
      [
        { type: 'source-url', sourceId: 'citation-0', url: 'https://example.com' },
        {
          type: 'tool-kb_search',
          toolCallId: 'call-1',
          state: 'output-available',
          input: { query: 'lookup' },
          output: [{ id: 'tool-source', title: 'Tool result' }],
        },
        { type: 'text', text },
      ],
      sources,
    );
    expect(stripped.get(2)).toBe(
      'Start.\nPair [cite:missing, also-missing], then [5].\n' +
        'Provider and unknown citeknownmissing.\nTool.',
    );
  });

  test('preserves escapes, code and Markdown links, including citations inside link labels and targets', () => {
    const protectedLines = [
      String.raw`Literal \[1\] and \[cite:known\] and [cite:missing].`,
      '`[1]  [cite:known]` and [1](https://link.example) and [1][ref].',
      '[Label [nested [1]] and `[1]`](https://example.com/a_(b(c))/[cite:known]).',
      '[1][2] and [2].',
      '',
      '[2]: https://example.com/reference',
      '',
      '> ```',
      '> [1] [cite:known]',
      '> ```',
      '',
      '    [1] [cite:known]',
    ];
    const prefix = protectedLines.join('\n');
    expect(strip(prefix + '\n\nCited [1] and [cite:known].')).toBe(prefix + '\n\nCited and.');
  });

  test('handles CRLF multiline links without shifting later citation edits', () => {
    const input = '[Label [1]](\r\nhttps://example.test) and [cite:known]\r\nwith [1].';
    expect(strip(input)).toBe('[Label [1]](\r\nhttps://example.test) and\r\nwith.');
  });

  test.each(['[1]: some note', '[1](not a url)', '[1](https://example.com'])(
    'preserves invalid or incomplete Markdown link syntax in %s',
    (literal) => {
      expect(strip(`${literal}\n\nCited [1].`)).toBe(`${literal}\n\nCited.`);
      expect(
        resolveMessageCitations(partsWithText(literal), sources).textByPartIndex.get(1)?.markdown,
      ).toBe(literal);
    },
  );

  test('strips only targeted text parts using sources from the full message', () => {
    const parts: CherryMessagePart[] = [
      { type: 'text', text: 'Process [1] [cite:known].' },
      { type: 'source-url', sourceId: 'citation-0', url: 'https://example.com' },
      { type: 'text', text: 'Answer [1] [cite:known].' },
    ];

    expect(stripMessageCitations(parts, sources, new Set([2]))).toEqual(new Map([[2, 'Answer.']]));
  });

  test('repairs horizontal whitespace at contiguous deletion points only', () => {
    const input = [
      '说明 [cite:known] 。',
      'word [cite:known], next',
      'word\t[cite:known]   next  unchanged',
      'word[cite:known][1]next',
      'word [cite:known] : next',
      '文本　[cite:known]　，继续',
      ' [cite:known] start',
      'end [cite:known]  ',
      ' [cite:known] [1]  ',
      '| left  | right |',
    ];
    expect(strip(input.join('\n'))).toBe(
      '说明。\nword, next\nword next  unchanged\nword next\nword: next\n文本，继续\nstart\nend\n\n| left  | right |',
    );
  });
});

describe('conversation citation scope', () => {
  test('normalizes spaced citation tags and trailing separators, preserving empty tags', () => {
    const id = 'a1b2c3d4-1';
    const parts: CherryMessagePart[] = [
      { type: 'source-url', sourceId: id, url: 'https://example.com' },
      {
        type: 'text',
        text: `[cite: ${id}] [cite:${id} ] [cite: ${id}, ] [cite: ]`,
      },
    ];
    const citation = '[❶](cite:https%3A%2F%2Fexample.com)';
    expect(resolveMessageCitations(parts).textByPartIndex.get(1)).toEqual({
      markdown: `${citation} ${citation} ${citation} [cite: ]`,
      plainText: '[1] [1] [1] [cite: ]',
    });
    expect(citationIds(parts)).toEqual([id]);
    expect(citationIds([{ type: 'text', text: '[cite: ]' }])).toEqual([]);
  });

  test('shares scoped native URLs with later turns while keeping local IDs in the original turn', () => {
    const id = 'a1b2c3d4-1';
    const localIds = ['native-1', 'citation-0', 'source-1', '1', 'turn0search0'];
    const url = 'https://example.com/native';
    const registry = conversationCitationSources([
      {
        id: 'before',
        parts: [{ type: 'text', text: `[cite:${id}]` }],
        sources: [],
      },
      {
        id: 'native',
        parts: [id, ...localIds].map((sourceId) => ({ type: 'source-url', sourceId, url })),
        sources: [],
      },
      {
        id: 'after',
        parts: [{ type: 'text', text: `[cite: ${[id, ...localIds].join(', ')}; ]` }],
        sources: [],
      },
    ]);
    expect(registry.get('before')).toEqual([]);
    expect(registry.get('native')).toEqual([]);
    expect(registry.get('after')).toEqual([{ id, title: url, url }]);
  });

  test('prefers an explicit source over a scoped native URL for the same ID', () => {
    const id = 'a1b2c3d4-1';
    const source = { id, title: 'Explicit', url: 'https://example.com/explicit' };
    const registry = conversationCitationSources([
      {
        id: 'earlier',
        parts: [{ type: 'source-url', sourceId: id, url: 'https://example.com/native' }],
        sources: [source],
      },
      { id: 'after', parts: [{ type: 'text', text: `[cite:${id}]` }], sources: [] },
    ]);
    expect(registry.get('after')).toEqual([source]);
  });

  test('defers inspecting native source IDs until a later message cites an unresolved scoped ID', () => {
    const readSourceId = jest.fn(() => 'native-1');
    const registry = conversationCitationSources([
      {
        id: 'native',
        parts: [
          { type: 'text', text: 'Grounded answer' },
          {
            type: 'source-url',
            url: 'https://native.example',
            get sourceId() {
              return readSourceId();
            },
          },
        ],
        sources: [],
      },
      { id: 'follow-up', parts: [{ type: 'text', text: '[cite:lookup-1]' }], sources: [] },
    ]);
    expect(registry.get('follow-up')).toEqual([]);
    expect(readSourceId).not.toHaveBeenCalled();
  });

  test('uses earlier confirmed tool IDs without leaking future or native source IDs', () => {
    const source = { id: 'lookup-1', title: 'Earlier', url: 'https://example.com' };
    const registry = conversationCitationSources([
      { id: 'early', parts: [{ type: 'text', text: '[cite:future-1]' }], sources: [source] },
      {
        id: 'native',
        parts: [{ type: 'source-url', sourceId: 'native-1', url: 'https://native.example' }],
        sources: [],
      },
      {
        id: 'answer',
        parts: [{ type: 'text', text: '[cite:lookup-1] [cite:native-1]' }],
        sources: [{ ...source, id: 'future-1' }],
      },
    ]);
    expect(registry.get('early')).toEqual([source]);
    expect(registry.get('answer')?.map((item) => item.id)).toEqual(['future-1', 'lookup-1']);
  });

  test('resolves known provider and multi-ID marks, preserving code and unknown marks', () => {
    const parts: CherryMessagePart[] = [
      { type: 'source-url', sourceId: 'turn0search0', url: 'https://example.com' },
      {
        type: 'text',
        text: '[1] citeturn0search0 [cite:turn0search0, missing] `[1]` citeunknown',
      },
    ];
    expect(resolveMessageCitations(parts).textByPartIndex.get(1)?.plainText).toBe(
      '[1] [1] [1][cite:missing] `[1]` citeunknown',
    );
    expect(citationIds(parts)).toEqual(['turn0search0', 'missing', 'unknown']);
  });

  test('maps 0-based provider citation IDs and consecutive numeric markers accurately', () => {
    const parts: CherryMessagePart[] = [
      { type: 'source-url', sourceId: 'citation-2', url: 'https://third.example' },
      { type: 'source-url', sourceId: 'citation-0', url: 'https://first.example' },
      { type: 'source-url', sourceId: 'citation-1', url: 'https://second.example' },
      {
        type: 'text',
        text: 'Claim [1][2] and [3], skip [4], [1](https://link.example), [1][ref].',
      },
    ];
    const resolved = resolveMessageCitations(parts);
    expect(resolved.textByPartIndex.get(3)).toEqual({
      markdown:
        'Claim [❶](cite:https%3A%2F%2Ffirst.example)[❷](cite:https%3A%2F%2Fsecond.example) and [❸](cite:https%3A%2F%2Fthird.example), skip [4], [1](https://link.example), [1][ref].',
      plainText: 'Claim [1][2] and [3], skip [4], [1](https://link.example), [1][ref].',
    });

    const sparse: CherryMessagePart[] = [
      { type: 'source-url', sourceId: 'citation-0', url: 'https://first.example' },
      { type: 'source-url', sourceId: 'citation-2', url: 'https://third.example' },
      { type: 'text', text: 'Only [2] literal and [3] cited.' },
    ];
    const sparseResolved = resolveMessageCitations(sparse);
    expect(sparseResolved.textByPartIndex.get(2)).toEqual({
      markdown: 'Only [2] literal and [❶](cite:https%3A%2F%2Fthird.example) cited.',
      plainText: 'Only [2] literal and [1] cited.',
    });
  });
});
