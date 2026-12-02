import { generateImage } from 'ai';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildDashScopeTransport, createDashScopeProvider } from '../dashscope/dashscopeProvider';
import { isDashScopeImageDescriptorSupported } from '../dashscope/dashscopeTransport';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const DASHSCOPE_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1';

it.each([
  ['qwen-image-2.1-pro', 6],
  ['qwen-image-2.1-turbo', 6],
  ['qwen-image-edit-max', 6],
  ['qwen-image-edit-plus', 6],
  ['qwen-image-2.0-2026-03-03', 4],
] as const)('submits %s with n=%d in a single DashScope request', async (modelId, n) => {
  const endpoint = '/api/v1/services/aigc/multimodal-generation/generation';
  const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(init?.body as string);
    const content = Array.from({ length: body.parameters?.n ?? 1 }, (_, index) => ({
      image: `https://images.example.com/qwen-${index}.png`,
    }));
    return Response.json({ output: { choices: [{ message: { content } }] } });
  });
  const model = createDashScopeProvider({
    apiKey: 'token',
    baseURL: DASHSCOPE_BASE_URL,
    fetch,
  }).imageModel(modelId);

  const result = await generateImage({
    model,
    n,
    prompt: modelId.startsWith('qwen-image-edit')
      ? { images: ['data:image/png;base64,AQID'], text: 'A fox' }
      : 'A fox',
    providerOptions: { dashscope: { modelDescriptor: { id: modelId, endpoint, isSync: true } } },
    experimental_download: async (files) =>
      files.map(() => ({ data: new Uint8Array([1, 2, 3]), mediaType: 'image/png' })),
  });

  expect(result.images).toHaveLength(n);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string)).toMatchObject({
    model: modelId,
    parameters: { n },
  });
});

it('keeps unlisted DashScope models at one image per call', () => {
  const provider = createDashScopeProvider({ baseURL: DASHSCOPE_BASE_URL });
  expect(provider.imageModel('qwen-image-max').maxImagesPerCall).toBe(1);
});

it.each([
  ['qwen-image-2.1-pro', true],
  ['qwen-image-2.1-turbo', true],
  ['qwen-image-edit-max', true],
  ['qwen-image-max', false],
  ['qwen-image-plus', false],
] as const)('submits %s with the multimodal Qwen request shape', async (modelId, edit) => {
  const descriptor = {
    id: modelId,
    endpoint: '/api/v1/services/aigc/multimodal-generation/generation',
    isSync: true,
  };
  expect(isDashScopeImageDescriptorSupported(descriptor)).toBe(true);
  const imageUrl = 'https://images.example.com/qwen.png';
  const fetch = vi
    .fn()
    .mockResolvedValue(
      Response.json({ output: { choices: [{ message: { content: [{ image: imageUrl }] } }] } }),
    );
  const transport = buildDashScopeTransport({ apiKey: 'token', fetch });
  const result = await transport.submit({
    modelId,
    prompt: 'A fox',
    n: 1,
    size: '1024x1024',
    seed: undefined,
    mask: undefined,
    files: edit
      ? [{ type: 'file', mediaType: 'image/png', data: new Uint8Array([1, 2, 3]) }]
      : undefined,
    providerParams: { addWatermark: false },
    modelDescriptor: descriptor,
  });
  const [url, init] = fetch.mock.calls[0]!;
  expect(url).toBe(`https://dashscope.aliyuncs.com${descriptor.endpoint}`);
  expect(new Headers(init.headers).has('X-DashScope-Async')).toBe(false);
  expect(JSON.parse(init.body)).toEqual({
    model: modelId,
    input: {
      messages: [
        {
          role: 'user',
          content: [{ text: 'A fox' }, ...(edit ? [{ image: 'data:image/png;base64,AQID' }] : [])],
        },
      ],
    },
    parameters: { size: '1024*1024', watermark: false },
  });
  expect(result).toEqual({ imageUrls: [imageUrl] });
});

describe.each([
  ['async', 'qwen-image', false],
  ['sync', 'qwen-image-2.0', true],
] as const)('DashScope %s', (_name, modelId, isSync) => {
  it.each([undefined, 45_000])('deadline override=%s', async (requestTimeoutMs) => {
    vi.useFakeTimers();
    const started = Date.now();
    let abortedAt: number | undefined;
    let settled = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init!.signal!.addEventListener('abort', () => {
            abortedAt = Date.now() - started;
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
          });
        }),
    );
    const result = buildDashScopeTransport({ apiKey: 'token' })
      .submit({
        modelId,
        prompt: 'a fox',
        n: 1,
        size: undefined,
        seed: undefined,
        files: undefined,
        mask: undefined,
        providerParams: {},
        modelDescriptor: { id: modelId, endpoint: '/image', isSync },
        requestTimeoutMs,
      })
      .catch((error) => error)
      .then((value) => {
        settled = true;
        return value;
      });
    const deadline = requestTimeoutMs ?? 600_000;
    if (!requestTimeoutMs) {
      await vi.advanceTimersByTimeAsync(120_000);
      expect(abortedAt).toBeUndefined();
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(479_999);
    } else {
      await vi.advanceTimersByTimeAsync(deadline - 1);
    }
    expect(abortedAt).toBeUndefined();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(abortedAt).toBe(deadline);
    expect(await result).toBeInstanceOf(Error);
    expect(settled).toBe(true);
  });
});
