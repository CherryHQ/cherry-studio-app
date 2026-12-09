import { createGoogleGenerativeAI } from '@ai-sdk/google';
import type { ImageModelV3CallOptions } from '@ai-sdk/provider';
import { describe, expect, it } from 'vitest';

import { captureWithFetch, runWithResponse } from '../custom/__tests__/boundary/captureRequest';

const options: ImageModelV3CallOptions = {
  aspectRatio: undefined,
  files: undefined,
  mask: undefined,
  n: 1,
  prompt: 'a cat',
  providerOptions: {},
  seed: undefined,
  size: undefined,
};

// Guards the model-path and image-routing behavior retained by the Google SDK patch.
describe('patched Google image routing', () => {
  it.each([
    ['imagen-4.0-generate-001', 'models/imagen-4.0-generate-001:predict'],
    ['models/imagen-4.0-generate-001', 'models/imagen-4.0-generate-001:predict'],
    ['google/imagen-4.0-generate-001', 'models/google/imagen-4.0-generate-001:predict'],
    ['gemini-2.5-flash-image', 'models/gemini-2.5-flash-image:generateContent'],
    ['models/gemini-2.5-flash-image', 'models/gemini-2.5-flash-image:generateContent'],
    ['google/gemini-2.5-flash-image', 'models/google/gemini-2.5-flash-image:generateContent'],
    ['nano-banana-2', 'models/nano-banana-2:generateContent'],
  ])('routes %s to the expected image endpoint', async (modelId, path) => {
    const request = await captureWithFetch((fetch) =>
      createGoogleGenerativeAI({
        apiKey: 'test-key',
        baseURL: 'https://google.example.com/v1beta',
        fetch,
      })
        .image(modelId)
        .doGenerate(options),
    );

    expect(request.url).toBe(`https://google.example.com/v1beta/${path}`);
    expect(request.method).toBe('POST');
    expect(request.body).toMatchObject(
      path.endsWith(':predict')
        ? { instances: [{ prompt: 'a cat' }] }
        : { generationConfig: { responseModalities: ['IMAGE'] } },
    );
  });

  it('returns Gemini HTTP image files alongside inline images', async () => {
    const imageUrl = 'https://images.example.com/painting.webp';
    const result = await runWithResponse(
      {
        candidates: [
          {
            content: {
              parts: [
                { inlineData: { mimeType: 'image/png', data: 'AQID' } },
                { fileData: { mimeType: 'image/webp', fileUri: imageUrl } },
                { fileData: { mimeType: 'image/png', fileUri: 'gs://bucket/image.png' } },
                { fileData: { mimeType: 'audio/mpeg', fileUri: 'https://example.com/audio.mp3' } },
              ],
              role: 'model',
            },
            finishReason: 'STOP',
          },
        ],
      },
      (fetch) =>
        createGoogleGenerativeAI({ apiKey: 'test-key', fetch })
          .image('gemini-2.5-flash-image')
          .doGenerate(options),
    );
    expect(result.images).toEqual(['AQID', imageUrl]);
  });

  it('forwards Nano Banana 3 8K, background, and SVG_LAYERING options', async () => {
    const request = await captureWithFetch((fetch) =>
      createGoogleGenerativeAI({ apiKey: 'test-key', fetch })
        .image('gemini-nano-banana-3')
        .doGenerate({
          ...options,
          providerOptions: {
            google: {
              imageConfig: {
                imageSize: '8K',
                background: 'TRANSPARENT',
                task: 'SVG_LAYERING',
              },
            },
          },
        }),
    );

    expect(request.body).toMatchObject({
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: {
          imageSize: '8K',
          background: 'TRANSPARENT',
          task: 'SVG_LAYERING',
        },
      },
    });
  });

  it('omits prompt text and strips aspectRatio for Nano Banana 3 UPSCALE', async () => {
    const request = await captureWithFetch((fetch) =>
      createGoogleGenerativeAI({ apiKey: 'test-key', fetch })
        .image('gemini-nano-banana-3')
        .doGenerate({
          ...options,
          aspectRatio: '16:9',
          files: [{ type: 'file', mediaType: 'image/png', data: 'BASE' }],
          providerOptions: {
            google: {
              imageConfig: {
                aspectRatio: '16:9',
                imageSize: '8K',
                task: 'UPSCALE',
              },
            },
          },
        }),
    );

    expect(request.body).toMatchObject({
      contents: [
        {
          role: 'user',
          parts: [{ inlineData: { mimeType: 'image/png', data: 'BASE' } }],
        },
      ],
      generationConfig: {
        responseModalities: ['IMAGE'],
        imageConfig: {
          imageSize: '8K',
          task: 'UPSCALE',
        },
      },
    });
    expect(
      (request.body as { generationConfig: { imageConfig: Record<string, unknown> } })
        .generationConfig.imageConfig,
    ).not.toHaveProperty('aspectRatio');
  });

  it('tags BASE_IMAGE and MASK imageMetadata for Nano Banana 3 hard-mask edits', async () => {
    const request = await captureWithFetch((fetch) =>
      createGoogleGenerativeAI({ apiKey: 'test-key', fetch })
        .image('gemini-nano-banana-3')
        .doGenerate({
          ...options,
          prompt: 'replace sky',
          files: [{ type: 'file', mediaType: 'image/png', data: 'BASE' }],
          mask: { type: 'file', mediaType: 'image/png', data: 'MASK' },
        }),
    );

    expect(request.body).toMatchObject({
      contents: [
        {
          role: 'user',
          parts: [
            { text: 'replace sky' },
            {
              inlineData: { mimeType: 'image/png', data: 'BASE' },
              imageMetadata: { referenceType: 'BASE_IMAGE' },
            },
            {
              inlineData: { mimeType: 'image/png', data: 'MASK' },
              imageMetadata: { referenceType: 'MASK' },
            },
          ],
        },
      ],
    });
  });

  it('rejects a mask without a base image on Nano Banana 3 and still rejects masks on older Gemini models', async () => {
    const provider = createGoogleGenerativeAI({ apiKey: 'test-key' });

    await expect(
      provider
        .image('gemini-nano-banana-3')
        .doGenerate({ ...options, mask: { type: 'file', mediaType: 'image/png', data: 'MASK' } }),
    ).rejects.toThrow('Nano Banana 3 mask-based image editing requires a base image file.');

    await expect(
      provider.image('gemini-2.5-flash-image').doGenerate({
        ...options,
        files: [{ type: 'file', mediaType: 'image/png', data: 'BASE' }],
        mask: { type: 'file', mediaType: 'image/png', data: 'MASK' },
      }),
    ).rejects.toThrow('Gemini image models do not support mask-based image editing.');
  });
});
