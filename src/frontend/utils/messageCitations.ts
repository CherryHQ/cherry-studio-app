import type MarkdownIt from 'markdown-it';
import type { Env } from 'markdown-it';

import type { CherryMessagePart } from '@/shared/data/types/message';
import { readCherryToolMetadata } from '@/shared/data/types/uiParts';
import { replaceInlineTextRanges } from '@/shared/utils/replaceInlineTextRanges';

const CITABLE_TOOL_NAMES = new Set(['web_search', 'web_fetch', 'kb_search', 'kb_read']);
const SCOPED_CITATION_ID_PATTERN = /^[0-9a-f]{8}-[1-9]\d*$/i;
const CIRCLED_CITATION_MARKERS = [
  '❶',
  '❷',
  '❸',
  '❹',
  '❺',
  '❻',
  '❼',
  '❽',
  '❾',
  '❿',
  '⓫',
  '⓬',
  '⓭',
  '⓮',
  '⓯',
  '⓰',
  '⓱',
  '⓲',
  '⓳',
  '⓴',
] as const;

export type CitationSource = {
  content?: string;
  id: string;
  title: string;
  url?: string;
};

export type ResolvedCitationText = {
  markdown: string;
  plainText: string;
};

export type ResolvedMessageCitations = {
  sourceNumberById: ReadonlyMap<string, number>;
  textByPartIndex: ReadonlyMap<number, ResolvedCitationText>;
};

const CITATION_ID = '[A-Za-z0-9_-]+';
const WEB_CITATION_ID = '[0-9A-Fa-f]{8}-[1-9][0-9]*';
const CITATION_LIST_SEPARATOR = String.raw`[\t\p{Zs},;]+`;
const SELECTION_PADDING = String.raw`[\t\p{Zs}]*`;
const SELECTION_END = `(?=${SELECTION_PADDING}$)`;

function citationList(id: string) {
  const item = `(?:cite:)?${id}`;
  return `${item}(?:${CITATION_LIST_SEPARATOR}${item})*`;
}

const INTERNAL_CITATION_TOKEN = new RegExp(
  [
    String.raw`\[cite:${citationList(CITATION_ID)}\]`,
    String.raw`^${SELECTION_PADDING}cite:${citationList(WEB_CITATION_ID)}(?:\]|${SELECTION_END})`,
    String.raw`\[cite:(?:${citationList(WEB_CITATION_ID)}|${CITATION_ID})?${SELECTION_END}`,
    String.raw`(?:\uE200|^${SELECTION_PADDING})cite\uE202${CITATION_ID}(?:\uE202${CITATION_ID})*(?:\uE201|${SELECTION_END})`,
  ].join('|'),
  'gu',
);

/** Remove internal citation tokens from a plain-text quote selection. */
export function stripInternalCitationTokens(text: string): string {
  const edits = Array.from(text.matchAll(INTERNAL_CITATION_TOKEN), (match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));
  return edits.length ? replaceInlineTextRanges(text, edits) : text;
}

