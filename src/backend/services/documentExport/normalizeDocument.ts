import * as z from 'zod';

import {
  DOCUMENT_EXPORT_MAX_SECTIONS,
  DocumentExportError,
  type DocumentExportInput,
  type ExportAvatar,
  type ExportBlock,
  type ExportDocument,
} from '@/shared/contracts/documentExport';
import { CherryIpColorIdSchema, CherryIpOutfitIdSchema } from '@/shared/data/types/agent';
import { FileEntryIdSchema } from '@/shared/data/types/file';

const text = z.string().max(500_000);
const block: z.ZodType<ExportBlock> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('text'), text }),
    z.strictObject({ kind: z.literal('markdown'), source: text }),
    z.strictObject({ kind: z.literal('image'), assetId: text, alt: text }),
    z.strictObject({
      kind: z.literal('attachment'),
      name: text,
      mediaType: text.optional(),
      url: text.optional(),
    }),
    z.strictObject({
      kind: z.literal('details'),
      summary: text,
      presentation: z.enum(['process', 'reasoning']).optional(),
      blocks: z.array(block).max(512),
    }),
    z.strictObject({
      kind: z.literal('links'),
      summary: z.string().max(256).optional(),
      items: z.array(z.strictObject({ label: text, url: text })).max(256),
    }),
  ]),
);
const avatarSchema: z.ZodType<ExportAvatar> = z.union([
  z.string().max(64),
  z.strictObject({ kind: z.literal('image'), assetId: z.string().min(1).max(255) }),
  z.strictObject({
    kind: z.literal('cherry-ip'),
    outfit: CherryIpOutfitIdSchema,
    color: CherryIpColorIdSchema,
  }),
]);
const documentSchema = z.strictObject({
  title: text.optional(),
  header: z
    .strictObject({
      title: z.string().max(256),
      avatar: avatarSchema.optional(),
      date: z.string().max(256).optional(),
    })
    .optional(),
  labels: z
    .strictObject({
      code: z.string().max(256),
      codeOmitted: z.string().max(256),
      file: z.string().max(256),
      fileMetadataOnly: z.string().max(256),
      image: z.string().max(256),
      imageUnavailable: z.string().max(256),
      sources: z.string().max(256),
      table: z.string().max(256),
    })
    .optional(),
  sections: z
    .array(
      z.strictObject({
        id: text,
        heading: text.optional(),
        presentation: z.enum(['bubble', 'message']).optional(),
        avatar: avatarSchema.optional(),
        model: z.string().max(256).optional(),
        metadata: z
          .array(z.strictObject({ label: text, value: text }))
          .max(16)
          .optional(),
        blocks: z.array(block).max(512),
      }),
    )
    .min(1)
    .max(DOCUMENT_EXPORT_MAX_SECTIONS),
  assets: z
    .record(
      z.string().max(255),
      z.discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('managed-file'), fileEntryId: FileEntryIdSchema }),
        z.strictObject({ kind: z.literal('remote-image'), url: text }),
        z.strictObject({
          kind: z.literal('prepared-image'),
          base64: z
            .string()
            .regex(/^[A-Za-z0-9+/]*={0,2}$/)
            .refine((value) => value.length % 4 === 0),
        }),
      ]),
    )
    .optional(),
});

export function normalizeDocument(input: DocumentExportInput): ExportDocument {
  // Bound structure before recursive validation/serialization; also rejects cycles.
  let characters = 0;
  let nodes = 0;
  function visit(value: unknown, depth: number): void {
    if (++nodes > 10_000 || depth > 24) throw new DocumentExportError('size-limit');
    if (typeof value === 'string') characters += value.length;
    else if (value && typeof value === 'object')
      Object.entries(value).forEach(([key, item]) => {
        // Image bytes have the same admission policy as managed/downloaded images, outside the
        // document's prose budget. The asset schema and image-header inspection still validate them.
        if (
          key === 'base64' &&
          'kind' in value &&
          value.kind === 'prepared-image' &&
          typeof item === 'string'
        )
          return;
        visit(item, depth + 1);
      });
    if (characters > 500_000) throw new DocumentExportError('size-limit');
  }
  visit(input, 0);
  const value =
    input.kind === 'markdown'
      ? {
          title: input.title,
          labels: input.labels,
          sections: [{ id: 'document', blocks: [{ kind: 'markdown', source: input.source }] }],
        }
      : input.document;
  const result = documentSchema.safeParse(value);
  if (!result.success) throw new DocumentExportError('invalid-input');
  // Zod returns new objects; none of the session's values alias caller-owned data.
  freezeSnapshot(result.data);
  return result.data;
}

function freezeSnapshot(value: unknown): void {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freezeSnapshot);
    Object.freeze(value);
  }
}

export function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
  );
}

export function safeExportUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    return ['https:', 'http:', 'mailto:'].includes(url.protocol) && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}
