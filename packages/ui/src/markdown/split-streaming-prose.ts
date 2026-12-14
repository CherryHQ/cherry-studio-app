import type { MermaidMarkdownPart } from './split-mermaid-blocks';

const PAGE_SIZE = 4096;
// Headings have distinct spacing. Quotes, tables and lists may continue across blank lines.
const BLOCK_SYNTAX = /\||^(?:[ \t>#+*_=-]|\d+[.)](?:\s|$))/m;

type Page = Extract<MermaidMarkdownPart, { kind: 'markdown' }>;

// Only accept a fence starting at column zero after a blank line (or at the
// document start). Never interpret a blank line or reference inside it as prose.
function closedFenceEnd(text: string, start: number, marker: string): number {
  const lineEnd = text.indexOf('\n', start);
  if (
    lineEnd < 0 ||
    (marker[0] === '`' && text.slice(start + marker.length, lineEnd).includes('`'))
  ) {
    return -1;
  }
  const closing = /\n {0,3}(`{3,}|~{3,})[ \t]*(?=\r?\n)/g;
  closing.lastIndex = lineEnd;
  let match;
  while ((match = closing.exec(text))) {
    if (match[1].startsWith(marker)) return closing.lastIndex;
  }
  return -1;
}

/** One cache per mounted answer. Never retain an unfinished tail or assume append-only delivery. */
export function createStreamingProseSplitter() {
  let previous: Map<string, Page> | undefined;

  return function splitStreamingProse(parts: MermaidMarkdownPart[]): MermaidMarkdownPart[] {
    if (!parts.some((part) => part.kind === 'markdown' && part.markdown.length > PAGE_SIZE)) {
      previous = undefined;
      return parts;
    }
    const completed = new Map<string, Page>();
    const result: MermaidMarkdownPart[] = [];
    for (const part of parts) {
      const text = part.markdown;
      if (part.kind === 'mermaid' || text.length <= PAGE_SIZE) {
        result.push(part);
        continue;
      }

      let start = 0;
      let key = part.key;
      const keep = (page: Page) => {
        result.push(page);
        completed.set(key, page);
        start += page.markdown.length;
        key = `${part.key}:prose:${start}`;
      };
      // An edit can replace an earlier paragraph or remove the next paragraph.
      // Validate the boundary and text before skipping a completed page.
      let cached = previous?.get(key);
      while (cached) {
        const next = start + cached.markdown.length;
        if (
          next >= text.length ||
          /\s/.test(text[next]) ||
          !text.startsWith(cached.markdown, start)
        ) {
          break;
        }
        keep(cached);
        cached = previous?.get(key);
      }

      const boundary = /\r?\n\r?\n(?=\S)|[<$[\\]|`{3,}|~{3,}/g;
      boundary.lastIndex = start;
      let paragraph = start;
      let fenceEnd = -1;
      let match;
      while (text.length - start > PAGE_SIZE && (match = boundary.exec(text))) {
        const marker = match[0];
        if (marker[0] === '`' || marker[0] === '~') {
          if (match.index !== paragraph) break;
          fenceEnd = closedFenceEnd(text, paragraph, marker);
          if (fenceEnd < 0) break;
          boundary.lastIndex = fenceEnd;
          continue;
        }
        // Possible references, HTML or formulas can bind across paragraphs.
        if (!marker.endsWith('\n')) break;
        if (match.index - start >= PAGE_SIZE) {
          const block = text.slice(paragraph, match.index);
          if (match.index === fenceEnd || (/\S/.test(block) && !BLOCK_SYNTAX.test(block))) {
            keep({ kind: 'markdown', key, markdown: text.slice(start, boundary.lastIndex) });
          }
        }
        paragraph = boundary.lastIndex;
      }
      result.push(start === 0 ? part : { kind: 'markdown', key, markdown: text.slice(start) });
    }
    previous = completed;
    return result;
  };
}
