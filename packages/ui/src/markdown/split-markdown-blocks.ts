import type MarkdownIt from 'markdown-it';
import type { Env } from 'markdown-it';

// Parse block boundaries only; native Markdown still owns all ordinary text rendering.
let parser: InstanceType<typeof MarkdownIt> | undefined;

// Messages without a registered fence return early, so the parser loads on first real use.
function getParser() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep markdown-it off the startup path
  parser ??= new (require('markdown-it') as typeof MarkdownIt)({ html: true, linkify: false });
  return parser;
}

export type MarkdownPart =
  | { kind: 'markdown'; key: string; markdown: string }
  | {
      kind: 'block';
      pending?: true;
      language: string;
      key: string;
      markdown: string;
      source: string;
    };

type BlockRegistry = Readonly<Record<string, unknown>>;

function hasRegisteredFence(markdown: string, registry: BlockRegistry) {
  const candidates = markdown.matchAll(/^ {0,3}(?:`{3,}|~{3,})[ \t]*([^\s`~]+)/gm);
  for (const [, name] of candidates) {
    if (Object.hasOwn(registry, name.toLowerCase())) return true;
  }
  return false;
}

function supportsStreaming(renderer: unknown) {
  return (
    typeof renderer === 'function' &&
    'streamingFallback' in renderer &&
    renderer.streamingFallback != null
  );
}

/** A partial language name is only meaningful on the last, still growing line. */
function pendingLanguage(markdown: string, registry: BlockRegistry) {
  const tail = markdown.slice(markdown.lastIndexOf('\n') + 1);
  const prefix = /^ {0,3}(?:`{3,}|~{3,})[ \t]*([^\s`~]*)$/.exec(tail)?.[1].toLowerCase();
  if (prefix === undefined || Object.hasOwn(registry, prefix)) return;
  return Object.keys(registry).find(
    (name) => name.startsWith(prefix) && supportsStreaming(registry[name]),
  );
}

/** Split top-level blocks. Only opted-in renderers can reserve an unfinished streaming slot. */
export function splitMarkdownBlocks(
  markdown: string,
  isStreaming: boolean,
  registry: BlockRegistry,
  mode: 'render' | 'source' = 'render',
): MarkdownPart[] {
  const unchanged: MarkdownPart[] = [{ kind: 'markdown', key: '0', markdown }];
  const partial = isStreaming ? pendingLanguage(markdown, registry) : undefined;
  if (!partial && !hasRegisteredFence(markdown, registry)) return unchanged;

  const environment: Env = {};
  const tokens = getParser().parse(markdown, environment);
  const lines = markdown.split(/\r\n?|\n/);
  const lineStarts = [0];
  for (const match of markdown.matchAll(/\r\n?|\n/g)) {
    lineStarts.push(match.index + match[0].length);
  }

  const parts: MarkdownPart[] = [];
  // Expanding a citation changes prose offsets but not the identity of later cards.
  const counts = new Map<string, number>();
  let copiedUntil = 0;
  for (const token of tokens) {
    if (token.type !== 'fence' || token.level !== 0 || !token.map) continue;
    const [firstLine, endLine] = token.map;
    const language =
      partial && firstLine === lines.length - 1
        ? partial
        : token.info.trim().split(/\s+/, 1)[0].toLowerCase();
    if (!Object.hasOwn(registry, language)) continue;
    const closingLine = lines[endLine - 1];
    const closingFence = new RegExp(`^ {0,3}${token.markup[0]}{${token.markup.length},}[\\t ]*$`);
    const end = lineStarts[endLine] ?? markdown.length;
    const pending =
      endLine - firstLine < 2 ||
      !closingFence.test(closingLine) ||
      // A closing marker at the streaming tail can still become an ordinary code line.
      (isStreaming && end === markdown.length && !/[\r\n]$/.test(markdown));
    const renderer = registry[language];
    if (pending && mode === 'render') {
      if (isStreaming) {
        if (end !== markdown.length || !supportsStreaming(renderer)) continue;
      } else if (
        typeof renderer !== 'function' ||
        !('interruptedFallback' in renderer) ||
        typeof renderer.interruptedFallback !== 'function'
      )
        continue;
    }
    const start = lineStarts[firstLine];
    if (start > copiedUntil) {
      parts.push({
        kind: 'markdown',
        key: String(copiedUntil),
        markdown: markdown.slice(copiedUntil, start),
      });
    }
    copiedUntil = end;
    // The opening marker alone has no language yet. Hold it without guessing a renderer.
    if (pending && !token.info.trim()) continue;
    const ordinal = counts.get(language) ?? 0;
    counts.set(language, ordinal + 1);
    parts.push({
      kind: 'block',
      language,
      key: `block:${language}:${ordinal}`,
      markdown: markdown.slice(start, end),
      source: token.content,
      ...(pending ? { pending: true as const } : {}),
    });
  }
  if (!copiedUntil) return unchanged;
  if (copiedUntil < markdown.length) {
    parts.push({
      kind: 'markdown',
      key: String(copiedUntil),
      markdown: markdown.slice(copiedUntil),
    });
  }

  // A textual replacement needs exact source boundaries including whitespace.
  // Duplicating Markdown definitions is only necessary for separate native views.
  if (mode === 'source') return parts;

  // References may be defined on the other side of a block. Prepend definitions so an
  // unfinished trailing code block cannot swallow them; the source itself remains unchanged.
  const references = Object.entries(environment.references ?? {})
    .map(([label, { href, title }]) => {
      const id = label.replace(/[\\[\]]/g, '\\$&');
      const url = href.replace(/</g, '%3C').replace(/>/g, '%3E');
      const caption = title
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/[\r\n]/g, ' ');
      return `[${id}]: <${url}> "${caption}"`;
    })
    .join('\n');
  return parts
    .filter((part) => part.kind === 'block' || part.markdown.trim())
    .map((part) =>
      part.kind === 'markdown' && references
        ? { ...part, markdown: `${references}\n\n${part.markdown}` }
        : part,
    );
}
