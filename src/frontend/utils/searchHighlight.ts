import {
  buildKeywordRegexes,
  splitKeywordsToTerms,
} from '@cherrystudio/universal/utils/keywordSearch';

const MAX_HIGHLIGHT_RANGES = 8;
const MAX_CACHED_MATCHERS = 16;
const matcherCache = new Map<string, RegExp[]>();

export type SearchHighlightMode = 'terms' | 'literal';
type HighlightSegment = { text: string; highlighted: boolean };
type HighlightRange = { start: number; end: number };

function getKeywordMatchers(query: string, mode: SearchHighlightMode): RegExp[] {
  const key = `${mode}:${query}`;
  const cached = matcherCache.get(key);
  if (cached) return cached;

  const terms =
    mode === 'literal'
      ? [query.trim()]
      : [...new Set(splitKeywordsToTerms(query).map((term) => term.replace(/\s+/g, ' ')))];
  const matchers = buildKeywordRegexes(terms, { flags: 'gi', matchMode: 'substring' });
  if (matcherCache.size >= MAX_CACHED_MATCHERS) {
    const oldest = matcherCache.keys().next().value;
    if (oldest !== undefined) matcherCache.delete(oldest);
  }
  matcherCache.set(key, matchers);
  return matchers;
}

/** Finds literal, case-insensitive matches while preserving the original text. */
export function getSearchHighlightSegments(
  text: string,
  query: string,
  mode: SearchHighlightMode = 'terms',
): HighlightSegment[] {
  if (text.length === 0) return [{ text, highlighted: false }];

  const matches: HighlightRange[] = [];
  for (const regex of getKeywordMatchers(query, mode)) {
    regex.lastIndex = 0;
    for (let match = regex.exec(text); match !== null; match = regex.exec(text)) {
      matches.push({ start: match.index, end: match.index + match[0].length });
      // Resume one character after the start so another occurrence can overlap this one.
      regex.lastIndex = match.index + 1;
    }
  }
  matches.sort((a, b) => a.start - b.start);

  const ranges: HighlightRange[] = [];
  for (const { start, end } of matches) {
    const previous = ranges[ranges.length - 1];
    if (previous && start <= previous.end) {
      previous.end = Math.max(previous.end, end);
    } else {
      if (ranges.length === MAX_HIGHLIGHT_RANGES) break;
      ranges.push({ start, end });
    }
  }

  const segments: HighlightSegment[] = [];
  let position = 0;
  for (const { start, end } of ranges) {
    if (position < start) segments.push({ text: text.slice(position, start), highlighted: false });
    segments.push({ text: text.slice(start, end), highlighted: true });
    position = end;
  }
  if (position < text.length) segments.push({ text: text.slice(position), highlighted: false });
  return segments;
}
