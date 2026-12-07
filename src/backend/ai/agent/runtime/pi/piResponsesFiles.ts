import type { TranscriptContext } from '@earendil-works/pi-ai';

import { MAX_INLINE_PDF_BASE64_LENGTH } from '@/shared/utils/fileAttachmentPolicy';

import { type PiProviderDocument, PiProviderDocumentSchema } from './piProviderDocument';

type PdfReference = { fileEntryId: string; revision?: number; name: string };
type InlinePdf = { type: 'input_file'; filename: string; file_data: string };
type PayloadRecord = Record<string, unknown>;

export type ReadPiResponsesPdf = (
  reference: PdfReference,
  maxBase64Length: number,
  signal?: AbortSignal,
) => Promise<string | undefined>;

function isRecord(value: unknown): value is PayloadRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Pi serializes only text and images. Replace marked user blocks in its final Responses input. */
export function preparePiResponsesFiles(
  context: TranscriptContext,
  readPdf: ReadPiResponsesPdf,
  signal?: AbortSignal,
) {
  const current = context.messages.findLast((message) => message.role === 'user');
  const references = new Map<string, { reference: PdfReference; text: string; current: boolean }>();
  let nonce: string | undefined;
  const messages = context.messages.map((message) => {
    if (message.role !== 'user' || !Array.isArray(message.content)) return message;
    const content = message.content.map((part) => {
      if (part.type !== 'text') return part;
      const metadata = PiProviderDocumentSchema.safeParse(
        (part as PiProviderDocument).cherryProviderDocument,
      );
      if (
        !metadata.success ||
        !metadata.data.inlinePdfName ||
        metadata.data.mediaType !== 'application/pdf'
      ) {
        return part;
      }
      const { fileEntryId, revision, inlinePdfName: name } = metadata.data;
      nonce ??= globalThis.crypto.randomUUID();
      const marker = `[[cherry-pdf:${nonce}:${references.size}]]`;
      references.set(marker, {
        reference: { fileEntryId, revision, name },
        text: part.text,
        current: message === current,
      });
      return { ...part, text: marker };
    });
    return { ...message, content };
  });
  if (references.size === 0) return undefined;

  return {
    context: { ...context, messages },
    async apply(payload: unknown): Promise<unknown> {
      if (!isRecord(payload) || !Array.isArray(payload.input)) return payload;
      const partsByMarker = new Map<string, PayloadRecord>();
      for (const message of payload.input) {
        if (!isRecord(message) || message.role !== 'user' || !Array.isArray(message.content)) {
          continue;
        }
        for (const part of message.content) {
          if (
            isRecord(part) &&
            part.type === 'input_text' &&
            typeof part.text === 'string' &&
            references.has(part.text)
          ) {
            partsByMarker.set(part.text, part);
          }
        }
      }

      let remaining = MAX_INLINE_PDF_BASE64_LENGTH;
      // Read retained blocks newest first, so earlier PDFs cannot displace the current input.
      const replacements = new Map<string, InlinePdf | PayloadRecord>();
      for (const [marker, { reference, text, current }] of [...references].toReversed()) {
        const part = partsByMarker.get(marker);
        if (!part) continue;
        signal?.throwIfAborted();
        let data: string | undefined;
        try {
          data = await readPdf(reference, remaining, signal);
        } catch (error) {
          signal?.throwIfAborted();
          if (current) throw error;
        }
        signal?.throwIfAborted();
        if (data && data.length <= remaining) {
          remaining -= data.length;
          replacements.set(marker, {
            type: 'input_file',
            filename: reference.name,
            file_data: `data:application/pdf;base64,${data}`,
          });
        } else {
          if (current)
            throw new Error(
              'The attached PDF could not be sent. Attach it again or reduce its size.',
            );
          replacements.set(marker, { ...part, text });
        }
      }
      return {
        ...payload,
        input: payload.input.map((message: unknown) =>
          isRecord(message) && message.role === 'user' && Array.isArray(message.content)
            ? {
                ...message,
                content: message.content.map((part: unknown) =>
                  isRecord(part) && part.type === 'input_text' && typeof part.text === 'string'
                    ? (replacements.get(part.text) ?? part)
                    : part,
                ),
              }
            : message,
        ),
      };
    },
  };
}
