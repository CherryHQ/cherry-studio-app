import { normalizeLatexDelimiters } from './normalize-latex-delimiters';

type Segment = { kind: 'text' | 'math'; value: string };

const WHITESPACE = /\s/;
const ASCII_ALNUM = /[0-9A-Za-z]/;
const ASCII_ALPHA = /[A-Za-z]/;
const INLINE_ESCAPE = /([\\*_~`[\]<$|])/g;
const BLOCK_PREFIX = /^([ \t]*)([-+#>=])/;
const ORDERED_LIST_PREFIX = /^([ \t]*\d+)([.)])(?=[ \t]|$)/;

/**
 * Prepare card copy that contains LaTeX math for `EnrichedMarkdownText`.
 *
 * Returns `null` when the text contains no valid inline (`$...$`, `\(...\)`)
 * or display (`$$...$$`, `\[...\]`) math formula so callers can keep rendering
 * plain `Text` / `Typography.*` with zero native Markdown overhead.
 *
 * Non-math segments have Markdown block/inline triggers escaped so values like
 * `"- $\\frac{1}{2}$"` or `"1. $x^2$"` keep their literal prefixes instead of
 * becoming lists.
 */
export function prepareMathMarkdown(text: string): string | null {
  if (!text.includes('$') && !text.includes('\\')) return null;

  const normalized = normalizeLatexDelimiters(text, false);
  if (!normalized.includes('$')) return null;

  const segments: Segment[] = [];
  let textStart = 0;
  let hasMath = false;
  let index = 0;

  const flushText = (end: number) => {
    if (end > textStart) {
      segments.push({ kind: 'text', value: normalized.slice(textStart, end) });
    }
  };

  while (index < normalized.length) {
    const ch = normalized[index];

    if (ch === '\\' && normalized[index + 1] === '$') {
      index += 2;
      continue;
    }

    if (ch === '$') {
      if (normalized[index + 1] === '$') {
        const close = findDisplayMathEnd(normalized, index + 2);
        if (close !== -1) {
          flushText(index);
          segments.push({ kind: 'math', value: normalized.slice(index, close + 2) });
          hasMath = true;
          index = close + 2;
          textStart = index;
          continue;
        }
        // Unmatched `$$` run: consume consecutive `$` chars as plain text.
        while (normalized[index] === '$') index += 1;
        continue;
      }

      if (
        (index === 0 || !ASCII_ALNUM.test(normalized[index - 1])) &&
        index + 1 < normalized.length &&
        !WHITESPACE.test(normalized[index + 1])
      ) {
        const close = findInlineMathEnd(normalized, index + 1);
        if (close !== -1) {
          flushText(index);
          segments.push({ kind: 'math', value: normalized.slice(index, close + 1) });
          hasMath = true;
          index = close + 1;
          textStart = index;
          continue;
        }
      }
    }

    index += 1;
  }

  if (!hasMath) return null;
  flushText(normalized.length);

  let atLineStart = true;
  const output: string[] = [];

  for (const segment of segments) {
    if (segment.kind === 'math') {
      output.push(segment.value);
      atLineStart = segment.value.endsWith('\n');
      continue;
    }

    const parts = segment.value.split('\n');
    for (let i = 0; i < parts.length; i += 1) {
      if (i > 0) {
        output.push('\n');
        atLineStart = true;
      }
      const line = parts[i];
      if (!line) continue;
      output.push(escapeTextSegment(line, atLineStart));
      atLineStart = false;
    }
  }

  return output.join('');
}

function findDisplayMathEnd(text: string, bodyStart: number): number {
  let index = bodyStart;
  while (index < text.length) {
    const ch = text[index];
    if (ch === '\\' && index + 1 < text.length) {
      index += 2;
      continue;
    }
    if (ch === '$' && text[index + 1] === '$') {
      if (text.slice(bodyStart, index).trim().length > 0) return index;
      return -1;
    }
    index += 1;
  }
  return -1;
}

function findInlineMathEnd(text: string, bodyStart: number): number {
  let index = bodyStart;
  while (index < text.length) {
    const ch = text[index];
    if (ch === '\\' && index + 1 < text.length) {
      index += 2;
      continue;
    }
    if (ch === '\n' && startsBlankLine(text, index + 1)) {
      return -1;
    }
    if (ch === '$') {
      if (text[index + 1] === '$') return -1;
      if (index <= bodyStart) return -1;

      const prev = text[index - 1];
      if (WHITESPACE.test(prev) && !isEscapedChar(text, index - 1)) return -1;

      const next = text[index + 1];
      if (next !== undefined && ASCII_ALNUM.test(next)) return -1;
      if (next === '\\' && text[index + 2] !== undefined && ASCII_ALPHA.test(text[index + 2])) {
        return -1;
      }

      return index;
    }
    index += 1;
  }
  return -1;
}

function startsBlankLine(text: string, from: number): boolean {
  let index = from;
  while (index < text.length && (text[index] === ' ' || text[index] === '\t')) {
    index += 1;
  }
  return text[index] === '\n' || (text[index] === '\r' && text[index + 1] === '\n');
}

function isEscapedChar(text: string, position: number): boolean {
  let backslashes = 0;
  for (let i = position - 1; i >= 0 && text[i] === '\\'; i -= 1) {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
}

function escapeTextSegment(line: string, atLineStart: boolean): string {
  let escaped = line.replace(INLINE_ESCAPE, '\\$1');
  if (atLineStart) {
    escaped = escaped.replace(BLOCK_PREFIX, '$1\\$2');
    escaped = escaped.replace(ORDERED_LIST_PREFIX, '$1\\$2');
  }
  return escaped;
}
