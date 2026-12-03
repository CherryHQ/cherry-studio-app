export type MermaidMarkdownPart =
  | { kind: 'markdown'; key: string; markdown: string }
  | { kind: 'mermaid'; key: string; markdown: string; source: string };

type Container = 'quote' | number;
type Fence = {
  marker: string;
  length: number;
  indent: number;
  diagram?: { start: number; lines: string[] };
};

const MERMAID_CANDIDATE = /^ {0,3}(?:\x60{3,}|~{3,})[^\S\r\n]*mermaid(?=\s|$)/im;
const FENCE = /^(\x60{3,}|~{3,})(.*)$/s;
const LIST_MARKER = /^([-+*]|(\d{1,9})[.)])(?=[ \t]|$)/;
const THEMATIC_BREAK = /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const ATX_HEADING = /^#{1,6}(?:[ \t]|$)/;
const SETEXT_UNDERLINE = /^(?:=+|-+)[ \t]*$/;

// CommonMark HTML types 1–5 end at their closing sequence. Types 6 and 7 end at
// a blank line, and type 7 cannot interrupt an open paragraph.
const HTML_ENDS: readonly (readonly [RegExp, RegExp])[] = [
  [/^<(?:script|pre|style|textarea)(?=[ \t>]|$)/i, /<\/(?:script|pre|style|textarea)>/i],
  [/^<!--/, /-->/],
  [/^<\?/, /\?>/],
  [/^<![A-Za-z]/, />/],
  [/^<!\[CDATA\[/, /\]\]>/],
];
const HTML_BLOCK_TAG =
  /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?=[ \t]|\/?>|$)/i;