/** Resolve only confirmed sources; native numbering is local to this message. */
export function resolveMessageCitations(
  parts: readonly CherryMessagePart[],
  additionalSources: readonly CitationSource[] = [],
  format: 'display' | 'export' = 'display',
  preferredNumbers?: ReadonlyMap<string, number>,
  isStreaming = false,
): ResolvedMessageCitations {
  const sourceById = collectCitationSources(parts, additionalSources);
  if (sourceById.size === 0) {
    return { sourceNumberById: new Map(), textByPartIndex: new Map() };
  }

  const numberBySource = new Map<CitationSource, number>();
  preferredNumbers?.forEach((number, id) => {
    const source = sourceById.get(id);
    if (source && !numberBySource.has(source)) numberBySource.set(source, number);
  });
  const nativeByNumber = collectNativeCitationNumbers(parts);
  const textByPartIndex = new Map<number, ResolvedCitationText>();
  let nextNumber = Math.max(0, ...numberBySource.values()) + 1;

  parts.forEach((part, index) => {
    if (part.type !== 'text') return;

    const replace = (content: string, markdown: boolean) =>
      mapMarkdownOutsideCode(content, (text) =>
        text
          .replace(
            /\[(\d{1,3})\](?![(:]|\[(?!\d{1,3}\](?![(:])|cite:))/g,
            (marker, number: string) => {
              const id = nativeByNumber.get(Number(number));
              return id ? `[cite:${id}]` : marker;
            },
          )
          .replace(/cite([^]+)/g, (marker, value: string) => {
            const ids = value.split('');
            return ids.every((id) => sourceById.has(id))
              ? ids.map((id) => `[cite:${id}]`).join('')
              : marker;
          })
          .replace(/\[cite:([^\]\n]+)\]/g, (marker, value: string) => {
            const ids = splitNamedCitationIds(value);
            return ids.length > 0 && ids.every((id) => /^[\w-]+$/.test(id))
              ? ids.map((id) => `[cite:${id}]`).join('')
              : marker;
          })
          .replace(/\[cite:([\w-]+)\]/g, (rawMarker, id: string) => {
            const source = sourceById.get(id);
            if (!source) return rawMarker;

            let number = numberBySource.get(source);
            if (!number) {
              number = nextNumber++;
              numberBySource.set(source, number);
            }

            const marker = CIRCLED_CITATION_MARKERS[number - 1] ?? String(number);
            if (markdown && source.url) {
              if (format === 'export') return `[${number}](<${new URL(source.url).href}>)`;
              // encodeURIComponent leaves parentheses unescaped; Markdown treats them as delimiters.
              const target = encodeURIComponent(source.url).replace(/[()]/g, (character) =>
                character === '(' ? '%28' : '%29',
              );
              return `[${marker}](cite:${target})`;
            }
            return markdown ? marker : `[${number}]`;
          }),
      );

    const rawText = part.text;
    const text =
      isStreaming && part.state !== 'done'
        ? trimStreamingCitationTail(rawText, nativeByNumber.size > 0)
        : rawText;
    if (nativeByNumber.size === 0 && !hasCitationMarker(text)) {
      textByPartIndex.set(index, { markdown: text, plainText: text });
      return;
    }
    const markdown = replace(text, true);
    let cachedPlainText: string | undefined;
    textByPartIndex.set(index, {
      markdown,
      get plainText() {
        return (cachedPlainText ??= replace(text, false));
      },
    });
  });

  const sourceNumberById = new Map<string, number>();
  sourceById.forEach((source, id) => {
    const number = numberBySource.get(source);
    if (number !== undefined) sourceNumberById.set(id, number);
  });

  return { sourceNumberById, textByPartIndex };
}

let citationLinkParser: InstanceType<typeof MarkdownIt> | undefined;

function getCitationLinkParser() {
  if (!citationLinkParser) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- only speech citation stripping needs the Markdown parser
    const Parser = require('markdown-it') as typeof MarkdownIt;
    citationLinkParser = new Parser({ html: false, linkify: false });
  }
  return citationLinkParser;
}

const CITATION_OR_LINK_LABEL = /\[(?:(\d{1,3})\]|cite:([^\]\r\n]+)\])?|cite([^]+)/g;

function normalizeLineEndingsWithIndexMap(text: string): {
  normalizedText: string;
  toOriginalIndex: readonly number[];
} {
  const chunks: string[] = [];
  const toOriginalIndex: number[] = [];
  let plainStart = 0;
  for (let index = 0; index < text.length; index++) {
    const charCode = text.charCodeAt(index);
    if (charCode !== 13) {
      toOriginalIndex.push(index);
      continue;
    }
    if (index > plainStart) chunks.push(text.slice(plainStart, index));
    chunks.push('\n');
    toOriginalIndex.push(index);
    if (text.charCodeAt(index + 1) === 10) index += 1;
    plainStart = index + 1;
  }
  if (plainStart < text.length) chunks.push(text.slice(plainStart));
  toOriginalIndex.push(text.length);
  return { normalizedText: chunks.join(''), toOriginalIndex };
}

/** Cap link probing at paragraph boundaries and unescaped table-row cell pipes. */
function findLinkProbeLimit(text: string, start: number, paragraphEnd: number): number {
  const newline = text.indexOf('\n', start);
  const lineEnd = newline === -1 || newline > paragraphEnd ? paragraphEnd : newline;
  let escaped = false;
  let codeFenceLength = 0;
  for (let index = start; index < lineEnd; index++) {
    const char = text[index];
    if (char === '\\' && codeFenceLength === 0) {
      escaped = !escaped;
      continue;
    }
    if (!escaped && char === '`') {
      let run = 1;
      while (index + run < lineEnd && text[index + run] === '`') run += 1;
      if (codeFenceLength === 0) codeFenceLength = run;
      else if (codeFenceLength === run) codeFenceLength = 0;
      index += run - 1;
      escaped = false;
      continue;
    }
    if (!escaped && codeFenceLength === 0 && char === '|') return index;
    escaped = false;
  }
  return paragraphEnd;
}

