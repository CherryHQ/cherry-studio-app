import {
  type AgentInputPart,
  AgentInputPartSchema,
  type AgentMessagePart,
  AgentMessagePartSchema,
  type QuoteFields,
} from '@/shared/contracts/agent';
import type { PluginTextReference } from '@/shared/data/types/plugin';
import type { SelectionTextReference } from '@/shared/data/types/selectionReference';
import type { SkillTextReference } from '@/shared/data/types/skill';
import type { SshTextReference } from '@/shared/data/types/ssh';

type InlineReferenceEntry =
  | { kind: 'plugin'; reference: PluginTextReference }
  | { kind: 'skill'; reference: SkillTextReference }
  | { kind: 'selection'; reference: SelectionTextReference }
  | { kind: 'ssh'; reference: SshTextReference };

/** Joins the non-empty text parts of a user message into one canonical editable string. */
export function extractUserMessageEditableText(parts: readonly AgentMessagePart[]): string {
  return parts
    .flatMap((part) => (part.type === 'text' ? [part.text.trim()] : []))
    .filter(Boolean)
    .join('\n\n');
}

// Only the primary text part can carry quotes. The editable text trims its leading space.
export function userMessageEditSnapshot(parts: readonly AgentMessagePart[]) {
  const text = extractUserMessageEditableText(parts);
  const first = parts.find((part) => part.type === 'text');
  if (!first?.quotes || !first.quoteAuthor) return { text };
  const removed = first.text.length - first.text.trimStart().length;
  const quotes = removed
    ? first.quotes.map((quote) =>
        quote.reference
          ? {
              ...quote,
              reference: { ...quote.reference, offset: quote.reference.offset - removed },
            }
          : quote,
      )
    : first.quotes;
  return { text, quoteFields: { quotes, quoteAuthor: first.quoteAuthor } };
}

function remapInlineReferences(
  parts: readonly AgentMessagePart[],
  text: string,
  fields?: QuoteFields,
) {
  const texts = parts.filter((part) => part.type === 'text');
  const ordered: InlineReferenceEntry[] = [];
  const quotes = fields ? fields.quotes : texts[0]?.quotes?.filter((quote) => !quote.reference);
  const quoteAuthor = fields ? fields.quoteAuthor : texts[0]?.quoteAuthor;

  for (const part of texts) {
    for (const reference of part.pluginReferences ?? [])
      ordered.push({ kind: 'plugin', reference });
    for (const reference of part.skillReferences ?? []) ordered.push({ kind: 'skill', reference });
    for (const reference of part.selectionReferences ?? [])
      ordered.push({ kind: 'selection', reference });
    for (const reference of part.sshReferences ?? []) ordered.push({ kind: 'ssh', reference });
  }

  ordered.sort((left, right) => left.reference.offset - right.reference.offset);
  const kept: (InlineReferenceEntry & { nextOffset: number })[] = [];
  // The editor already resolved quote IDs. Other mentions must not consume those ranges.
  const ranges = (quotes ?? []).flatMap(({ reference }) =>
    reference ? [{ start: reference.offset, end: reference.offset + reference.label.length }] : [],
  );
  for (const entry of ordered) {
    const label = entry.reference.label;
    if (!label.length) continue;
    let offset = text.indexOf(label);
    while (
      offset >= 0 &&
      ranges.some((range) => offset < range.end && offset + label.length > range.start)
    ) {
      offset = text.indexOf(label, offset + 1);
    }
    if (offset < 0) continue;
    ranges.push({ start: offset, end: offset + label.length });
    kept.push({ ...entry, nextOffset: offset });
  }
  kept.sort((left, right) => left.nextOffset - right.nextOffset);

  const pluginReferences: PluginTextReference[] = [];
  const skillReferences: SkillTextReference[] = [];
  const selectionReferences: SelectionTextReference[] = [];
  const sshReferences: SshTextReference[] = [];

  for (const entry of kept) {
    const offset = entry.nextOffset;
    switch (entry.kind) {
      case 'plugin':
        pluginReferences.push({ ...entry.reference, offset });
        break;
      case 'skill':
        skillReferences.push({ ...entry.reference, offset });
        break;
      case 'selection':
        selectionReferences.push({ ...entry.reference, offset });
        break;
      case 'ssh':
        sshReferences.push({ ...entry.reference, offset });
        break;
    }
  }
  return {
    texts,
    remappedFields: {
      ...(quotes?.length && quoteAuthor ? { quotes, quoteAuthor } : {}),
      ...(pluginReferences.length ? { pluginReferences } : {}),
      ...(skillReferences.length ? { skillReferences } : {}),
      ...(selectionReferences.length ? { selectionReferences } : {}),
      ...(sshReferences.length ? { sshReferences } : {}),
    },
  };
}

/**
 * The replacement input of an edited-and-resent question: its text collapses into one
 * text part and original file parts stay attached with surviving inline references remapped.
 */
export function buildEditedUserInput(
  parts: readonly AgentMessagePart[],
  text: string,
  fields?: QuoteFields,
): AgentInputPart[] {
  const { remappedFields } = remapInlineReferences(parts, text, fields);
  return [
    AgentInputPartSchema.parse({
      type: 'text',
      text,
      ...remappedFields,
    }),
    ...parts.flatMap((part) =>
      part.type === 'file'
        ? [
            AgentInputPartSchema.parse({
              type: part.type,
              fileEntryId: part.fileEntryId,
              mediaType: part.mediaType,
              ...(part.filename !== undefined ? { filename: part.filename } : {}),
            }),
          ]
        : [],
    ),
  ];
}

/**
 * Updates a settled user message's text in place ("Save Only"), preserving the primary
 * text part identity, surviving inline references, skill metadata, and all non-text parts
 * (such as file attachments and their attachment reports).
 */
export function remapUserMessageTextParts(
  parts: readonly AgentMessagePart[],
  text: string,
  fields?: QuoteFields,
): AgentMessagePart[] {
  const { texts, remappedFields } = remapInlineReferences(parts, text, fields);
  const primaryText = texts[0];
  const skillSelections = texts.find((part) => part.skillSelections?.length)?.skillSelections;
  const skillAction = texts.find((part) => part.skillAction)?.skillAction;
  // Use the same non-overlapping range validation as a new submission.
  const input = AgentInputPartSchema.parse({ type: 'text', text, ...remappedFields });
  const nextTextPart = AgentMessagePartSchema.parse({
    id: primaryText?.id ?? 'text-0',
    ...input,
    ...(skillSelections ? { skillSelections } : {}),
    ...(skillAction ? { skillAction } : {}),
    state: 'done',
  });
  const nonTextParts = parts.filter((part) => part.type !== 'text');
  return [nextTextPart, ...nonTextParts];
}
