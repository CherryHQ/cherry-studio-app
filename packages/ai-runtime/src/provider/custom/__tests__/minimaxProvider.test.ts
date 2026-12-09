import { describe, expect, it, vi } from 'vitest';

import { MinimaxImageModel } from '../minimax/MinimaxImageModel';
import { createMinimaxProvider } from '../minimax/minimaxProvider';

describe('createMinimaxProvider', () => {
  it('uses OpenAI-compatible chat + embedding and the MiniMax image model', () => {
    const provider = createMinimaxProvider({
      apiKey: 'sk-test',
      baseURL: 'https://api.minimax.io/v1',
      fetch: vi.fn(),
    });

    expect(provider.languageModel('MiniMax-M3').provider).toBe('minimax.chat');
    expect(provider.embeddingModel('embedding-model').provider).toBe('minimax.embedding');
    expect(provider.imageModel('image-01')).toBeInstanceOf(MinimaxImageModel);
    expect(provider.imageModel('image-01-live')).toBeInstanceOf(MinimaxImageModel);
  });

  it('posts the complete text-to-image request and parses URL output', async () => {
    const imageUrl = 'https://cdn.example.com/minimax.png';
    const fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: { image_urls: [imageUrl] },
          metadata: { success_count: 1, failed_count: 0 },
          base_resp: { status_code: 0, status_msg: 'success' },
        }),
        { headers: { 'content-type': 'application/json' }, status: 200 },
      ),
    );
    const provider = createMinimaxProvider({
      apiKey: 'sk-test',
      baseURL: 'https://api.minimax.io/v1',
      fetch,
    });

    const result = await provider.imageModel('image-01').doGenerate({
      prompt: 'a lighthouse in a storm',
      n: 3,
      size: '768x1024',
      aspectRatio: '3:4',
      seed: 42,
      files: undefined,
      mask: undefined,
      providerOptions: {
        minimax: {
          response_format: 'url',
          prompt_optimizer: true,
          aigc_watermark: true,
        },
      },
    });

    expect(fetch).toHaveBeenCalledWith(
      'https://api.minimax.io/v1/image_generation',
      expect.objectContaining({ method: 'POST' }),
    );
    const sent = JSON.parse((fetch.mock.calls[0]![1] as RequestInit).body as string);
    expect(sent).toEqual({
      model: 'image-01',
      prompt: 'a lighthouse in a storm',
      n: 3,
      width: 768,
      height: 1024,
      aspect_ratio: '3:4',
      seed: 42,
      response_format: 'url',
      prompt_optimizer: true,
      aigc_watermark: true,
    });
    expect(result.images).toEqual([imageUrl]);
  });

  it('keeps successful H3 URLs and reports failed batch items', async () => {
    const url = 'https://example.com/result.jpg';
    const fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [{ url }, { error: { code: '1027', message: 'Image withheld' } }],
        }),
      ),
    );
    const model = createMinimaxProvider({ apiKey: 'test', fetch }).imageModel('MiniMax-H3-Image');
    const options = {
      prompt: 'Paint a tree',
      n: 2,
      size: undefined,
      aspectRatio: undefined,
      seed: undefined,
      files: undefined,
      mask: undefined,
      providerOptions: {},
    };
    expect(model.maxImagesPerCall).toBe(10);
    const result = await model.doGenerate(options);
    expect(result.images).toEqual([url]);
    expect(result.warnings).toEqual([{ type: 'other', message: 'Image withheld' }]);
    fetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          type: 'error',
          error: { type: 'server_error', message: 'Generation failed' },
        }),
        { status: 500 },
      ),
    );
    await expect(model.doGenerate(options)).rejects.toMatchObject({
      message: 'Generation failed',
      statusCode: 500,
      isRetryable: false,
    });
  });

  it('uploads image inputs as MiniMax character subject references', async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: { image_urls: ['https://cdn.example.com/result.png'] },
          base_resp: { status_code: 0, status_msg: 'success' },
        }),
        { headers: { 'content-type': 'application/json' }, status: 200 },
      ),
    );
    const provider = createMinimaxProvider({
      apiKey: 'sk-test',
      baseURL: 'https://api.minimaxi.com/v1',
      fetch,
    });

    await provider.imageModel('image-01').doGenerate({
      prompt: 'keep both characters',
      n: 1,
      size: undefined,
      aspectRatio: undefined,
      seed: undefined,
      files: [
        { type: 'url', url: 'https://cdn.example.com/character.jpg' },
        { type: 'file', mediaType: 'image/png', data: new Uint8Array([1, 2, 3]) },
      ],
      mask: undefined,
      providerOptions: {},
    });

    const sent = JSON.parse((fetch.mock.calls[0]![1] as RequestInit).body as string);
    expect(sent.subject_reference).toEqual([
      { type: 'character', image_file: 'https://cdn.example.com/character.jpg' },
      { type: 'character', image_file: 'data:image/png;base64,AQID' },
    ]);
  });

  it('parses base64 output from the China endpoint', async () => {
    const image = 'aGVsbG8=';
    const fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ data: { image_base64: [image] }, base_resp: { status_code: 0 } }),
        {
          headers: { 'content-type': 'application/json' },
          status: 200,
        },
      ),
    );
    const provider = createMinimaxProvider({
      apiKey: 'sk-test',
      baseURL: 'https://api.minimaxi.com/v1',
      fetch,
    });

    const result = await provider.imageModel('image-01-live').doGenerate({
      prompt: 'a watercolor garden',
      n: 1,
      size: undefined,
      aspectRatio: '1:1',
      seed: undefined,
      files: undefined,
      mask: undefined,
      providerOptions: { minimax: { response_format: 'base64' } },
    });

    expect(fetch).toHaveBeenCalledWith(
      'https://api.minimaxi.com/v1/image_generation',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(result.images).toEqual([image]);
  });

  it('posts multipart FormData to /images/edits for MiniMax-H3-Image editing', async () => {
    const url = 'https://example.com/edited.jpg';
    const b64 = 'aGVsbG8=';
    const fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [{ url }, { b64_json: b64 }],
          usage: { input_tokens: 4, output_tokens: 6, total_tokens: 10 },
        }),
        { headers: { 'content-type': 'application/json' }, status: 200 },
      ),
    );
    const model = createMinimaxProvider({
      apiKey: 'sk-test',
      baseURL: 'https://api.minimaxi.com/v1',
      fetch,
    }).imageModel('MiniMax-H3-Image');

    const result = await model.doGenerate({
      prompt: 'Add a sunset sky',
      n: 2,
      size: '2048x2048',
      aspectRatio: undefined,
      seed: undefined,
      files: [{ type: 'file', mediaType: 'image/png', data: new Uint8Array([1, 2, 3]) }],
      mask: undefined,
      providerOptions: {
        minimax: {
          aigc_watermark: false,
          disable_prompt_enhanced: true,
        },
      },
    });

    expect(fetch).toHaveBeenCalledWith(
      'https://api.minimax.cn/v1/images/edits',
      expect.objectContaining({ method: 'POST' }),
    );
    const body = (fetch.mock.calls[0]![1] as RequestInit).body;
    expect(body).toBeInstanceOf(FormData);
    const formData = body as FormData;
    expect(formData.get('model')).toBe('MiniMax-H3-Image');
    expect(formData.get('prompt')).toBe('Add a sunset sky');
    expect(formData.get('n')).toBe('2');
    expect(formData.get('size')).toBe('2048x2048');
    expect(formData.get('aigc_watermark')).toBe('false');
    expect(formData.get('disable_prompt_enhanced')).toBe('true');
    expect(formData.get('image')).toBeInstanceOf(Blob);
    expect(result.images).toEqual([url, b64]);
    expect(result.usage).toEqual({ inputTokens: 4, outputTokens: 6, totalTokens: 10 });
  });
});