/** Remove confirmed citation markers from speech Markdown while preserving literal examples. */
export function stripMessageCitations(
  parts: readonly CherryMessagePart[],
  additionalSources: readonly CitationSource[] = [],
  targetIndices?: ReadonlySet<number>,
): ReadonlyMap<number, string> {
  const textByPartIndex = new Map<number, string>();
  const sourceById = collectCitationSources(parts, additionalSources);
  if (!sourceById.size) return textByPartIndex;
  const nativeByNumber = collectNativeCitationNumbers(parts);

  parts.forEach((part, index) => {
    if (part.type !== 'text' || (targetIndices !== undefined && !targetIndices.has(index))) return;
    const { text } = part;
    if (!/\[(?:\d{1,3}\]|cite:)|cite/.test(text)) return;

    const crlfMap = text.includes('\r') ? normalizeLineEndingsWithIndexMap(text) : undefined;
    const normalizedText = crlfMap ? crlfMap.normalizedText : text;
    const mapOffset = (offset: number) => (crlfMap ? crlfMap.toOriginalIndex[offset]! : offset);

    const citationLinkParser = getCitationLinkParser();
    const env: Env = {};
    if (normalizedText.includes(']:'))
      citationLinkParser.block.parse(normalizedText, citationLinkParser, env, []);
    const linkState = new citationLinkParser.inline.State(
      normalizedText,
      citationLinkParser,
      env,
      [],
    );
    const paragraphBreak = /\n[ \t]*\n/g;
    const unresolvedReference = /\[(?!\d{1,3}\](?![(:])|cite:)[^[\]\r\n]*\]/y;
    let paragraphEnd = -1;
    let linkEnd = 0;
    const edits: { start: number; end: number; replacement?: string }[] = [];

    mapMarkdownOutsideCode(normalizedText, (prose, offset) => {
      for (const match of prose.matchAll(CITATION_OR_LINK_LABEL)) {
        const [marker, number, names, providerIds] = match;
        const start = offset + match.index;
        if (start < linkEnd) continue;
        const end = start + marker.length;
        if (!providerIds) {
          if (start >= paragraphEnd) {
            paragraphBreak.lastIndex = start;
            paragraphEnd = paragraphBreak.exec(normalizedText)?.index ?? normalizedText.length;
          }
          if (!number && !names) {
            // Bare '[' opens a potential enclosing Markdown link such as [Label [1]](url).
            linkState.pos = start;
            linkState.posMax = findLinkProbeLimit(normalizedText, start, paragraphEnd);
            citationLinkParser.inline.skipToken(linkState);
            if (linkState.pos > start + 1) linkEnd = linkState.pos;
            continue;
          }
        }
        const editStart = mapOffset(start);
        const editEnd = mapOffset(end);
        if (number) {
          if (normalizedText[end] === ':' || normalizedText[end] === '(') continue;
          linkState.pos = start;
          linkState.posMax = findLinkProbeLimit(normalizedText, start, paragraphEnd);
          citationLinkParser.inline.skipToken(linkState);
          if (linkState.pos > start + 1) {
            linkEnd = linkState.pos;
            continue;
          }
          unresolvedReference.lastIndex = end;
          if (unresolvedReference.test(normalizedText)) continue;
          const id = nativeByNumber.get(Number(number));
          if (id !== undefined && sourceById.has(id))
            edits.push({ start: editStart, end: editEnd });
        } else if (providerIds) {
          if (providerIds.split('').every((id) => sourceById.has(id)))
            edits.push({ start: editStart, end: editEnd });
        } else {
          const ids = names
            .split(/[\s,;]+/)
            .filter(Boolean)
            .map((id) => id.replace(/^cite:/, ''));
          if (!ids.every((id) => /^[\w-]+$/.test(id))) continue;
          const unknown = ids.filter((id) => !sourceById.has(id));
          if (unknown.length < ids.length)
            edits.push({
              start: editStart,
              end: editEnd,
              replacement: unknown.length ? '[cite:' + unknown.join(', ') + ']' : '',
            });
        }
      }
      return prose;
    });
    if (edits.length) textByPartIndex.set(index, replaceInlineTextRanges(text, edits));
  });

  return textByPartIndex;
}

