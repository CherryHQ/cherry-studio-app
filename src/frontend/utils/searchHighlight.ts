import { splitKeywordsToTerms } from '@cherrystudio/universal/utils/keywordSearch';

const MAX_HIGHLIGHT_RANGES = 8;

type HighlightSegment = { text: string; highlighted: boolean };
type TermNode = {
  children: Map<string, TermNode>;
  fallback?: TermNode;
  matchLength: number;
};

/** Finds literal, case-insensitive matches while preserving the original text. */
export function getSearchHighlightSegments(text: string, query: string): HighlightSegment[] {
  const terms = new Set(splitKeywordsToTerms(query));
  if (terms.size === 0 || text.length === 0) return [{ text, highlighted: false }];

  const folded = text.toLowerCase();
  const root = buildTermMatcher(terms, folded.length);
  if (root.children.size === 0) return [{ text, highlighted: false }];

  // Scan backwards so the longest match at each starting position is enough to merge ranges.
  const matchLengths = new Uint32Array(folded.length);
  let node = root;
  for (let index = folded.length - 1; index >= 0; index -= 1) {
    node = advance(root, node, folded[index]);
    matchLengths[index] = node.matchLength;
  }

  // Lowercasing can expand a character (for example, İ). Slice using source offsets.
  const offsets = folded.length !== text.length ? getSourceOffsets(text) : undefined;
  const ranges: { start: number; end: number }[] = [];
  for (let index = 0; index < matchLengths.length; index += 1) {
    const matchLength = matchLengths[index];
    if (matchLength === 0) continue;
    const start = offsets?.[index] ?? index;
    const lastMatchIndex = index + matchLength - 1;
    const end = (offsets?.[lastMatchIndex] ?? lastMatchIndex) + 1;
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

// A reversed Aho–Corasick matcher shares term prefixes and scans the text in linear time.
function buildTermMatcher(terms: ReadonlySet<string>, textLength: number): TermNode {
  const root: TermNode = { children: new Map(), matchLength: 0 };
  for (const term of terms) {
    if (term.length > textLength) continue;
    let node = root;
    for (let index = term.length - 1; index >= 0; index -= 1) {
      const character = term[index];
      let child = node.children.get(character);
      if (!child) {
        child = { children: new Map(), matchLength: 0 };
        node.children.set(character, child);
      }
      node = child;
    }
    node.matchLength = term.length;
  }

  const nodes = [...root.children.values()];
  for (const node of nodes) node.fallback = root;
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];
    for (const [character, child] of node.children) {
      const fallback = advance(root, node.fallback ?? root, character);
      child.fallback = fallback;
      child.matchLength = Math.max(child.matchLength, fallback.matchLength);
      nodes.push(child);
    }
  }
  return root;
}

function advance(root: TermNode, node: TermNode, character: string): TermNode {
  let next = node.children.get(character);
  while (!next && node.fallback) {
    node = node.fallback;
    next = node.children.get(character);
  }
  return next ?? root;
}

function getSourceOffsets(text: string): number[] {
  const offsets: number[] = [];
  let position = 0;
  for (const character of text) {
    const length = character.toLowerCase().length;
    for (let index = 0; index < length; index += 1) {
      offsets.push(position + Math.min(index, character.length - 1));
    }
    position += character.length;
  }
  return offsets;
}
