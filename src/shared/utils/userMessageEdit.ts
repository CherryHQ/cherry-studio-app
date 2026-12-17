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
  const texts = parts.flatMap((part) => (part.type === 'text' ? [part] : []));
  const pluginEntries: InlineReferenceEntry[] = texts.flatMap((part) =>
    (part.pluginReferences ?? []).map(
      (reference): InlineReferenceEntry => ({ kind: 'plugin', reference }),
    ),
  );
  const skillEntries: InlineReferenceEntry[] = texts.flatMap((part) =>
    (part.skillReferences ?? []).map(
      (reference): InlineReferenceEntry => ({ kind: 'skill', reference }),
    ),
  );
  const selectionEntries: InlineReferenceEntry[] = texts.flatMap((part) =>
    (part.selectionReferences ?? []).map(
      (reference): InlineReferenceEntry => ({ kind: 'selection', reference }),
    ),
  );
  const sshEntries: InlineReferenceEntry[] = texts.flatMap((part) =>
    (part.sshReferences ?? []).map(
      (reference): InlineReferenceEntry => ({ kind: 'ssh', reference }),
    ),
  );
  // A quote's inline label is a truncated excerpt; the stored quote carries
  // the full selected text, so surviving labels must remap the whole quote.
  const quoteEntries: InlineReferenceEntry[] = texts.flatMap((part) =>
    (part.quotes ?? []).flatMap((quote): InlineReferenceEntry[] =>
      quote.reference
        ? [{ kind: 'quote', quote, reference: quote.reference, author: part.quoteAuthor }]
        : [],
    ),
  );
  // Quotes without an inline reference lead the request as a whole; the edit
  // buffer never shows them as mentions, so they carry over unchanged.
  const floatingQuotes = texts.flatMap((part) =>
    (part.quotes ?? [])
      .filter((quote) => !quote.reference)
      .map((quote) => ({ quote, author: part.quoteAuthor })),
  );
  const ordered = [
    ...pluginEntries,
    ...skillEntries,
    ...selectionEntries,
    ...sshEntries,
    ...quoteEntries,
  ].sort((left, right) => left.reference.offset - right.reference.offset);
  const kept: InlineReferenceEntry[] = [];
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
    switch (entry.kind) {
      case 'plugin':
        kept.push({ kind: 'plugin', reference: { ...entry.reference, offset } });
        break;
      case 'skill':
        kept.push({ kind: 'skill', reference: { ...entry.reference, offset } });
        break;
      case 'selection':
        kept.push({ kind: 'selection', reference: { ...entry.reference, offset } });
        break;
      case 'ssh':
        kept.push({ kind: 'ssh', reference: { ...entry.reference, offset } });
        break;
      case 'quote':
        kept.push({
          kind: 'quote',
          quote: entry.quote,
          reference: { ...entry.reference, offset },
          author: entry.author,
        });
        break;
    }
  }
  kept.sort((left, right) => left.reference.offset - right.reference.offset);
  const pluginReferences = kept.flatMap((entry) =>
    entry.kind === 'plugin' ? [entry.reference] : [],
  );
  const skillReferences = kept.flatMap((entry) =>
    entry.kind === 'skill' ? [entry.reference] : [],
  );
  const selectionReferences = kept.flatMap((entry) =>
    entry.kind === 'selection' ? [entry.reference] : [],
  );
  const sshReferences = kept.flatMap((entry) => (entry.kind === 'ssh' ? [entry.reference] : []));
  const quotes = [
    ...kept.flatMap((entry) =>
      entry.kind === 'quote' ? [{ ...entry.quote, reference: entry.reference }] : [],
    ),
    ...floatingQuotes.map((entry) => entry.quote),
  ];
  const quoteAuthor =
    kept.find((entry) => entry.kind === 'quote')?.author ?? floatingQuotes[0]?.author;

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