function collectNativeCitationNumbers(parts: readonly CherryMessagePart[]) {
  const toolIds = new Set(getCachedToolCitationSources(parts).map((source) => source.id));
  const native = parts.filter(
    (part): part is Extract<CherryMessagePart, { type: 'source-url' }> =>
      part.type === 'source-url' && !toolIds.has(part.sourceId),
  );
  const nativeByNumber = new Map<number, string>();
  const unnumbered: { index: number; sourceId: string }[] = [];
  native.forEach((part, index) => {
    const number = nativeSourceNumber(part.sourceId);
    if (number !== undefined) {
      if (!nativeByNumber.has(number)) nativeByNumber.set(number, part.sourceId);
    } else {
      unnumbered.push({ index, sourceId: part.sourceId });
    }
  });
  for (const item of unnumbered) {
    if (!nativeByNumber.has(item.index + 1)) nativeByNumber.set(item.index + 1, item.sourceId);
  }
  return nativeByNumber;
}

function sourceUrlCitation(part: Extract<CherryMessagePart, { type: 'source-url' }>) {
  return toCitationSource({ id: part.sourceId, title: part.title ?? part.url, url: part.url });
}

export function isScopedCitationId(id: string): boolean {
  return SCOPED_CITATION_ID_PATTERN.test(id);
}

export function collectScopedSourceUrlCitations(
  parts: readonly CherryMessagePart[],
): CitationSource[] {
  const sources: CitationSource[] = [];
  for (const part of parts) {
    if (part.type !== 'source-url' || !isScopedCitationId(part.sourceId)) continue;
    const source = sourceUrlCitation(part);
    if (source) sources.push(source);
  }
  return sources;
}

export function collectCitationSources(
  parts: readonly CherryMessagePart[],
  additionalSources: readonly CitationSource[] = [],
): Map<string, CitationSource> {
  const sourceById = new Map<string, CitationSource>();
  const sourceByUrl = new Map<string, CitationSource>();
  for (const candidate of additionalSources) {
    const source = toCitationSource(candidate);
    if (!source) continue;
    const existing = source.url ? sourceByUrl.get(source.url) : undefined;
    sourceById.set(source.id, existing ?? source);
    if (source.url && !existing) sourceByUrl.set(source.url, source);
  }

  for (const part of parts) {
    if (part.type === 'source-url') {
      const source = sourceUrlCitation(part);
      if (!source) continue;
      const existing = sourceByUrl.get(part.url);
      sourceById.set(part.sourceId, existing ?? source);
      if (!existing) sourceByUrl.set(part.url, source);
      continue;
    }

    const items = toolCitationSourcesForPart(part);
    if (!items) continue;
    for (const item of items) {
      const existing = item.url ? sourceByUrl.get(item.url) : undefined;
      const source = existing ?? item;
      sourceById.set(item.id, source);
      if (item.url && !existing) sourceByUrl.set(item.url, source);
    }
  }

  return sourceById;
}

function toolCitationSourcesForPart(part: CherryMessagePart): CitationSource[] | undefined {
  if (!('state' in part) || part.state !== 'output-available' || !('output' in part)) return;
  const toolName =
    part.type === 'dynamic-tool'
      ? citableToolName(
          part.toolName,
          part.input,
          readCherryToolMetadata(part)?.tool?.type === 'builtin' ||
            isCherryCitationOutput(part.output),
        )
      : part.type.startsWith('tool-')
        ? citableToolName(part.type.slice(5), 'input' in part ? part.input : undefined, true)
        : undefined;
  return toolName ? toolCitationSources(toolName, part.output) : undefined;
}

export function collectToolCitationSources(parts: readonly CherryMessagePart[]): CitationSource[] {
  const sources: CitationSource[] = [];
  for (const part of parts) {
    const items = toolCitationSourcesForPart(part);
    if (items) sources.push(...items);
  }
  return sources;
}

