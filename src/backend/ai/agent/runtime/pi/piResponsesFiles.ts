import type { Message, TranscriptContext } from '@earendil-works/pi-ai';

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

class PiResponsesPdfUnavailableError extends Error {
  readonly code = 'attachment_unavailable';
  readonly retryable = false;

  constructor() {
    super('The attached PDF could not be sent.');
    this.name = 'PiResponsesPdfUnavailableError';
  }
}

export function isPiResponsesFileRejection(message: Message): boolean {
  return (
    message.role === 'assistant' &&
    message.stopReason === 'error' &&
    message.diagnostics?.some(({ error }) => error?.code === 'attachment_model_unsupported') ===
      true
  );
}

function isRecord(value: unknown): value is PayloadRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Pi serializes only text and images. Replace marked user blocks in its final Responses input. */
export function preparePiResponsesFiles(
  context: TranscriptContext,
  readPdf: ReadPiResponsesPdf,
  signal?: AbortSignal,
) {
  const lastBoundary = context.messages.findLastIndex(
    (message) => message.role === 'assistant' || message.role === 'toolResult',
  );
  const lastRejection = context.messages.findLastIndex(isPiResponsesFileRejection);
  const references = new Map<string, { reference: PdfReference; text: string; current: boolean }>();
  let nonce: string | undefined;
  const messages = context.messages.map((message, index) => {
    if (index < lastRejection || message.role !== 'user' || !Array.isArray(message.content))
      return message;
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
        current: index > lastBoundary,
      });
      return { ...part, text: marker };
    });
    return { ...message, content };
  });
  if (references.size === 0) return undefined;

  return {
    context: { ...context, messages },
    async apply(payload: unknown): Promise<unknown> {
      signal?.throwIfAborted();
      if (!isRecord(payload) || !Array.isArray(payload.input)) {
        if ([...references.values()].some(({ current }) => current))
          throw new PiResponsesPdfUnavailableError();
        return payload;
      }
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
      const unconsumed = new Map<string, string>();
      for (const [marker, { reference, text, current }] of [...references].toReversed()) {
        const part = partsByMarker.get(marker);
        if (!part) {
          if (current) throw new PiResponsesPdfUnavailableError();
          unconsumed.set(marker, text);
          continue;
        }
        signal?.throwIfAborted();
        let data: string | undefined;
        try {
          data = await readPdf(reference, remaining, signal);
        } catch {
          signal?.throwIfAborted();
          if (current) throw new PiResponsesPdfUnavailableError();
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
          if (current) throw new PiResponsesPdfUnavailableError();
          replacements.set(marker, { ...part, text });
        }
      }
      const restoreText = (text: string) => {
        for (const [marker, fallback] of unconsumed) text = text.replaceAll(marker, () => fallback);
        return text;
      };
      return {
        ...payload,
        input: payload.input.map((message: unknown) => {
          if (!isRecord(message)) return message;
          if (typeof message.content === 'string')
            return { ...message, content: restoreText(message.content) };
          if (!Array.isArray(message.content)) return message;
          return {
            ...message,
            content: message.content.map((part: unknown) => {
              if (!isRecord(part) || part.type !== 'input_text' || typeof part.text !== 'string')
                return part;
              const replacement = message.role === 'user' ? replacements.get(part.text) : undefined;
              return replacement ?? { ...part, text: restoreText(part.text) };
            }),
          };
        }),
      };
    },
  };
}
