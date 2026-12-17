import type { FetchFunction } from '@ai-sdk/provider-utils';
import { generateImage } from 'ai';
import { describe, expect, it, vi } from 'vitest';

import {
  createOpenAICompatibleImageEditModel,
  isMultipartEditRejection,
} from '../openaiCompatibleImageEditFallback';

const PNG = 'iVBORw0KGgo=';
const IMAGES = [`data:image/png;base64,${PNG}`, 'data:image/jpeg;base64,/9j/2Q=='];
const BODY_ERROR = JSON.stringify({ detail: [{ loc: ['body'], type: 'model_attributes_type' }] });

function edit(fetch: FetchFunction, n = 1, abortSignal?: AbortSignal) {
  return generateImage({
    model: createOpenAICompatibleImageEditModel({
      modelId: 'test-image',
      settings: { name: 'test-provider', baseURL: 'https://example.test/v1', fetch },
      inputImages: IMAGES,
    }),
    prompt: { text: 'Combine', images: IMAGES },
    n,
    abortSignal,
    maxRetries: 0,
  });
}

function success(n = 1) {
  return Response.json({ data: Array.from({ length: n }, () => ({ b64_json: PNG })) });
}

describe('OpenAI-compatible image edit fallback', () => {
  it.each([
    [415, ''],
    [422, BODY_ERROR],
    [422, JSON.stringify({ detail: [{ loc: ['body', 0], type: 'json_invalid' }] })],
    [400, 'Content-Type must be application/json'],
    [400, 'multipart/form-data is not supported'],
    [400, "invalid character '-' looking for beginning of value"],
    [400, JSON.stringify({ error: { message: 'Cannot parse request body as JSON' } })],
    [422, JSON.stringify({ detail: [{ msg: 'Request body must be valid JSON' }] })],
  ] as const)('retries %i %s once with ordered references', async (status, body) => {
    const fetch = vi
      .fn<FetchFunction>()
      .mockResolvedValueOnce(new Response(body, { status, statusText: '' }))
      .mockResolvedValueOnce(success());
    const result = await edit(fetch);
    expect(result.image.base64).toBe(PNG);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0]?.[1]?.body).toBeInstanceOf(FormData);
    const [url, init] = fetch.mock.calls[1]!;
    expect(url).toBe('https://example.test/v1/images/edits');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body as string).image_url).toEqual(IMAGES);
  });

  it('keeps each concurrent SDK batch count on its own retry', async () => {
    const counts: number[] = [];
    const fetch = vi.fn<FetchFunction>(async (_, init) => {
      if (init?.body instanceof FormData) return new Response(null, { status: 415 });
      const { n } = JSON.parse(init?.body as string);
      counts.push(n);
      return success(n);
    });
    const result = await edit(fetch, 15);
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(counts).toEqual([10, 5]);
    expect(result.images).toHaveLength(15);
  });

  it.each([
    [401, BODY_ERROR],
    [403, BODY_ERROR],
    [404, BODY_ERROR],
    [405, BODY_ERROR],
    [429, BODY_ERROR],
    [500, BODY_ERROR],
    [
      422,
      JSON.stringify({
        detail: [
          {
            loc: ['body', 'prompt'],
            type: 'string_too_short',
            msg: 'String should have at least 3 characters',
            input: 'model_attributes_type',
          },
        ],
      }),
    ],
    [
      422,
      JSON.stringify({
        detail: [
          { loc: ['body', 'image'], type: 'json_invalid', input: 'Expected application/json' },
        ],
        message: 'Expected application/json',
      }),
    ],
    [400, JSON.stringify({ input: 'multipart/form-data is not supported' })],
    [400, 'image_url exceeds maximum size'],
    [400, 'Invalid image_url'],
    [400, 'Unsupported image_url scheme'],
    [400, 'Unexpected token in prompt template'],
    [400, 'Invalid size for multipart/form-data upload'],
    [400, 'Content-Type must be multipart/form-data'],
  ] as const)('preserves %i %s without retry', async (status, body) => {
    expect(isMultipartEditRejection(status, body)).toBe(false);
    const fetch = vi.fn<FetchFunction>().mockResolvedValueOnce(new Response(body, { status }));
    await expect(edit(fetch)).rejects.toMatchObject({ statusCode: status, responseBody: body });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not retry a network failure', async () => {
    const fetch = vi.fn<FetchFunction>().mockRejectedValueOnce(new Error('offline'));
    await expect(edit(fetch)).rejects.toThrow('offline');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('stops if cancelled after the multipart submission', async () => {
    const controller = new AbortController();
    const fetch = vi.fn<FetchFunction>(async () => {
      controller.abort();
      return new Response(null, { status: 415 });
    });
    await expect(edit(fetch, 1, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('surfaces the JSON failure without another attempt', async () => {
    const fetch = vi
      .fn<FetchFunction>()
      .mockResolvedValueOnce(new Response(BODY_ERROR, { status: 422 }))
      .mockResolvedValueOnce(
        Response.json({ error: { message: 'Invalid size' } }, { status: 400 }),
      );
    await expect(edit(fetch)).rejects.toMatchObject({ statusCode: 400, message: 'Invalid size' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