const toolCitationSourcesCache = new WeakMap<readonly CherryMessagePart[], CitationSource[]>();
const scopedSourceUrlCitationsCache = new WeakMap<readonly CherryMessagePart[], CitationSource[]>();
const citationIdsCache = new WeakMap<readonly CherryMessagePart[], readonly string[]>();

function getCachedToolCitationSources(parts: readonly CherryMessagePart[]) {
  let sources = toolCitationSourcesCache.get(parts);
  if (!sources) {
    sources = collectToolCitationSources(parts);
    toolCitationSourcesCache.set(parts, sources);
  }
  return sources;
}

function getCachedScopedSourceUrlCitations(parts: readonly CherryMessagePart[]) {
  let sources = scopedSourceUrlCitationsCache.get(parts);
  if (!sources) {
    sources = collectScopedSourceUrlCitations(parts);
    scopedSourceUrlCitationsCache.set(parts, sources);
  }
  return sources;
}

function hasCitationMarker(text: string): boolean {
  return text.includes('[cite:') || text.includes('\uE200cite\uE202');
}

const STREAMING_CITATION_TAIL =
  /(?:\[(?:c(?:i(?:t(?:e(?::[^\]\r\n]*)?)?)?)?)?|\uE200(?:c(?:i(?:t(?:e(?:\uE202[^\uE201\r\n]*)?)?)?)?)?)$/;
const STREAMING_CITATION_TAIL_WITH_NUMERIC =
  /(?:\[(?:c(?:i(?:t(?:e(?::[^\]\r\n]*)?)?)?)?|\d{1,3})?|\uE200(?:c(?:i(?:t(?:e(?:\uE202[^\uE201\r\n]*)?)?)?)?)?)$/;

/**
 * Withholds an incomplete trailing citation token outside code while streaming
 * so raw `[cite:...` never flickers and resolved Markdown stays append-only.
 */
function trimStreamingCitationTail(source: string, includeNumeric: boolean): string {
  const match = (
    includeNumeric ? STREAMING_CITATION_TAIL_WITH_NUMERIC : STREAMING_CITATION_TAIL
  ).exec(source);
  if (!match) return source;

  const candidateStart = match.index;
  // Do not withhold an escaped bracket such as a LaTeX `\[` delimiter.
  let backslashes = 0;
  for (let i = candidateStart - 1; i >= 0 && source.charCodeAt(i) === 92; i -= 1) {
    backslashes += 1;
  }
  if (backslashes % 2 === 1) return source;

  // Check whether the tail sits inside an open fenced code block or unclosed inline code span.
  let fence: { character: string; count: number } | undefined;
  let lastParagraphStart = 0;
  let offset = 0;
  for (const line of source.split(/(?<=\n)/)) {
    const content = line
      .replace(/^( {0,3}>[ \t]?)+/, '')
      .replace(/^ {0,3}(?:[-+*]|\d+[.)])[ \t]+/, '');
    const delimiter = /^ {0,3}(`{3,}|~{3,})/.exec(content);
    if (fence) {
      if (
        delimiter &&
        delimiter[1][0] === fence.character &&
        delimiter[1].length >= fence.count &&
        content.slice(delimiter[0].length).trim() === ''
      ) {
        fence = undefined;
        lastParagraphStart = offset + line.length;
      }
    } else if (delimiter) {
      fence = { character: delimiter[1][0], count: delimiter[1].length };
    } else if (/^[ \t]*\r?\n$/.test(line)) {
      lastParagraphStart = offset + line.length;
    }
    offset += line.length;
  }
  if (fence) return source;

  let index = lastParagraphStart;
  while (index < candidateStart) {
    if (source.charCodeAt(index) === 92) {
      index += 2;
      continue;
    }
    if (source[index] === '`') {
      let end = index + 1;
      while (end < candidateStart && source[end] === '`') end += 1;
      const runLength = end - index;
      let search = end;
      let closed = false;
      while (search < candidateStart) {
        if (source[search] === '`') {
          let closeEnd = search + 1;
          while (closeEnd < candidateStart && source[closeEnd] === '`') closeEnd += 1;
          if (closeEnd - search === runLength) {
            index = closeEnd;
            closed = true;
            break;
          }
          search = closeEnd;
        } else {
          search += 1;
        }
      }
      if (!closed) return source;
      continue;
    }
    index += 1;
  }

  return source.slice(0, candidateStart);
}

