// Executed only by the owning Jest suite. Native ESM exercises the published Web SDK entry.
import assert from 'node:assert/strict';

import { streamSimple } from '@earendil-works/pi-ai/api/google-vertex';
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript';

import { applyPiWebTools } from '../piWebTools.ts';

globalThis.fetch = async () => {
  throw new Error('The adapter must use its injected transport.');
};

const model = {
  api: 'google-vertex',
  provider: 'test-vertex',
  id: 'gemini-2.5-flash',
  name: 'Gemini',
  baseUrl: 'https://aiplatform.googleapis.com/v1/projects/project-id/locations/global',
  reasoning: true,
  input: ['text', 'image'],
  contextWindow: 32000,
  maxTokens: 2048,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const context = normalizeContext({
  systemPrompt: 'Use the weather tool.',
  messages: [
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Paris weather?' },
        { type: 'image', data: 'aGVsbG8=', mimeType: 'image/png' },
      ],
      timestamp: 1,
    },
  ],
  tools: [
    {
      name: 'weather',
      description: 'Read weather',
      parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
    },
  ],
});
let captured;
const response = {
  candidates: [
    {
      content: {
        role: 'model',
        parts: [
          { text: 'Thinking', thought: true, thoughtSignature: 'thought-signature' },
          {
            functionCall: { name: 'weather', args: { city: 'Paris' } },
            thoughtSignature: 'call-signature',
          },
        ],
      },
      finishReason: 'STOP',
    },
  ],
  usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 3, totalTokenCount: 13 },
};
const source = streamSimple(model, context, {
  accessToken: 'host-token',
  maxRetries: 0,
  maxTokens: 512,
  headers: { 'x-goog-api-key': 'conflicting-key', 'X-Custom': 'kept' },
  fetch: async (url, init) => {
    captured = {
      url: String(url),
      headers: new Headers(init.headers),
      body: JSON.parse(init.body),
    };
    return new Response(`data: ${JSON.stringify(response)}\n\n`, {
      headers: { 'Content-Type': 'text/event-stream' },
    });
  },
});
const result = await source.result();
assert.equal(result.stopReason, 'toolUse', result.errorMessage);
assert.equal(
  captured.url,
  `${model.baseUrl}/publishers/google/models/gemini-2.5-flash:streamGenerateContent?alt=sse`,
);
assert.equal(captured.headers.get('authorization'), 'Bearer host-token');
assert.equal(captured.headers.has('x-goog-api-key'), false);
assert.equal(captured.headers.get('x-custom'), 'kept');
assert.equal(captured.body.generationConfig.maxOutputTokens, 512);
assert.equal(captured.body.tools[0].functionDeclarations[0].name, 'weather');
assert.ok(
  captured.body.contents[0].parts.some((part) => part.inlineData?.mimeType === 'image/png'),
);
assert.ok(
  result.content.some(
    (part) => part.type === 'thinking' && part.thinkingSignature === 'thought-signature',
  ),
);
assert.ok(
  result.content.some(
    (part) =>
      part.type === 'toolCall' && part.name === 'weather' && part.arguments.city === 'Paris',
  ),
);
assert.equal(result.usage.input, 10);

let nativeConfig;
const nativeWeb = await streamSimple(
  model,
  normalizeContext({ messages: [{ role: 'user', content: 'Find Paris weather', timestamp: 1 }] }),
  {
    accessToken: 'host-token',
    maxRetries: 0,
    onPayload: (payload) =>
      applyPiWebTools(payload, 'google', { search: 'server', fetch: 'server' }),
    fetch: async (_url, init) => {
      nativeConfig = JSON.parse(init.body);
      return new Response(
        `data: ${JSON.stringify({
          candidates: [
            { content: { role: 'model', parts: [{ text: 'Found it.' }] }, finishReason: 'STOP' },
          ],
        })}\n\n`,
        { headers: { 'Content-Type': 'text/event-stream' } },
      );
    },
  },
).result();
assert.equal(nativeWeb.stopReason, 'stop', nativeWeb.errorMessage);
assert.deepEqual(nativeConfig.tools, [{ googleSearch: {} }, { urlContext: {} }]);

let errorStatus;
const forbidden = await streamSimple(model, context, {
  accessToken: 'host-token',
  maxRetries: 0,
  onResponse: ({ status }) => {
    errorStatus = status;
  },
  fetch: async () =>
    new Response(
      JSON.stringify({
        error: { code: 403, message: 'Permission denied', status: 'PERMISSION_DENIED' },
      }),
      { status: 403 },
    ),
}).result();
assert.equal(forbidden.stopReason, 'error');
assert.equal(errorStatus, 403);
assert.ok(forbidden.errorMessage.includes('403'));
assert.ok(JSON.stringify(forbidden.diagnostics).includes('403'));

let requests = 0;
const continuation = await streamSimple(
  { ...model, id: 'gemini-4-hydrogen', thinkingLevelMap: { xhigh: 'XHIGH' } },
  context,
  {
    accessToken: 'host-token',
    reasoning: 'xhigh',
    maxRetries: 0,
    fetch: async (_url, init) => {
      assert.equal(++requests, 1);
      assert.equal(JSON.parse(init.body).generationConfig.thinkingConfig.thinkingLevel, 'XHIGH');
      return new Response(
        `data: ${JSON.stringify({
          continuationToken: 'resume-token',
          candidates: [
            {
              content: { role: 'model', parts: [{ text: 'Partial answer' }] },
              finishReason: 'CONTINUATION',
            },
          ],
        })}\n\n`,
        { headers: { 'Content-Type': 'text/event-stream' } },
      );
    },
  },
).result();
assert.equal(continuation.stopReason, 'length', continuation.errorMessage);
assert.equal(requests, 1);

const controller = new AbortController();
controller.abort();
let called = false;
const aborted = await streamSimple(model, context, {
  accessToken: 'host-token',
  signal: controller.signal,
  maxRetries: 0,
  fetch: async () => {
    called = true;
    throw new Error('must not request');
  },
}).result();
assert.equal(aborted.stopReason, 'aborted');
assert.equal(called, false);
process.stdout.write('ok');
