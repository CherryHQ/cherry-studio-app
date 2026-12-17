import {
  type AgentInputPart,
  AgentInputPartSchema,
  type AgentMessagePart,
  AgentMessagePartSchema,
  type MessageQuote,
  type QuoteAuthor,
} from '@/shared/contracts/agent';
import type { PluginTextReference } from '@/shared/data/types/plugin';
import type { SelectionTextReference } from '@/shared/data/types/selectionReference';
import type { SkillTextReference } from '@/shared/data/types/skill';
import type { SshTextReference } from '@/shared/data/types/ssh';

type InlineReferenceEntry =
  | { kind: 'plugin'; reference: PluginTextReference }
  | { kind: 'skill'; reference: SkillTextReference }
  | { kind: 'selection'; reference: SelectionTextReference }
  | { kind: 'ssh'; reference: SshTextReference }
  | {
      kind: 'quote';
      quote: MessageQuote;
      reference: NonNullable<MessageQuote['reference']>;
      author?: QuoteAuthor;
    };

/** Joins the non-empty text parts of a user message into one canonical editable string. */
export function extractUserMessageEditableText(parts: readonly AgentMessagePart[]): string {
  return parts
    .flatMap((part) => (part.type === 'text' ? [part.text.trim()] : []))
    .filter(Boolean)
    .join('\n\n');
}

function remapInlineReferences(parts: readonly AgentMessagePart[], text: string) {
  const texts = parts.filter((part) => part.type === 'text');
  const ordered: InlineReferenceEntry[] = [];
  const floatingQuotes: { quote: MessageQuote; author?: QuoteAuthor }[] = [];

  for (const part of texts) {
    for (const reference of part.pluginReferences ?? [])
      ordered.push({ kind: 'plugin', reference });
    for (const reference of part.skillReferences ?? []) ordered.push({ kind: 'skill', reference });
    for (const reference of part.selectionReferences ?? [])
      ordered.push({ kind: 'selection', reference });
    for (const reference of part.sshReferences ?? []) ordered.push({ kind: 'ssh', reference });
    for (const quote of part.quotes ?? []) {
      // A quote's inline label is a truncated excerpt; floating quotes have no inline mention.
      if (quote.reference)
        ordered.push({
          kind: 'quote',
          quote,
          reference: quote.reference,
          author: part.quoteAuthor,
        });
      else floatingQuotes.push({ quote, author: part.quoteAuthor });
    }
  }

  ordered.sort((left, right) => left.reference.offset - right.reference.offset);
  const kept: (InlineReferenceEntry & { nextOffset: number })[] = [];
  const ranges: { start: number; end: number }[] = [];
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
  const quotes: MessageQuote[] = [];
  let quoteAuthor: QuoteAuthor | undefined;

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
      case 'quote':
        quotes.push({ ...entry.quote, reference: { ...entry.reference, offset } });
        quoteAuthor ??= entry.author;
        break;
    }
  }
  for (const entry of floatingQuotes) {
    quotes.push(entry.quote);
    quoteAuthor ??= entry.author;
  }

  return {
    texts,
    remappedFields: {
      // Quotes and their author are stored as a pair; never emit one alone.
      ...(quotes.length && quoteAuthor ? { quotes, quoteAuthor } : {}),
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
): AgentInputPart[] {
  const { remappedFields } = remapInlineReferences(parts, text);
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
): AgentMessagePart[] {
  const { texts, remappedFields } = remapInlineReferences(parts, text);
  const primaryText = texts[0];
  const skillSelections = texts.find((part) => part.skillSelections?.length)?.skillSelections;
  const skillAction = texts.find((part) => part.skillAction)?.skillAction;
  const nextTextPart = AgentMessagePartSchema.parse({
    id: primaryText?.id ?? 'text-0',
    type: 'text',
    text,
    ...remappedFields,
    ...(skillSelections ? { skillSelections } : {}),
    ...(skillAction ? { skillAction } : {}),
    state: 'done',
  });
  const nonTextParts = parts.filter((part) => part.type !== 'text');
  return [nextTextPart, ...nonTextParts];
}