function splitNamedCitationIds(value: string): string[] {
  return value
    .split(/[\s,;]+/)
    .filter(Boolean)
    .map((id) => id.replace(/^cite:/, ''))
    .filter(Boolean);
}

export function citationIds(parts: readonly CherryMessagePart[]): readonly string[] {
  const cached = citationIdsCache.get(parts);
  if (cached) return cached;
  const ids = new Set<string>();
  for (const part of parts) {
    if (part.type !== 'text') continue;
    const { text } = part;
    if (!hasCitationMarker(text)) continue;
    mapMarkdownOutsideCode(text, (text) => {
      for (const match of text.matchAll(/\[cite:([^\]\n]+)\]/g))
        for (const id of splitNamedCitationIds(match[1])) if (/^[\w-]+$/.test(id)) ids.add(id);
      for (const match of text.matchAll(/cite([^]+)/g))
        for (const id of match[1].split('')) if (/^[\w-]+$/.test(id)) ids.add(id);
      return text;
    });
  }
  const extracted = [...ids];
  citationIdsCache.set(parts, extracted);
  return extracted;
}

/** Resolve earlier tool, explicit, and scoped native sources. Local native IDs stay within their message. */
export function conversationCitationSources(
  messages: readonly {
    id: string;
    parts: readonly CherryMessagePart[];
    sources: readonly CitationSource[];
  }[],
) {
  const prior = new Map<string, CitationSource>();
  const priorExplicitIds = new Set<string>();
  const pendingSourceParts: (readonly CherryMessagePart[])[] = [];
  const result = new Map<string, CitationSource[]>();
  const hasSourceUrlPart = (parts: readonly CherryMessagePart[]) =>
    parts.some((part) => part.type === 'source-url');
  const drainPendingScopedSources = () => {
    for (const earlierParts of pendingSourceParts.splice(0)) {
      for (const source of getCachedScopedSourceUrlCitations(earlierParts)) {
        if (!priorExplicitIds.has(source.id)) prior.set(source.id, source);
      }
    }
  };
  for (const message of messages) {
    const tools = getCachedToolCitationSources(message.parts);
    const ids =
      prior.size === 0 && pendingSourceParts.length === 0 ? undefined : citationIds(message.parts);
    if (tools.length === 0 && message.sources.length === 0 && !ids?.length) {
      result.set(message.id, []);
      if (hasSourceUrlPart(message.parts)) pendingSourceParts.push(message.parts);
      continue;
    }
    const own = [...tools, ...message.sources];
    const sources = new Map(own.map((source) => [source.id, source]));
    if (
      pendingSourceParts.length > 0 &&
      ids?.some((id) => !sources.has(id) && !prior.has(id) && isScopedCitationId(id))
    ) {
      drainPendingScopedSources();
    }
    if (ids) {
      for (const id of ids) {
        const source = prior.get(id);
        if (source && !sources.has(id)) sources.set(id, source);
      }
    }
    result.set(message.id, [...sources.values()]);
    if (hasSourceUrlPart(message.parts)) pendingSourceParts.push(message.parts);
    for (const source of own) {
      prior.set(source.id, source);
      priorExplicitIds.add(source.id);
    }
  }
  return result;
}

export function citableToolName(
  name: string,
  input?: unknown,
  builtin = false,
): string | undefined {
  if (name === 'tool_call' || name === 'tool_invoke') {
    return isRecord(input) && typeof input.name === 'string'
      ? citableToolName(input.name, undefined, builtin)
      : undefined;
  }
  if (builtin && CITABLE_TOOL_NAMES.has(name)) return name;
  const match =
    /^mcp__(?:cherry-tools|cherry_tools)__(web_search|web_fetch|kb_search|kb_read)$/.exec(name);
  return match?.[1];
}

export function unwrapCitationOutput(output: unknown): unknown {
  if (isRecord(output) && 'value' in output && Array.isArray(output.artifacts))
    output = output.value;
  if (!isRecord(output)) return output;
  if (isRecord(output.$persistedToolOutput) && output.$persistedToolOutput.shape === 'entities')
    return output.$persistedToolOutput.skeleton;
  if (isRecord(output.$deferredToolResult) && 'skeleton' in output) return output.skeleton;
  if (isRecord(output.metadata) && 'content' in output) return output.content;
  return output;
}

