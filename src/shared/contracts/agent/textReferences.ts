import * as z from 'zod';

import { PluginTextReferenceSchema } from '@/shared/data/types/plugin';
import { SelectionTextReferenceSchema } from '@/shared/data/types/selectionReference';
import { SkillTextReferenceSchema } from '@/shared/data/types/skill';
import { SshTextReferenceSchema } from '@/shared/data/types/ssh';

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

export type TextReferenceValueByField = {
  [K in TextReferenceField]: z.infer<(typeof TEXT_REFERENCE_SCHEMAS)[K]>;
};

export type TextReferenceValue = TextReferenceValueByField[TextReferenceField];

export const textReferenceFields = {
  pluginReferences: z.array(TEXT_REFERENCE_SCHEMAS.pluginReferences).optional(),
  skillReferences: z.array(TEXT_REFERENCE_SCHEMAS.skillReferences).optional(),
  selectionReferences: z.array(TEXT_REFERENCE_SCHEMAS.selectionReferences).optional(),
  sshReferences: z.array(TEXT_REFERENCE_SCHEMAS.sshReferences).optional(),
} satisfies {
  [K in TextReferenceField]: z.ZodOptional<z.ZodArray<(typeof TEXT_REFERENCE_SCHEMAS)[K]>>;
};

export type TextReferenceFields = {
  [K in TextReferenceField]?: TextReferenceValueByField[K][];
};

export function collectTextReferences(fields: TextReferenceFields): TextReferenceValue[] {
  return TEXT_REFERENCE_FIELD_NAMES.flatMap(
    (field): readonly TextReferenceValue[] => fields[field] ?? [],
  );
}

export function hasTextReferences(fields: TextReferenceFields): boolean {
  return TEXT_REFERENCE_FIELD_NAMES.some((field) => Boolean(fields[field]?.length));
}

export function pickTextReferenceFields(
  fields: TextReferenceFields,
  options?: { omitEmpty?: boolean },
): TextReferenceFields {
  const omitEmpty = options?.omitEmpty ?? false;
  const result: TextReferenceFields = {};
  for (const field of TEXT_REFERENCE_FIELD_NAMES) {
    const value = fields[field];
    if (value !== undefined && (!omitEmpty || value.length > 0)) {
      Object.assign(result, { [field]: value });
    }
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
  for (const field of TEXT_REFERENCE_FIELD_NAMES) {
    const parsed = TEXT_REFERENCE_SCHEMAS[field].safeParse(value);
    if (parsed.success) return parsed.data;
  }
  return undefined;
}

type InlineReferenceEntry =
  | { kind: 'field'; field: TextReferenceField; reference: TextReferenceValue }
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
  const fieldEntries: InlineReferenceEntry[] = parts.flatMap((part) =>
    TEXT_REFERENCE_FIELD_NAMES.flatMap((field) =>
      (part[field] ?? []).map((reference): InlineReferenceEntry => ({
        kind: 'field',
        field,
        reference,
      })),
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
  // Prefer longer labels first so a short mention cannot claim a substring inside a quote/longer chip,
  // and pick the non-overlapping match closest to the original offset so untouched occurrences stay put.
  const ordered = [...fieldEntries, ...quoteEntries].sort(
    (left, right) =>
      right.reference.label.length - left.reference.label.length ||
      left.reference.offset - right.reference.offset,
  );
  const kept: InlineReferenceEntry[] = [];
  const ranges: { start: number; end: number }[] = [];
  for (const entry of ordered) {
    const label = entry.reference.label;
    if (!label.length) continue;
    let bestOffset = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    let offset = nextText.indexOf(label);
    while (offset >= 0) {
      if (!ranges.some((range) => offset < range.end && offset + label.length > range.start)) {
        const distance = Math.abs(offset - entry.reference.offset);
        if (distance < bestDistance) {
          bestOffset = offset;
          bestDistance = distance;
          if (distance === 0) break;
        }
      }
      offset = nextText.indexOf(label, offset + 1);
    }
    if (bestOffset < 0) continue;
    ranges.push({ start: bestOffset, end: bestOffset + label.length });
    if (entry.kind === 'field') {
      kept.push({
        kind: 'field',
        field: entry.field,
        reference: { ...entry.reference, offset: bestOffset },
      });
    } else {
      kept.push({
        kind: 'quote',
        quote: entry.quote,
        reference: { ...entry.reference, offset: bestOffset },
        author: entry.author,
      });
    }
  }
  kept.sort((left, right) => left.reference.offset - right.reference.offset);
  const remappedFields: TextReferenceFields = {};
  for (const field of TEXT_REFERENCE_FIELD_NAMES) {
    const values = kept.flatMap((entry) =>
      entry.kind === 'field' && entry.field === field ? [entry.reference] : [],
    );
    if (values.length > 0) {
      Object.assign(remappedFields, { [field]: values });
    }
  }
  const quotes = [
    ...kept.flatMap((entry) =>
      entry.kind === 'quote' ? [{ ...entry.quote, reference: entry.reference }] : [],
    ),
    ...floatingQuotes.map((entry) => entry.quote),
  ];
  const quoteAuthor =
    kept.find((entry) => entry.kind === 'quote')?.author ?? floatingQuotes[0]?.author;
  return {
    ...pickTextReferenceFields(remappedFields, { omitEmpty: true }),
    quotes,
    ...(quoteAuthor ? { quoteAuthor } : {}),
  };
}
