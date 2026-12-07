import type { Message } from '@earendil-works/pi-ai';
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript';

import { MAX_INLINE_PDF_BASE64_LENGTH } from '@/shared/utils/fileAttachmentPolicy';

import type { PiProviderDocument } from '../piProviderDocument';
import { preparePiResponsesFiles } from '../piResponsesFiles';
import { emptyAssistantMessage, providerErrorEvent } from '../piStreamEvents';

const assistant = emptyAssistantMessage({
  api: 'openai-responses',
  provider: 'openai',
  id: 'model',
} as Parameters<typeof emptyAssistantMessage>[0]);
const unavailable = { code: 'attachment_unavailable', retryable: false };

function pdf(name: string) {
  const part: PiProviderDocument = {
    type: 'text',
    text: `Attached PDF: ${name}`,
    cherryProviderDocument: {
      fileEntryId: '00000000-0000-7000-8000-000000000001',
      mediaType: 'application/pdf',
      inlinePdfName: name,
    },
  };
  return { role: 'user' as const, content: [part], timestamp: 1 };
}

function inputText(message: Message) {
  if (message.role !== 'user' || typeof message.content === 'string')
    throw new Error('Expected a user content block');
  const part = message.content[0];
  if (part?.type !== 'text') throw new Error('Expected a text block');
  return { type: 'input_text', text: part.text };
}

describe('Pi Responses PDF preparation', () => {
  test('fails when the current marker is missing from a serialized input_text block', async () => {
    const readPdf = jest.fn(async () => 'JVBERg==');
    const prepared = preparePiResponsesFiles(
      normalizeContext({ messages: [pdf('current.pdf')] }),
      readPdf,
    )!;
    const marker = inputText(prepared.context.messages[0]!).text;

    await expect(prepared.apply({})).rejects.toMatchObject(unavailable);
    await expect(
      prepared.apply({ input: [{ role: 'user', content: marker }] }),
    ).rejects.toMatchObject(unavailable);
    expect(readPdf).not.toHaveBeenCalled();
  });

  test('restores an unconsumed historical marker in string content and embedded text', async () => {
    const readPdf = jest.fn(async () => 'JVBERg==');
    const prepared = preparePiResponsesFiles(
      normalizeContext({ messages: [pdf('earlier.pdf'), assistant] }),
      readPdf,
    )!;
    const marker = inputText(prepared.context.messages[0]!).text;

    const payload = await prepared.apply({
      input: [
        { role: 'user', content: marker },
        { role: 'user', content: [{ type: 'input_text', text: `Before ${marker} after` }] },
      ],
    });
    expect(payload).toEqual({
      input: [
        { role: 'user', content: 'Attached PDF: earlier.pdf' },
        {
          role: 'user',
          content: [{ type: 'input_text', text: 'Before Attached PDF: earlier.pdf after' }],
        },
      ],
    });
    expect(JSON.stringify(payload)).not.toContain('[[cherry-pdf:');
    expect(readPdf).not.toHaveBeenCalled();
  });

  test('enforces the shared budget across all coalesced active user messages', async () => {
    const readPdf = jest.fn(async () => 'A'.repeat(MAX_INLINE_PDF_BASE64_LENGTH / 2 + 2));
    const prepared = preparePiResponsesFiles(
      normalizeContext({ messages: [assistant, pdf('first.pdf'), pdf('second.pdf')] }),
      readPdf,
    )!;
    const input = prepared.context.messages.slice(1).map((message) => ({
      role: 'user',
      content: [inputText(message)],
    }));

    await expect(prepared.apply({ input })).rejects.toMatchObject(unavailable);
    expect(readPdf).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ name: 'first.pdf' }),
      MAX_INLINE_PDF_BASE64_LENGTH / 2 - 2,
      undefined,
    );
  });

  test('keeps a rejected historical PDF as text when the failed assistant is in the context', async () => {
    const rejected = providerErrorEvent(assistant, {
      code: 'attachment_model_unsupported',
      message: 'Unsupported input_file',
    }).error;
    const readPdf = jest.fn(async () => 'JVBERg==');
    const prepared = preparePiResponsesFiles(
      normalizeContext({ messages: [pdf('rejected.pdf'), rejected, pdf('new.pdf')] }),
      readPdf,
    )!;
    const input = [0, 2].map((index) => ({
      role: 'user',
      content: [inputText(prepared.context.messages[index]!)],
    }));

    await expect(prepared.apply({ input })).resolves.toEqual({
      input: [
        {
          role: 'user',
          content: [{ type: 'input_text', text: 'Attached PDF: rejected.pdf' }],
        },
        {
          role: 'user',
          content: [
            {
              type: 'input_file',
              filename: 'new.pdf',
              file_data: 'data:application/pdf;base64,JVBERg==',
            },
          ],
        },
      ],
    });
    expect(readPdf).toHaveBeenCalledTimes(1);
  });

  test('surfaces a current read error as an unavailable attachment', async () => {
    const prepared = preparePiResponsesFiles(
      normalizeContext({ messages: [pdf('unreadable.pdf')] }),
      async () => {
        throw new Error('Filesystem read failed');
      },
    )!;
    const input = [{ role: 'user', content: [inputText(prepared.context.messages[0]!)] }];

    await expect(prepared.apply({ input })).rejects.toMatchObject(unavailable);
  });
});