export function isCherryCitationOutput(output: unknown): boolean {
  if (!isRecord(output) || !isRecord(output.metadata)) return false;
  return (
    output.metadata.type === 'builtin' ||
    output.metadata.serverId === 'cherry-tools' ||
    output.metadata.serverName === 'cherry-tools'
  );
}

export function canReadToolCitations(name: string): boolean {
  return (
    CITABLE_TOOL_NAMES.has(name) ||
    Boolean(citableToolName(name)) ||
    name === 'tool_call' ||
    name === 'tool_invoke'
  );
}

export function toolCitationSources(toolName: string, value: unknown): CitationSource[] {
  const output = unwrapCitationOutput(value);
  if (toolName === 'kb_read') {
    const item = toCitationSource(output);
    return item ? [item] : [];
  }

  const list = Array.isArray(output)
    ? output
    : isRecord(output) && Array.isArray(output.results)
      ? output.results
      : [];
  return list.flatMap((item) => {
    const source = toCitationSource(item);
    return source ? [source] : [];
  });
}

function toCitationSource(value: unknown): CitationSource | null {
  if (!isRecord(value) || (typeof value.id !== 'string' && typeof value.id !== 'number')) {
    return null;
  }
  let url: string | undefined;
  if (typeof value.url === 'string') {
    try {
      const parsed = new URL(value.url);
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password)
        return null;
      url = value.url;
    } catch {
      return null;
    }
  }
  const title =
    typeof value.title === 'string'
      ? value.title
      : typeof value.conceptId === 'string'
        ? value.conceptId
        : (url ?? '');
  const content =
    typeof value.content === 'string'
      ? value.content
      : typeof value.pageContent === 'string'
        ? value.pageContent
        : undefined;
  return { content, id: String(value.id), title, url };
}

function mapMarkdownOutsideCode(
  source: string,
  transform: (text: string, offset: number) => string,
): string {
  let fence: { character: string; count: number } | undefined;
  let offset = 0;
  let inlineEnd = -1;
  return source
    .split(/(?<=\n)/)
    .map((line) => {
      const start = offset;
      offset += line.length;
      if (inlineEnd <= start) {
        const content = line
          .replace(/^( {0,3}>[ \t]?)+/, '')
          .replace(/^ {0,3}(?:[-+*]|\d+[.)])[ \t]+/, '');
        const delimiter = /^ {0,3}(`{3,}|~{3,})/.exec(content);
        if (fence) {
          if (
            delimiter &&
            delimiter[1][0] === fence.character &&
            delimiter[1].length >= fence.count &&
            content.slice(delimiter[0].length).trim() === ''
          )
            fence = undefined;
          return line;
        }
        if (delimiter) {
          fence = { character: delimiter[1][0], count: delimiter[1].length };
          return line;
        }
        if (/^( {4}|\t)/.test(content)) return line;
      }
      let position = Math.max(0, Math.min(line.length, inlineEnd - start));
      let result = line.slice(0, position);
      let plainStart = position;
      while (position < line.length) {
        if (line.charCodeAt(position) === 92) {
          result +=
            transform(line.slice(plainStart, position), start + plainStart) +
            line.slice(position, position + 2);
          position += 2;
          plainStart = position;
          continue;
        }
        if (line[position] === '`') {
          const run = /^`+/.exec(line.slice(position))![0];
          const delimiters = /`+/g;
          delimiters.lastIndex = start + position + run.length;
          let closing: RegExpExecArray | null;
          while ((closing = delimiters.exec(source)) && closing[0].length !== run.length) {
            /* Only an equally long delimiter closes inline code. */
          }
          if (closing) {
            inlineEnd = closing.index + run.length;
            const end = Math.min(line.length, inlineEnd - start);
            result +=
              transform(line.slice(plainStart, position), start + plainStart) +
              line.slice(position, end);
            position = end;
            plainStart = position;
            continue;
          }
          position += run.length;
          continue;
        }
        position++;
      }
      return result + transform(line.slice(plainStart), start + plainStart);
    })
    .join('');
}

function nativeSourceNumber(sourceId: string): number | undefined {
  const citation = /^citation-(\d+)$/.exec(sourceId);
  if (citation) return Number(citation[1]) + 1;
  const source = /^(?:source-)?([1-9]\d*)$/.exec(sourceId);
  return source ? Number(source[1]) : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
