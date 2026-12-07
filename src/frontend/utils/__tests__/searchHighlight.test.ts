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

  test('matches a quoted phrase as a single term, like message search', () => {
    expect(
      getSearchHighlightSegments('React: native app and native code', 'react "native app"'),
    ).toEqual([
      { text: 'React', highlighted: true },
      { text: ': ', highlighted: false },
      { text: 'native app', highlighted: true },
      { text: ' and native code', highlighted: false },
    ]);
  });

  test('merges overlapping occurrences of a term and adjacent matches of other terms', () => {
    expect(getSearchHighlightSegments('bananabox!', 'a ana box')).toEqual([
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

  test('preserves offsets when case conversion expands characters', () => {
    expect(getSearchHighlightSegments('İ and 😀X', 'i x')).toEqual([
      { text: 'İ', highlighted: true },
      { text: ' and 😀', highlighted: false },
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
