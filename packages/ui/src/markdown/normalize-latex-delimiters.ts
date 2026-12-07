// Accept fences inside quotes and lists as well as at the document root.
const CODE_FENCE = /^(?: {0,3}>[ \t]?)* {0,3}(?:(?:[-+*]|\d+[.)])[ \t]+)?(`{3,}|~{3,})(.*)$/;
// A `\[` that owns its line opens a display block that may span blank lines.
const BLOCK_OPENER = /^((?: {0,3}>[ \t]?)*) {0,3}\\\[[ \t]*\r?$/;
const QUOTE_PREFIX = /^(?: {0,3}>[ \t]?)+/;
// A paragraph ends at the first blank line. Code spans and inline math cannot cross it.
const BLANK_LINE = /\n[ \t]*\r?\n/g;
// `\[1\]` is how Markdown escapes a citation bracket; only convert brackets that
// contain something a TeX formula needs.
const TEX_SIGNAL = /[\\^_={}+<>]/;
const TEX_COMMAND = /\\[a-zA-Z]+/;
const TEXT_COMMAND_PREFIX =
  /^\\(?:text|textrm|textbf|textit|textsf|texttt|mathrm|mathbf|mathit|mathsf|mathtt|operatorname|mbox|hbox)\{/;

/**
 * Adapt TeX `\(...\)` and `\[...\]` delimiters to dollar math and conservatively
 * degrade clearly malformed/unpaired inline LaTeX fragments (such as `$\text{＋$}`)
 * to readable plain text without rewriting stored messages. Inline decisions never
 * depend on text beyond the current paragraph, and while streaming an undecidable
 * tail is withheld, so every output is a prefix of the next one.
 */
export function normalizeLatexDelimiters(markdown: string, isStreaming = false): string {
  if (!markdown.includes('\\') && !(isStreaming && markdown.endsWith('$'))) return markdown;

  const parts: string[] = [];
  let copiedUntil = 0;
  let index = 0;
  let fence = '';
  let paragraphEnd = -1;
  // An unclosed backtick in the final paragraph may still become a code span.
  let pendingCodeSpan = false;

  while (index < markdown.length) {
    if (index === 0 || markdown[index - 1] === '\n') {
      const nextLine = markdown.indexOf('\n', index);
      const lineEnd = nextLine === -1 ? markdown.length : nextLine;
      const line = markdown.slice(index, lineEnd).replace(/\r$/, '');
      const match = CODE_FENCE.exec(line);

      if (fence) {
        if (
          match &&
          match[1][0] === fence[0] &&
          match[1].length >= fence.length &&
          !match[2].trim()
        ) {
          fence = '';
        }
        index = lineEnd + 1;
        continue;
      }

      if (match && (match[1][0] !== '`' || !match[2].includes('`'))) {
        fence = match[1];
        index = lineEnd + 1;
        continue;
      }

      const block = BLOCK_OPENER.exec(line);
      if (block) {
        const opener = index + line.indexOf('\\[');
        const closing = findBlockEnd(markdown, lineEnd);
        if (closing === -1 && isStreaming) {
          return parts.join('') + markdown.slice(copiedUntil, opener);
        }
        if (closing !== -1) {
          const body = formulaBody(markdown.slice(lineEnd, closing), '[', Boolean(block[1]));
          parts.push(markdown.slice(copiedUntil, opener), '$$', body, '$$');
          index = closing + 2;
          copiedUntil = index;
          continue;
        }
      }
    }

    if (index >= paragraphEnd) {
      paragraphEnd = findParagraphEnd(markdown, index);
      pendingCodeSpan = false;
    }

    const character = markdown[index];
    if (character === '`') {
      const end = runEnd(markdown, index);
      const closing = findCodeSpanEnd(markdown, end, end - index, paragraphEnd);
      if (closing !== -1) {
        index = closing + (end - index);
        continue;
      }
      if (isStreaming && paragraphEnd === markdown.length) pendingCodeSpan = true;
      index = end;
      continue;
    }

    if (character === '$') {
      const end = runEnd(markdown, index);
      // Display math `$$...$$` is never treated as an inline malformed fragment.
      if (end - index >= 2) {
        index = end;
        continue;
      }

      const next = markdown[index + 1];
      // A streaming chunk can end right after `$` before `\` arrives.
      if (next === undefined && isStreaming) {
        return parts.join('') + markdown.slice(copiedUntil, index);
      }

      if (next !== '\\') {
        const closing = findClosingDollar(markdown, index + 1, paragraphEnd);
        if (closing !== -1) {
          const body = markdown.slice(index + 1, closing);
          const hasBalancedBody =
            body.length > 0 && !/^\s|\s$/.test(body) && analyzeBraces(body).balanced;
          const afterClosing = markdown[closing + 1];
          const deferClosing =
            (isStreaming && afterClosing === undefined) ||
            (afterClosing === '\\' &&
              ((isStreaming && paragraphEnd === markdown.length) ||
                findClosingDollar(markdown, closing + 1, paragraphEnd) !== -1));
          if (hasBalancedBody && !deferClosing) {
            index = closing + 1;
            continue;
          }
        }
        index += 1;
        continue;
      }

      // Single `$` immediately followed by a backslash (`$\...`).
      const closing = findClosingDollar(markdown, index + 1, paragraphEnd);
      if (closing !== -1) {
        const body = markdown.slice(index + 1, closing);
        const braces = analyzeBraces(body);
        if (braces.balanced || !TEX_COMMAND.test(body)) {
          if (isStreaming && pendingCodeSpan) {
            return parts.join('') + markdown.slice(copiedUntil, index);
          }
          index = closing + 1;
          continue;
        }

        // Clearly malformed inline `$...$` with unbalanced braces (e.g. `$\text{＋$}` or `$\text{+$`).
        if (isStreaming && pendingCodeSpan) {
          return parts.join('') + markdown.slice(copiedUntil, index);
        }
        let trailingBraces = 0;
        while (trailingBraces < braces.unclosed && markdown[closing + 1 + trailingBraces] === '}') {
          trailingBraces += 1;
        }
        if (
          isStreaming &&
          trailingBraces < braces.unclosed &&
          closing + 1 + trailingBraces === markdown.length
        ) {
          return parts.join('') + markdown.slice(copiedUntil, index);
        }

        const degraded = degradeMalformedLatexBody(body);
        parts.push(markdown.slice(copiedUntil, index), degraded);
        index = closing + 1 + trailingBraces;
        copiedUntil = index;
        continue;
      }

      // No closing `$` in this paragraph yet.
      if (isStreaming && (paragraphEnd === markdown.length || pendingCodeSpan)) {
        return parts.join('') + markdown.slice(copiedUntil, index);
      }
      const commandMatch = TEXT_COMMAND_PREFIX.exec(markdown.slice(index + 1, paragraphEnd));
      if (commandMatch) {
        const closeBrace = findMatchingBrace(
          markdown,
          index + 1 + commandMatch[0].length,
          paragraphEnd,
        );
        if (closeBrace !== -1) {
          const degraded = degradeMalformedLatexBody(markdown.slice(index + 1, closeBrace + 1));
          parts.push(markdown.slice(copiedUntil, index), degraded);
          index = closeBrace + 1;
          copiedUntil = index;
          continue;
        }
      }

      index += 1;
      continue;
    }

    if (character === '\\') {
      const next = markdown[index + 1];
      if (next === '(' || next === '[') {
        const closing = findClosingDelimiter(markdown, index + 2, next, paragraphEnd);
        // Streaming withholds the tail while a later chunk could still change
        // this formula, which keeps Streamdown's input append-only.
        const undecided = closing === -1 ? paragraphEnd === markdown.length : pendingCodeSpan;
        if (isStreaming && undecided) return parts.join('') + markdown.slice(copiedUntil, index);
        if (closing === -1) {
          index += 2;
          continue;
        }

        const rawBody = formulaBody(
          markdown.slice(index + 2, closing),
          next,
          isQuoted(markdown, index),
        );
        const body = next === '(' ? trimInlineBody(rawBody) : rawBody;
        if ((next === '[' && !TEX_SIGNAL.test(body)) || (next === '(' && !body)) {
          index += 2;
          continue;
        }

        const delimiter = next === '(' ? '$' : '$$';
        parts.push(markdown.slice(copiedUntil, index), delimiter, body, delimiter);
        index = closing + 2;
        copiedUntil = index;
        continue;
      }

      // A chunk can end between the backslash and its opening bracket.
      if (next === undefined && isStreaming) {
        return parts.join('') + markdown.slice(copiedUntil, index);
      }
      index += 2;
      continue;
    }

    index += 1;
  }

  return parts.length ? parts.join('') + markdown.slice(copiedUntil) : markdown;
}

