import * as z from 'zod';

import { PluginTextReferenceSchema, type PluginTextReference } from '@/shared/data/types/plugin';
import {
  SelectionTextReferenceSchema,
  type SelectionTextReference,
} from '@/shared/data/types/selectionReference';
import { SkillTextReferenceSchema, type SkillTextReference } from '@/shared/data/types/skill';
import { SshTextReferenceSchema, type SshTextReference } from '@/shared/data/types/ssh';

import type { MessageQuote, QuoteAuthor } from './messageQuote';

export const TEXT_REFERENCE_SCHEMAS = {
  pluginReferences: PluginTextReferenceSchema,
  skillReferences: SkillTextReferenceSchema,
  selectionReferences: SelectionTextReferenceSchema,
  sshReferences: SshTextReferenceSchema,
} as const;

export type TextReferenceField = keyof typeof TEXT_REFERENCE_SCHEMAS;

export const TEXT_REFERENCE_FIELD_NAMES = Object.keys(
  TEXT_REFERENCE_SCHEMAS,
) as readonly TextReferenceField[];

export type TextReferenceValue =
  | PluginTextReference
  | SkillTextReference
  | SelectionTextReference
  | SshTextReference;

export const textReferenceFields = {
  pluginReferences: z.array(PluginTextReferenceSchema).optional(),
  skillReferences: z.array(SkillTextReferenceSchema).optional(),
  selectionReferences: z.array(SelectionTextReferenceSchema).optional(),
  sshReferences: z.array(SshTextReferenceSchema).optional(),
};

export type TextReferenceFields = {
  pluginReferences?: PluginTextReference[];
  skillReferences?: SkillTextReference[];
  selectionReferences?: SelectionTextReference[];
  sshReferences?: SshTextReference[];
};

export function collectTextReferences(fields: TextReferenceFields): TextReferenceValue[] {
  return [
    ...(fields.pluginReferences ?? []),
    ...(fields.skillReferences ?? []),
    ...(fields.selectionReferences ?? []),
    ...(fields.sshReferences ?? []),
  ];
}

export function hasTextReferences(fields: TextReferenceFields): boolean {
  return Boolean(
    fields.pluginReferences?.length ||
    fields.skillReferences?.length ||
    fields.selectionReferences?.length ||
    fields.sshReferences?.length,
  );
}

export function pickTextReferenceFields(
  fields: TextReferenceFields,
  options?: { omitEmpty?: boolean },
): TextReferenceFields {
  const omitEmpty = options?.omitEmpty ?? false;
  const result: TextReferenceFields = {};
  if (fields.pluginReferences !== undefined && (!omitEmpty || fields.pluginReferences.length > 0)) {
    result.pluginReferences = fields.pluginReferences;
  }
  if (fields.skillReferences !== undefined && (!omitEmpty || fields.skillReferences.length > 0)) {
    result.skillReferences = fields.skillReferences;
  }
  if (
    fields.selectionReferences !== undefined &&
    (!omitEmpty || fields.selectionReferences.length > 0)
  ) {
    result.selectionReferences = fields.selectionReferences;
  }
  if (fields.sshReferences !== undefined && (!omitEmpty || fields.sshReferences.length > 0)) {
    result.sshReferences = fields.sshReferences;
  }
  return result;
}

export function hasValidTextReferenceRanges(
  text: string,
  fields: TextReferenceFields,
  quotes?: readonly MessageQuote[],
): boolean {
  let end = 0;
  return [
    ...collectTextReferences(fields),
    ...(quotes ?? []).flatMap((quote) => (quote.reference ? [quote.reference] : [])),
  ]
    .sort((left, right) => left.offset - right.offset)
    .every((reference) => {
      if (
        reference.offset < end ||
        text.slice(reference.offset, reference.offset + reference.label.length) !== reference.label
      )
        return false;
      end = reference.offset + reference.label.length;
      return true;
    });
}

export function parseTextReferenceValue(value: unknown): TextReferenceValue | undefined {
  const plugin = PluginTextReferenceSchema.safeParse(value);
  if (plugin.success) return plugin.data;
  const skill = SkillTextReferenceSchema.safeParse(value);
  if (skill.success) return skill.data;
  const selection = SelectionTextReferenceSchema.safeParse(value);
  if (selection.success) return selection.data;
  const ssh = SshTextReferenceSchema.safeParse(value);
  if (ssh.success) return ssh.data;
  return undefined;
}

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

/**
 * Remap surviving inline references and quotes onto edited text in offset order.
 * Reused ranges are excluded so mentions cannot overlap; removed mentions drop.
 */
export function remapEditedTextReferences(
  parts: readonly (TextReferenceFields & { quotes?: MessageQuote[]; quoteAuthor?: QuoteAuthor })[],
  nextText: string,
): TextReferenceFields & { quotes: MessageQuote[]; quoteAuthor?: QuoteAuthor } {
  const pluginEntries: InlineReferenceEntry[] = parts.flatMap((part) =>
    (part.pluginReferences ?? []).map(
      (reference): InlineReferenceEntry => ({ kind: 'plugin', reference }),
    ),
  );
  const skillEntries: InlineReferenceEntry[] = parts.flatMap((part) =>
    (part.skillReferences ?? []).map(
      (reference): InlineReferenceEntry => ({ kind: 'skill', reference }),
    ),
  );
  const selectionEntries: InlineReferenceEntry[] = parts.flatMap((part) =>
    (part.selectionReferences ?? []).map(
      (reference): InlineReferenceEntry => ({ kind: 'selection', reference }),
    ),
  );
  const sshEntries: InlineReferenceEntry[] = parts.flatMap((part) =>
    (part.sshReferences ?? []).map(
      (reference): InlineReferenceEntry => ({ kind: 'ssh', reference }),
    ),
  );
  // A quote's inline label is a truncated excerpt; the stored quote carries
  // the full selected text, so surviving labels must remap the whole quote.
  const quoteEntries: InlineReferenceEntry[] = parts.flatMap((part) =>
    (part.quotes ?? []).flatMap((quote): InlineReferenceEntry[] =>
      quote.reference
        ? [{ kind: 'quote', quote, reference: quote.reference, author: part.quoteAuthor }]
        : [],
    ),
  );
  // Quotes without an inline reference lead the request as a whole; the edit
  // buffer never shows them as mentions, so they carry over unchanged.
  const floatingQuotes = parts.flatMap((part) =>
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
    let offset = nextText.indexOf(label);
    while (
      offset >= 0 &&
      ranges.some((range) => offset < range.end && offset + label.length > range.start)
    )
      offset = nextText.indexOf(label, offset + 1);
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
    ...pickTextReferenceFields(
      { pluginReferences, skillReferences, selectionReferences, sshReferences },
      { omitEmpty: true },
    ),
    quotes,
    ...(quoteAuthor ? { quoteAuthor } : {}),
  };
}
