import { createByteDance } from '@ai-sdk/bytedance';
import { describe, expect, it } from 'vitest';

const baseURL = 'https://ark.cn-beijing.volces.com/api/v3';
const model = 'doubao-seedream-5-0-260128';
const filtered = { code: 'OutputImageSensitiveContentDetected', message: 'Filtered' };

function generate(response: Response) {
  return createByteDance({ apiKey: 'ark-key', baseURL, fetch: async () => response })
    .imageModel(model)
    .doGenerate({
      prompt: 'A fox',
      n: 1,
      providerOptions: {},
      size: undefined,
      aspectRatio: undefined,
      seed: undefined,
      files: undefined,
      mask: undefined,
    });
}

// Guards patches/@ai-sdk__bytedance@1.0.29.patch against the installed SDK.
describe('patched ByteDance image responses', () => {
  it('keeps successful proxy results in order and drops failed items even with placeholders', async () => {
    const url = 'https://cdn.example.com/image.png';
    const result = await generate(
      new Response(
        JSON.stringify({
          data: [
            { b64_json: 'AQID', base64_json: 'BAUG', url },
            { base64_json: 'placeholder', error: filtered },
            { b64_json: ' ', base64_json: 'BAUG', url },
            { url: 'not-a-url' },
            { url },
          ],
          usage: { generated_images: 3, input_tokens: 0, output_tokens: 123, total_tokens: 123 },
        }),
        { headers: { 'content-type': 'text/plain' } },
      ),
    );

    expect(result.images).toEqual(['AQID', 'BAUG', url]);
    expect(result.usage).toEqual({ inputTokens: 0, outputTokens: 123, totalTokens: 123 });
    expect(result.warnings).toContainEqual({
      type: 'other',
      message: '2 generated image(s) failed and were omitted.',
    });
  });

  it('filters unsafe token counts independently without losing the image or inferring usage', async () => {
    const url = 'http://cdn.example.com/image.png';
    const data = [{ url }];
    const result = await generate(
      Response.json({
        data,
        usage: { input_tokens: -1, output_tokens: Number.MAX_SAFE_INTEGER, total_tokens: 2 ** 53 },
      }),
    );
    expect(result.images).toEqual([url]);
    expect(result.usage).toStrictEqual({
      inputTokens: undefined,
      outputTokens: Number.MAX_SAFE_INTEGER,
      totalTokens: undefined,
    });
    const invalid = await generate(
      Response.json({
        data,
        usage: { generated_images: 1, input_tokens: 1.5, output_tokens: '12', total_tokens: -1 },
      }),
    );
    expect(invalid.usage).toBeUndefined();
  });

  it.each([{}, { url: 'not-a-url' }, { url: 'file:///tmp/image.png' }, { b64_json: ' ' }])(
    'rejects an unusable result %j before reporting image usage',
    async (item) => {
      await expect(generate(Response.json({ data: [item] }))).rejects.toMatchObject({
        name: 'AI_APICallError',
        statusCode: 200,
        message: 'Invalid JSON response',
        isRetryable: false,
      });
    },
  );

  it.each([
    'InternalServiceError',
    'ModelLoading',
    'ServiceConnectionRefused',
    'NoAvailableService',
    'ServerOverloaded',
    'RequestBurstTooFast',
    'ModelAccountConcurrentRequestsLimitExceeded',
  ])('retains a retryable %s after a content filter failure', async (code) => {
    const payload = { data: [{ error: filtered }, { error: { code } }], model };
    await expect(
      generate(Response.json(payload, { headers: { 'x-request-id': 'req-1' } })),
    ).rejects.toMatchObject({
      name: 'AI_APICallError',
      message: code,
      statusCode: 200,
      responseHeaders: { 'x-request-id': 'req-1' },
      responseBody: JSON.stringify(payload),
      url: `${baseURL}/images/generations`,
      requestBodyValues: { model, prompt: 'A fox', response_format: 'b64_json' },
      isRetryable: true,
      data: { ...payload, error: { code } },
    });
  });

  it('keeps the top-level error and the real successful HTTP status', async () => {
    const error = { code: 'ModelLoading', message: 'Try again later' };
    await expect(generate(Response.json({ error }, { status: 202 }))).rejects.toMatchObject({
      message: error.message,
      statusCode: 202,
      isRetryable: true,
      data: { error },
    });
  });

  it('never accepts a filtered image as a success', async () => {
    await expect(
      generate(Response.json({ data: [{ base64_json: 'AQID', error: filtered }] })),
    ).rejects.toMatchObject({
      message: filtered.message,
      statusCode: 200,
      isRetryable: false,
      data: { error: filtered },
    });
  });

  it('preserves native HTTP and response stream errors', async () => {
    const error = { code: 'InternalServiceError', message: 'Upstream busy' };
    await expect(generate(Response.json({ error }, { status: 500 }))).rejects.toMatchObject({
      message: error.message,
      statusCode: 500,
      isRetryable: true,
      data: { error },
    });
    const cause = new Error('socket reset');
    const body = new ReadableStream({ start: (controller) => controller.error(cause) });
    await expect(
      generate(
        new Response(body, {
          status: 503,
          headers: { 'x-request-id': 'req-503' },
        }),
      ),
    ).rejects.toMatchObject({
      cause,
      statusCode: 503,
      isRetryable: true,
      responseHeaders: { 'x-request-id': 'req-503' },
    });
  });
});
