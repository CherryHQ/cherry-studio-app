import * as z from 'zod';

import type { AgentMemoryEntry, AgentMemorySource } from '@/shared/contracts/agentMemory';

const ENTRY_START_PREFIX = '<!-- cherry-memory-entry:v1 ';
const ENTRY_START_SUFFIX = ' -->';
const ENTRY_END_MARKER = '<!-- /cherry-memory-entry -->';

const ESCAPED_START_TOKEN = '<!--\\ cherry-memory-entry:v1 ';
const ESCAPED_END_TOKEN = '<!--\\ /cherry-memory-entry -->';

const MemorySourceSchema: z.ZodType<AgentMemorySource> = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('session'),
    sessionId: z.string().min(1).max(128),
    sessionTitle: z.string().max(500).nullable(),
  }),
  z.strictObject({
    kind: z.literal('manual'),
  }),
]);

const MemoryEnvelopeSchema = z.strictObject({
  id: z.string().min(1).max(128),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  sensitive: z.boolean(),
  source: MemorySourceSchema,
});

function escapeEntryContent(content: string): string {
  return content
    .replaceAll(ENTRY_START_PREFIX, ESCAPED_START_TOKEN)
    .replaceAll(ENTRY_END_MARKER, ESCAPED_END_TOKEN);
}

function unescapeEntryContent(content: string): string {
  return content
    .replaceAll(ESCAPED_END_TOKEN, ENTRY_END_MARKER)
    .replaceAll(ESCAPED_START_TOKEN, ENTRY_START_PREFIX);
}

export function serializeMemoryEntries(entries: readonly AgentMemoryEntry[]): string {
  if (entries.length === 0) return '';
  return (
    entries
      .map((entry) => {
        const meta = JSON.stringify({
          id: entry.id,
          createdAt: entry.createdAt,
          updatedAt: entry.updatedAt,
          sensitive: entry.sensitive,
          source: entry.source,
        }).replaceAll('-->', '--\\u003e');
        return `${ENTRY_START_PREFIX}${meta}${ENTRY_START_SUFFIX}\n${escapeEntryContent(entry.content)}\n${ENTRY_END_MARKER}`;
      })
      .join('\n\n') + '\n'
  );
}

export function parseMemoryEntries(markdown: string): AgentMemoryEntry[] {
  const entries: AgentMemoryEntry[] = [];
  const seenIds = new Set<string>();
  let cursor = 0;

  while (cursor < markdown.length) {
    const startIdx = markdown.indexOf(ENTRY_START_PREFIX, cursor);
    if (startIdx < 0) break;
    const headerEndIdx = markdown.indexOf(ENTRY_START_SUFFIX, startIdx + ENTRY_START_PREFIX.length);
    if (headerEndIdx < 0) break;
    const contentStart = headerEndIdx + ENTRY_START_SUFFIX.length;
    const endIdx = markdown.indexOf(ENTRY_END_MARKER, contentStart);
    if (endIdx < 0) break;

    const rawMeta = markdown.slice(startIdx + ENTRY_START_PREFIX.length, headerEndIdx).trim();
    const rawBody = markdown.slice(contentStart, endIdx);
    cursor = endIdx + ENTRY_END_MARKER.length;

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawMeta);
    } catch {
      continue;
    }
    const parsedMeta = MemoryEnvelopeSchema.safeParse(parsedJson);
    if (!parsedMeta.success) continue;
    if (seenIds.has(parsedMeta.data.id)) continue;

    // Strip exactly the single framing newline inserted right after the header and before the footer.
    let body = rawBody;
    if (body.startsWith('\r\n')) body = body.slice(2);
    else if (body.startsWith('\n')) body = body.slice(1);
    if (body.endsWith('\r\n')) body = body.slice(0, -2);
    else if (body.endsWith('\n')) body = body.slice(0, -1);

    const content = unescapeEntryContent(body).trim();
    if (!content) continue;

    seenIds.add(parsedMeta.data.id);
    entries.push({
      id: parsedMeta.data.id,
      content,
      source: parsedMeta.data.source,
      createdAt: parsedMeta.data.createdAt,
      updatedAt: parsedMeta.data.updatedAt,
      sensitive: parsedMeta.data.sensitive,
    });
  }

  return entries;
}
