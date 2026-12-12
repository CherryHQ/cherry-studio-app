import type { MermaidMarkdownPart } from './split-mermaid-blocks';

const PAGE_SIZE = 4096;
// References, HTML, math and fenced blocks can depend on text across blank lines.
const CROSS_PARAGRAPH_SYNTAX = /[<$[\\]|`{3}|~{3}/;
// Only split after a plain paragraph. A heading has different spacing, and a
// list or quote may continue across a blank line.
const BLOCK_SYNTAX = /\||^(?:[ \t>#+*_=-]|\d+[.)](?:\s|$))/m;

/** Keep the same page keys through finalization, even if the tail grows past the target. */
export function splitStreamingProse(parts: MermaidMarkdownPart[]): MermaidMarkdownPart[] {
  if (!parts.some((part) => part.kind === 'markdown' && part.markdown.length > PAGE_SIZE)) {
    return parts;
  }

  const result: MermaidMarkdownPart[] = [];
  for (const part of parts) {
    const text = part.markdown;
    if (part.kind === 'mermaid' || text.length <= PAGE_SIZE) {
      result.push(part);
      continue;
    }

    const unsafe = text.search(CROSS_PARAGRAPH_SYNTAX);
    if (unsafe !== -1 && unsafe < PAGE_SIZE) {
      result.push(part);
      continue;
    }
    const boundary = /\r?\n\r?\n(?=\S)/g;
    let start = 0;
    let paragraph = 0;
    const append = (end: number) => {
      result.push({
        kind: 'markdown',
        key: start === 0 ? part.key : `${part.key}:prose:${start}`,
        markdown: text.slice(start, end),
      });
      start = end;
    };

    // Wait for the next paragraph's first character. A trailing blank line
    // alone must not mount an empty view or move already visible text.
    for (const match of text.matchAll(boundary)) {
      if (unsafe !== -1 && match.index >= unsafe) break;
      const end = match.index + match[0].length;
      if (match.index - start >= PAGE_SIZE) {
        const block = text.slice(paragraph, match.index);
        if (/\S/.test(block) && !BLOCK_SYNTAX.test(block)) append(end);
      }
      paragraph = end;
    }
    if (start === 0) result.push(part);
    else append(text.length);
  }
  return result;
}