function findParagraphEnd(text: string, from: number): number {
  BLANK_LINE.lastIndex = from;
  const match = BLANK_LINE.exec(text);
  return match ? match.index : text.length;
}

function runEnd(text: string, start: number): number {
  let end = start + 1;
  while (text[end] === text[start]) end += 1;
  return end;
}

function findCodeSpanEnd(text: string, start: number, length: number, limit: number): number {
  let index = start;
  while (index < limit) {
    if (text[index] === '`') {
      const end = runEnd(text, index);
      if (end - index === length) return index;
      index = end;
    } else {
      index += 1;
    }
  }
  return -1;
}

/** Locate the `\)` or `\]` that balances an opener, counting nested delimiters. */
function findClosingDelimiter(text: string, start: number, opener: string, limit: number): number {
  const closer = opener === '(' ? ')' : ']';
  let depth = 1;
  let index = start;
  while (index < limit) {
    if (text[index] === '\\') {
      const next = text[index + 1];
      if (next === opener) depth += 1;
      if (next === closer && --depth === 0) return index;
      index += 2;
    } else {
      index += 1;
    }
  }
  return -1;
}

/** A display block closes at a balanced `\]` that ends its line. */
function findBlockEnd(text: string, start: number): number {
  const closing = findClosingDelimiter(text, start, '[', text.length);
  if (closing === -1) return -1;
  const lineEnd = text.indexOf('\n', closing);
  const tail = text.slice(closing + 2, lineEnd === -1 ? text.length : lineEnd);
  return tail.trim() ? -1 : closing;
}