const HTML_OTHER_TAG =
  /^(?:<[A-Za-z][A-Za-z0-9-]*(?:[ \t]+[A-Za-z_:][A-Za-z0-9:._-]*(?:[ \t]*=[ \t]*(?:"[^"]*"|'[^']*'|[^ \t"'=<>\x60]+))?)*[ \t]*\/?>|<\/[A-Za-z][A-Za-z0-9-]*[ \t]*>)[ \t]*$/;
const BLANK_LINE = /^[ \t]*$/;

function htmlBlockEnd(content: string, paragraph: boolean): RegExp | undefined {
  if (content[0] !== '<') return;
  for (const [start, end] of HTML_ENDS) if (start.test(content)) return end;
  if (HTML_BLOCK_TAG.test(content) || (!paragraph && HTML_OTHER_TAG.test(content)))
    return BLANK_LINE;
}

function openingFence(content: string) {
  const match = FENCE.exec(content);
  return match && (match[1][0] !== '\x60' || !match[2].includes('\x60')) ? match : null;
}

function listMarker(content: string, paragraph: boolean) {
  const match = LIST_MARKER.exec(content);
  return match &&
    (!paragraph ||
      ((!match[2] || Number(match[2]) === 1) && !BLANK_LINE.test(content.slice(match[0].length))))
    ? match[0]
    : undefined;
}

function interruptsParagraph(content: string) {
  return (
    content[0] === '>' ||
    ATX_HEADING.test(content) ||
    THEMATIC_BREAK.test(content) ||
    !!openingFence(content) ||
    !!htmlBlockEnd(content, true) ||
    !!listMarker(content, true)
  );
}

// The same line can open many nested containers. Find the thematic-break
// suffix once so checking each prefix does not rescan the whole remainder.
function thematicBreakRange(text: string) {
  let start = text.length;
  let end = -1;
  let count = 0;
  let marker = '';
  while (start > 0) {
    const char = text[start - 1];
    if (char !== ' ' && char !== '\t') {
      if (!marker) {
        if (char !== '-' && char !== '*' && char !== '_') break;
        marker = char;
      }
      if (char !== marker) break;
      if (++count === 3) end = start - 1;
    }
    start--;
  }
  return { start, end };
}

function skipIndent(text: string, index = 0, column = 0) {
  while (text[index] === ' ' || text[index] === '\t') {
    column += text[index++] === '\t' ? 4 - (column % 4) : 1;
  }
  return { index, column };
}

function quotePrefix(text: string, cursor: ReturnType<typeof skipIndent>) {
  const afterMarker = cursor.index + 1;
  const column = cursor.column + 1;
  // The optional whitespace after a quote consumes one column, even for a tab.
  const base = column + Number(text[afterMarker] === ' ' || text[afterMarker] === '\t');
  return { base, cursor: skipIndent(text, afterMarker, column) };
}

function matchContainers(
  text: string,
  containers: readonly Container[],
  quoteDepths: readonly number[],
) {
  let cursor = skipIndent(text);
  let base = 0;
  let depth = 0;
  let quoteIndex = 0;
  for (; depth < containers.length; depth++) {
    if (cursor.index === text.length) {
      // A blank line can continue a list item but still needs a quote marker.
      depth = quoteDepths[quoteIndex] ?? containers.length;
      break;
    }
    const container = containers[depth];
    if (container === 'quote') {
      if (cursor.column - base >= 4 || text[cursor.index] !== '>') break;
      ({ base, cursor } = quotePrefix(text, cursor));
      quoteIndex++;
    } else {
      if (cursor.column - base < container) break;
      base += container;
    }
  }
  return { cursor, base, depth };
}

function fencedContent(text: string, indent: number) {
  let index = 0;
  let removed = 0;
  while (removed < indent && (text[index] === ' ' || text[index] === '\t')) {
    removed += text[index++] === '\t' ? 4 - (removed % 4) : 1;
  }
  return (
    ' '.repeat(Math.max(0, removed - indent)) + text.slice(index).replace(/\0/g, '\uFFFD') + '\n'
  );
}

type Line = { start: number; end: number; text: string };

function markdownLines(markdown: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  for (const { index, 0: newline } of markdown.matchAll(/\r\n?|\n/g)) {
    const end = index + newline.length;
    lines.push({ start, end, text: markdown.slice(start, index) });
    start = end;
  }
  if (start < markdown.length)
    lines.push({ start, end: markdown.length, text: markdown.slice(start) });
  return lines;
}

/** Extract only complete, top-level Mermaid fences without breaking nested Markdown containers. */
export function splitMermaidBlocks(markdown: string, isStreaming: boolean): MermaidMarkdownPart[] {
  const unchanged: MermaidMarkdownPart[] = [{ kind: 'markdown', key: '0', markdown }];
  if (
    (!markdown.includes('\x60\x60\x60') && !markdown.includes('~~~')) ||
    !MERMAID_CANDIDATE.test(markdown)
  )
    return unchanged;

  const lines = markdownLines(markdown);
  const parts: MermaidMarkdownPart[] = [];
  const references = new Map<string, string>();
  const containers: Container[] = [];
  const quoteDepths: number[] = [];
  let emptyItemDepth = -1;
  let fence: Fence | undefined;
  let htmlEnd: RegExp | undefined;
  let paragraph = false;
  let copiedUntil = 0;

  const readContinuation = (index: number) => {
    const text = lines[index]?.text;
    if (text === undefined) return;
    const { cursor, base, depth } = matchContainers(text, containers, quoteDepths);
    if (depth !== containers.length) return;
    const content = text.slice(cursor.index);
    if (content && (cursor.column - base >= 4 || !interruptsParagraph(content))) return content;
  };

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const { text, start, end } = lines[lineIndex];
    let { cursor, base, depth } = matchContainers(text, containers, quoteDepths);
    let content = text.slice(cursor.index);
    let indent = cursor.column - base;
    if (!content && emptyItemDepth >= 0) depth = Math.min(depth, emptyItemDepth);
    emptyItemDepth = -1;
    if (depth < containers.length) {
      // The paragraph's lazy continuation may omit the enclosing list or quote prefix.
      if (
        paragraph &&
        content &&
        (indent >= 4 || (!interruptsParagraph(content) && !LIST_MARKER.test(content)))
      )
        continue;
      containers.length = depth;
      while ((quoteDepths.at(-1) ?? -1) >= depth) quoteDepths.pop();
      fence = undefined;
      htmlEnd = undefined;
      paragraph = false;
    }

    if (fence) {
      const close = indent < 4 ? FENCE.exec(content) : null;
      if (
        close &&
        close[1][0] === fence.marker &&
        close[1].length >= fence.length &&
        BLANK_LINE.test(close[2])
      ) {
        const diagram = fence.diagram;
        if (diagram && !(isStreaming && end === markdown.length && !/[\r\n]$/.test(markdown))) {
          if (diagram.start > copiedUntil) {
            parts.push({
              kind: 'markdown',
              key: String(copiedUntil),
              markdown: markdown.slice(copiedUntil, diagram.start),
            });
          }
          parts.push({
            kind: 'mermaid',
            key: String(diagram.start),
            markdown: markdown.slice(diagram.start, end),
            source: diagram.lines.join(''),
          });
          copiedUntil = end;
        }
        fence = undefined;
      } else if (fence.diagram) {
        fence.diagram.lines.push(fencedContent(text, fence.indent));
      }
      continue;
    }
    if (htmlEnd) {
      if (htmlEnd.test(content)) htmlEnd = undefined;
      continue;
    }
    if (!content) {
      paragraph = false;
      continue;
    }
    if (paragraph) {
      if (indent >= 4) continue;
      if (SETEXT_UNDERLINE.test(content)) {
        paragraph = false;
        continue;
      }
      if (!interruptsParagraph(content)) continue;
    }

    // Open any quote/list prefixes on this line before classifying its leaf block.
    const thematic = thematicBreakRange(text);
    const isThematicBreak = () => cursor.index >= thematic.start && cursor.index <= thematic.end;
    while (content && indent < 4 && !isThematicBreak()) {
      if (content[0] === '>') {
        quoteDepths.push(containers.length);
        containers.push('quote');
        ({ base, cursor } = quotePrefix(text, cursor));
      } else {
        const marker = listMarker(content, paragraph);
        if (!marker) break;
        const afterMarker = cursor.column + marker.length;
        const next = skipIndent(text, cursor.index + marker.length, afterMarker);
        const padding = next.column - afterMarker;
        const itemIndent = afterMarker + (padding <= 4 && next.index < text.length ? padding : 1);
        if (next.index === text.length) emptyItemDepth = containers.length;
        containers.push(itemIndent - base);
        base = itemIndent;
        cursor = next;
      }
      paragraph = false;
      content = text.slice(cursor.index);
      indent = cursor.column - base;
    }

    if (!content || indent >= 4 || ATX_HEADING.test(content) || isThematicBreak()) {
      paragraph = false;
      continue;
    }
    const open = openingFence(content);
    if (open) {
      const [, run, info] = open;
      fence = { marker: run[0], length: run.length, indent };
      if (containers.length === 0 && /^mermaid(?:\s|$)/i.test(info.trimStart()))
        fence.diagram = { start, lines: [] };
      paragraph = false;
      continue;
    }
    const endPattern = htmlBlockEnd(content, paragraph);
    if (endPattern) {
      if (!endPattern.test(content)) htmlEnd = endPattern;
      paragraph = false;
      continue;
    }
    // CommonMark references are document-wide even when defined in a container.
    if (content[0] === '[') {
      const reference = readReferenceDefinition(readContinuation, lineIndex, content);
      if (reference) {
        if (!references.has(reference.id)) references.set(reference.id, reference.definition);
        lineIndex = reference.lastLine;
        continue;
      }
    }
    paragraph = true;
  }
  if (!parts.length) return unchanged;
  if (copiedUntil < markdown.length) {
    parts.push({
      kind: 'markdown',
      key: String(copiedUntil),
      markdown: markdown.slice(copiedUntil),
    });
  }

  // References can be defined across a diagram boundary. Prepend them so a
  // trailing unfinished code block cannot swallow them.
  const definitions = [...references.values()].join('\n');
  return parts
    .filter((part) => part.kind === 'mermaid' || part.markdown.trim())
    .map((part) =>
      part.kind === 'markdown' && definitions
        ? { ...part, markdown: definitions + '\n\n' + part.markdown }
        : part,
    );
}

const ANGLE_DESTINATION = /^<((?:\\.|[^\\<>])*)>/;
const MARKDOWN_ESCAPE = /\\([!-/:-@[-\x60{-~])/g;
const URL_ENCODE = /%[\da-fA-F]{2}|[^a-zA-Z\d;/?:@&=+$,\-_.!~*'()#[\]]/gu;
type ReadContinuation = (index: number) => string | undefined;

function referenceDestination(input: string): { url: string; end: number } | undefined {
  if (input[0] === '<') {
    const match = ANGLE_DESTINATION.exec(input);
    return match ? { url: match[1], end: match[0].length } : undefined;
  }
  let end = 0;
  let depth = 0;
  while (end < input.length && !/[\x00-\x20\x7f]/.test(input[end])) {
    const char = input[end++];
    if (char === '\\' && /[!-/:-@[-\x60{-~]/.test(input[end] ?? '')) end++;
    else if (char === '(' && ++depth > 32) return;
    else if (char === ')' && --depth < 0) return;
  }
  if (end > 0 && depth === 0) return { url: input.slice(0, end), end };
}

function readReferenceLabel(readContinuation: ReadContinuation, index: number, firstLine: string) {
  const fragments: string[] = [];
  let text = firstLine;
  let start = 1;
  let length = 0;
  for (let lastLine = index; ; lastLine++) {
    for (let offset = start; offset < text.length; offset++) {
      if (length + offset - start > 1998) return;
      const char = text[offset];
      if (char === '[') return;
      if (char === ']') {
        if (text[offset + 1] !== ':') return;
        fragments.push(text.slice(start, offset));
        const label = fragments.join(' ');
        if (label.length > 999 && [...label].length > 999) return;
        const id = label.trim().replace(/\s+/g, ' ').toLowerCase().toUpperCase();
        if (id) return { id, lastLine, target: text.slice(offset + 2).replace(/^[ \t]+/, '') };
        return;
      }
      if (char === '\\' && offset < text.length - 1) offset++;
    }
    fragments.push(text.slice(start));
    length += text.length - start + 1;
    const next = readContinuation(lastLine + 1);
    if (!next) return;
    text = next;
    start = 0;
  }
}

function readReferenceTitle(readContinuation: ReadContinuation, index: number, firstLine: string) {
  const delimiter = firstLine[0];
  if (delimiter !== '"' && delimiter !== "'" && delimiter !== '(') return;
  const closing = delimiter === '(' ? ')' : delimiter;
  const fragments: string[] = [];
  let text = firstLine;
  let start = 1;
  for (let lastLine = index; ; lastLine++) {
    for (let offset = start; offset < text.length; offset++) {
      const char = text[offset];
      if (char === closing) {
        if (!BLANK_LINE.test(text.slice(offset + 1))) return;
        fragments.push(text.slice(start, offset));
        return { title: fragments.join(' '), lastLine };
      }
      if (delimiter === '(' && char === '(') return;
      if (char === '\\') offset++;
    }
    fragments.push(text.slice(start));
    const next = readContinuation(lastLine + 1);
    if (!next) return;
    text = next;
    start = 0;
  }
}

function normalizeReferenceUrl(raw: string) {
  const url = raw
    .replace(MARKDOWN_ESCAPE, (_, char: string) => (char === '&' ? '&amp;' : char))
    .trim();
  // Preserve the renderer's character references, including in the path, but
  // check the decoded scheme so obfuscated disallowed schemes stay literal.
  const scheme = url
    .replace(
      /&(?:colon|Tab|NewLine|#(\d{1,7})|#[xX]([\da-fA-F]{1,6}));/g,
      (entity, decimal, hex) => {
        if (entity === '&colon;') return ':';
        if (entity === '&Tab;' || entity === '&NewLine;') return ' ';
        const code = decimal ? Number(decimal) : Number.parseInt(hex, 16);
        return code > 0 && code < 128 ? String.fromCharCode(code) : entity;
      },
    )
    .trim();
  if (
    /^(?:vbscript|javascript|file|data):/i.test(scheme) &&
    !/^data:image\/(?:gif|png|jpeg|webp);/i.test(scheme)
  )
    return;
  const encode = (value: string) =>
    value.replace(URL_ENCODE, (char) =>
      char.length === 3 ? char : encodeURIComponent(char.replace(/[\uD800-\uDFFF]|\0/u, '\uFFFD')),
    );
  const authority = /^((?:https?:)?\/\/(?:[^/?#]*@)?|mailto:[^@/?#]*@)([^/:?#<>\\\s]+)/i.exec(url);
  if (authority && /[^\x00-\x7f]/.test(authority[2])) {
    const [, prefix, host] = authority;
    let hostname = host;
    try {
      hostname = new URL('https://' + host).hostname;
    } catch {
      // Keep the original hostname for the Markdown renderer if URL cannot normalize it.
    }
    return encode(prefix) + hostname + encode(url.slice(authority[0].length));
  }
  return encode(url);
}

function readReferenceDefinition(
  readContinuation: ReadContinuation,
  index: number,
  content: string,
) {
  const label = readReferenceLabel(readContinuation, index, content);
  if (!label) return;
  const { id } = label;
  let { lastLine, target } = label;
  if (!target) {
    const next = readContinuation(lastLine + 1);
    if (!next) return;
    target = next;
    lastLine++;
  }
  const destination = referenceDestination(target);
  if (!destination) return;
  const trailing = target.slice(destination.end);
  const sameLine = trailing.trimStart();
  let title = '';
  if (sameLine) {
    if (sameLine === trailing) return;
    const result = readReferenceTitle(readContinuation, lastLine, sameLine);
    if (!result) return;
    ({ title, lastLine } = result);
  } else {
    const next = readContinuation(lastLine + 1);
    const result = next && readReferenceTitle(readContinuation, lastLine + 1, next);
    if (result) ({ title, lastLine } = result);
  }

  const url = normalizeReferenceUrl(destination.url);
  if (url === undefined) return;
  const caption = title.replace(/\\[!-/:-@[-\x60{-~]|["\\]/g, (char) =>
    char.length === 2 ? char : '\\' + char,
  );
  const escapedId = id.replace(/[\\[\]]/g, '\\$&');
  return { id, lastLine, definition: '[' + escapedId + ']: <' + url + '> "' + caption + '"' };
}
