import { buildKeywordRegexes } from '@cherrystudio/universal/utils/keywordSearch';

import { getSearchHighlightSegments } from '../searchHighlight';

describe('getSearchHighlightSegments', () => {
  test.each(['', ' \n\t  ', 'unmatched', 'very-long-search-term'])(
    'returns a plain segment for %j',
    (query) => {
      expect(getSearchHighlightSegments('Some text', query)).toEqual([
        { text: 'Some text', highlighted: false },
      ]);
    },
  );

  test('handles empty source text', () => {
    expect(getSearchHighlightSegments('', 'term')).toEqual([{ text: '', highlighted: false }]);
  });

  test('finds case-insensitive, deduplicated terms in their original casing and order', () => {
    expect(getSearchHighlightSegments('React and NATIVE', ' native\tREACT react\n')).toEqual([
      { text: 'React', highlighted: true },
      { text: ' and ', highlighted: false },
      { text: 'NATIVE', highlighted: true },
    ]);
  });

  test('finds CJK substrings within continuous text', () => {
    expect(getSearchHighlightSegments('正在安排计划以及東京旅行', '计划 東京')).toEqual([
      { text: '正在安排', highlighted: false },
      { text: '计划', highlighted: true },
      { text: '以及', highlighted: false },
      { text: '東京', highlighted: true },
      { text: '旅行', highlighted: false },
    ]);
  });

  test('normalizes whitespace in quoted terms to match collapsed message snippets', () => {
    expect(
      getSearchHighlightSegments('React: native app and native code', 'react "native   app"'),
    ).toEqual([
      { text: 'React', highlighted: true },
      { text: ': ', highlighted: false },
      { text: 'native app', highlighted: true },
      { text: ' and native code', highlighted: false },
    ]);
  });

  test('matches the trimmed literal query with quotes and internal spaces intact', () => {
    expect(
      getSearchHighlightSegments('A "Plan  2026" draft', '  "plan  2026"  ', 'literal'),
    ).toEqual([
      { text: 'A ', highlighted: false },
      { text: '"Plan  2026"', highlighted: true },
      { text: ' draft', highlighted: false },
    ]);
  });

  test.each([
    ['Plan  2026', '"plan  2026"'],
    ['"Plan 2026"', '"plan  2026"'],
    ['2026 Plan', 'plan 2026'],
  ])('leaves %j plain for the literal query %j', (text, query) => {
    expect(getSearchHighlightSegments(text, query, 'literal')).toEqual([
      { text, highlighted: false },
    ]);
  });

  test('merges overlapping occurrences of a term and adjacent matches of other terms', () => {
    expect(getSearchHighlightSegments('bananabox!', 'ana box')).toEqual([
      { text: 'b', highlighted: false },
      { text: 'ananabox', highlighted: true },
      { text: '!', highlighted: false },
    ]);
    expect(getSearchHighlightSegments('abcdef', 'abcd cd ef')).toEqual([
      { text: 'abcdef', highlighted: true },
    ]);
  });

  test('treats regular expression punctuation literally', () => {
    expect(getSearchHighlightSegments('Use .*+?()[] as text.', '.*+?()[]')).toEqual([
      { text: 'Use ', highlighted: false },
      { text: '.*+?()[]', highlighted: true },
      { text: ' as text.', highlighted: false },
    ]);
  });

  test('uses backend case folding and keeps offsets in the original text', () => {
    const text = 'İ and 😀X';
    const [i, x] = buildKeywordRegexes(['i', 'x'], { flags: 'i', matchMode: 'substring' });
    expect(i.exec(text)).toBeNull();
    expect(x.exec(text)?.index).toBe('İ and 😀'.length);

    expect(getSearchHighlightSegments(text, 'i x')).toEqual([
      { text: 'İ and 😀', highlighted: false },
      { text: 'X', highlighted: true },
    ]);
  });

  test('caps merged ranges at the first eight and preserves the rest as plain text', () => {
    const text = 'aa '.repeat(9) + 'bb';
    const segments = getSearchHighlightSegments(text, 'bb a aa');
    expect(
      segments.filter((segment) => segment.highlighted).map((segment) => segment.text),
    ).toEqual(Array(8).fill('aa'));
    expect(segments.at(-1)).toEqual({ text: ' aa bb', highlighted: false });
    expect(segments.map((segment) => segment.text).join('')).toBe(text);
  });
});