function isQuoted(text: string, index: number): boolean {
  const lineStart = text.lastIndexOf('\n', index - 1) + 1;
  return text.slice(lineStart, index).trimStart().startsWith('>');
}

// MD4C parses blocks before math spans, so physical newlines inside a formula
// must not become headings, quotes, or paragraph boundaries. Joining lines
// would extend a TeX `%` comment over the rest of the formula, so comments go
// first, as do the quote markers of continuation lines. Nested delimiters of
// the same kind are dropped the way KaTeX users expect; TeX's explicit `\\`
// row separators remain intact.
function formulaBody(source: string, opener: string, quoted: boolean): string {
  const closer = opener === '(' ? ')' : ']';
  return source
    .split(/\r\n?|\n/)
    .map((rawLine) => {
      const line = quoted ? rawLine.replace(QUOTE_PREFIX, '') : rawLine;
      let result = '';
      let index = 0;
      while (index < line.length && line[index] !== '%') {
        if (line[index] !== '\\') {
          result += line[index];
          index += 1;
          continue;
        }
        const next = line[index + 1];
        if (next !== opener && next !== closer) result += line.slice(index, index + 2);
        index += 2;
      }
      return result;
    })
    .join(' ');
}

/** Single-dollar math cannot flank whitespace, so trim outer spaces from `\(...\)` without clipping `\ `. */
function trimInlineBody(body: string): string {
  const trimmed = body.trim();
  if (!trimmed) return '';
  if (body.trimEnd().length === body.length) return trimmed;
  let backslashes = 0;
  for (let i = trimmed.length - 1; i >= 0 && trimmed[i] === '\\'; i -= 1) backslashes += 1;
  return backslashes % 2 === 1 ? `${trimmed} ` : trimmed;
}

function findClosingDollar(text: string, start: number, limit: number): number {
  let index = start;
  while (index < limit) {
    if (text[index] === '\\') {
      index += 2;
      continue;
    }
    if (text[index] === '$') {
      const end = runEnd(text, index);
      if (end - index === 1) return index;
      index = end;
      continue;
    }
    index += 1;
  }
  return -1;
}

function analyzeBraces(body: string): { balanced: boolean; unclosed: number } {
  let depth = 0;
  let minDepth = 0;
  let index = 0;
  while (index < body.length) {
    if (body[index] === '\\') {
      index += 2;
      continue;
    }
    if (body[index] === '{') {
      depth += 1;
    } else if (body[index] === '}') {
      depth -= 1;
      if (depth < minDepth) minDepth = depth;
    }
    index += 1;
  }
  return { balanced: depth === 0 && minDepth === 0, unclosed: Math.max(0, depth) };
}

function findMatchingBrace(text: string, start: number, limit: number): number {
  let depth = 1;
  let index = start;
  while (index < limit) {
    if (text[index] === '\\') {
      index += 2;
      continue;
    }
    if (text[index] === '{') {
      depth += 1;
    } else if (text[index] === '}' && --depth === 0) {
      return index;
    }
    index += 1;
  }
  return -1;
}

function degradeMalformedLatexBody(body: string): string {
  const tokens: string[] = [];
  const braceStack: { kind: 'wrapper' | 'literal'; tokenIndex?: number }[] = [];
  let index = 0;

  while (index < body.length) {
    if (body[index] === '\\') {
      const match = TEXT_COMMAND_PREFIX.exec(body.slice(index));
      if (match) {
        braceStack.push({ kind: 'wrapper' });
        index += match[0].length;
        continue;
      }
      const next = body[index + 1];
      if (next && '%&#_${}'.includes(next)) {
        tokens.push(next);
        index += 2;
        continue;
      }
    }

    if (body[index] === '{') {
      braceStack.push({ kind: 'literal', tokenIndex: tokens.length });
      tokens.push('{');
      index += 1;
      continue;
    }

    if (body[index] === '}') {
      const open = braceStack.pop();
      if (open?.kind === 'literal') {
        tokens.push('}');
      }
      index += 1;
      continue;
    }

    tokens.push(body[index]);
    index += 1;
  }

  for (const open of braceStack) {
    if (open.kind === 'literal' && open.tokenIndex !== undefined) {
      tokens[open.tokenIndex] = '';
    }
  }

  return tokens.join('');
}
