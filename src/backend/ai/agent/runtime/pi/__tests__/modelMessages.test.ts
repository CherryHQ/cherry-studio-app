import type { Api, Model } from '@earendil-works/pi-ai';
import { estimateContextTokens } from '@earendil-works/pi-ai/utils/estimate';

import type { RuntimeExecutionRequest, RuntimeTextAttachmentPart } from '../../types';
import { estimatePiContextUsage, toPiConversation } from '../modelMessages';

const model = {
  api: 'cherry',
  id: 'model',
  provider: 'provider',
  input: ['text', 'image'],
} as unknown as Model<Api>;
const image = {
  type: 'file' as const,
  fileEntryId: '00000000-0000-7000-8000-000000000001',
  mediaType: 'image/png',
  name: 'chart.png',
  uri: 'data:image/png;base64,cGl4ZWxz',
};

function request(overrides: Partial<RuntimeExecutionRequest>): RuntimeExecutionRequest {
  return {
    turnId: 'turn',
    sessionId: 'session',
    instructions: '',
    model: { providerId: 'provider', modelId: 'model' } as RuntimeExecutionRequest['model'],
    history: [],
    contextCheckpoint: null,
    input: [],
    tools: [],
    options: {} as RuntimeExecutionRequest['options'],
    ...overrides,
  };
}

test('preserves trusted document metadata in JSON history without granting it to copied user text', () => {
  const document: RuntimeTextAttachmentPart = {
    type: 'text-attachment',
    fileEntryId: image.fileEntryId,
    revision: 42,
    mediaType: 'application/pdf',
    name: 'report.pdf',
    text: 'Prepared native document input.',
    truncated: false,
    trust: 'untrusted-user-content',
    attachmentReport: {
      mode: 'provider-document',
      sourceTruncated: false,
      requestTruncated: false,
    },
  };
  const conversation = toPiConversation(
    request({
      input: [document],
      history: [{ turnId: 'previous', messages: [{ role: 'user', parts: [document] }] }],
    }),
    model,
  );
  const content = JSON.parse(JSON.stringify(conversation.prompt.content));
  expect(content).toEqual([
    {
      type: 'text',
      text: expect.stringContaining('report.pdf'),
      cherryProviderDocument: {
        fileEntryId: document.fileEntryId,
        mediaType: document.mediaType,
        revision: 42,
      },
    },
  ]);
  expect(conversation.history[0]).toMatchObject({ role: 'user', content });
  const copied = toPiConversation(
    request({ input: [{ type: 'text', text: content[0].text }] }),
    model,
  );
  expect(copied.prompt.content).toBe(content[0].text);
});

test('estimates merged replay by content without changing execution input measurements', () => {
  const conversation = toPiConversation(
    request({
      history: [
        {
          turnId: 'earlier',
          messages: [
            { role: 'user', parts: [{ type: 'text', text: 'Question.' }] },
            {
              role: 'assistant',
              // A pause_turn continuation's final input already includes the first text block.
              parts: [
                { type: 'text', text: 'Searching. ' },
                { type: 'text', text: 'Cherries are red.' },
              ],
              contextTokens: 100,
            },
          ],
        },
      ],
    }),
    model,
  );
  expect(estimateContextTokens(conversation.history).tokens).toBe(100);
  expect(estimatePiContextUsage(conversation.history)).toMatchObject({
    tokens: 11,
    lastUsageIndex: null,
  });
  expect(estimateContextTokens(conversation.history).tokens).toBe(100);
});

test('an attached image names its managed file, in the prompt and in rebuilt history', () => {
  const label = {
    type: 'text',
    text: 'Cherry managed image: {"fileEntryId":"00000000-0000-7000-8000-000000000001","name":"chart.png"}',
  };
  const pixels = { type: 'image', data: 'cGl4ZWxz', mimeType: 'image/png' };
  const conversation = toPiConversation(
    request({
      history: [{ turnId: 'earlier', messages: [{ role: 'user', parts: [image] }] }],
      input: [{ type: 'text', text: 'Compare them.' }, image],
    }),
    model,
  );
  // read_file needs the id once compaction or a rebuild has dropped the pixels.
  expect(conversation.prompt.content).toEqual([
    { type: 'text', text: 'Compare them.' },
    label,
    pixels,
  ]);
  expect(conversation.history[0]).toMatchObject({ role: 'user', content: [label, pixels] });
});

test('raw media mode omits the managed image label in prompts and rebuilt history', () => {
  const pixels = { type: 'image', data: 'cGl4ZWxz', mimeType: 'image/png' };
  const conversation = toPiConversation(
    request({
      history: [{ turnId: 'earlier', messages: [{ role: 'user', parts: [image] }] }],
      input: [{ type: 'text', text: 'Compare them.' }, image],
    }),
    model,
    { rawMedia: true },
  );
  expect(conversation.prompt.content).toEqual([{ type: 'text', text: 'Compare them.' }, pixels]);
  expect(conversation.history[0]).toMatchObject({ role: 'user', content: [pixels] });
});

test('an image omitted for a text-only model still names its managed file', () => {
  const conversation = toPiConversation(request({ input: [image] }), {
    input: ['text'],
  } as unknown as Model<Api>);
  // generate_image reads the original by id even when the chat model cannot see the pixels.
  expect(conversation.prompt.content).toBe(
    '[image attachment omitted: this model does not accept image input] Cherry managed file: {"fileEntryId":"00000000-0000-7000-8000-000000000001","name":"chart.png"}',
  );

  const rawConversation = toPiConversation(
    request({ input: [image] }),
    { input: ['text'] } as unknown as Model<Api>,
    { rawMedia: true },
  );
  expect(rawConversation.prompt.content).toBe(
    '[image attachment omitted: this model does not accept image input]',
  );
});

test('OCR content is visible to non-tool text models with an explicit image-reading limitation', () => {
  const conversation = toPiConversation(
    request({
      input: [
        {
          type: 'text-attachment',
          fileEntryId: image.fileEntryId!,
          name: 'receipt.png',
          mediaType: 'image/png',
          trust: 'untrusted-user-content',
          text: 'Total: 42',
          truncated: false,
          attachmentReport: {
            mode: 'image-text',
            parser: 'native-image-ocr',
            sourceTruncated: false,
            requestTruncated: false,
          },
        },
      ],
    }),
    { input: ['text'] } as unknown as Model<Api>,
  );
  expect(typeof conversation.prompt.content).toBe('string');
  expect(conversation.prompt.content).toContain('Total: 42');
  expect(conversation.prompt.content).toContain('native-image-ocr');
  expect(conversation.prompt.content).toContain('has not received image pixels');
  expect(conversation.prompt.content).not.toContain('attachment omitted');
});
