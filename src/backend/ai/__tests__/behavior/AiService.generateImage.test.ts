import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { APICallError, type ImageModelV3CallOptions, type ProviderV3 } from '@ai-sdk/provider';
import { ProviderExtension, extensionRegistry } from '@cherrystudio/ai-core/provider';
import { createCherryIn } from '@cherrystudio/ai-sdk-provider';
import { ENDPOINT_TYPE, MODEL_CAPABILITY } from '@cherrystudio/provider-registry';
import { MockImageModelV3, MockProviderV3 } from 'ai/test';
import * as Crypto from 'expo-crypto';

import { AiService } from '@/backend/ai/AiService';
import { downloadGeneratedImage } from '@/backend/ai/generation/downloadGeneratedImage';
import * as providerConfig from '@/backend/ai/generation/providerConfig';
import type { RecordAiInvocationInput } from '@/backend/data/services/AiUsageRecordService';
import { AiRequestError } from '@/shared/contracts/aiFailure';

import { createImageGenerationModel } from '../../../../../packages/ai-runtime/src/provider/custom/imageGenerationModel';
import { createModelscopeTransport } from '../../../../../packages/ai-runtime/src/provider/custom/modelscope/modelscopeTransport';
import { projectContractValue, projectImageCall } from '../_harness/contracts';
import { installMockProvider } from '../_harness/mockProvider';
import { createContractFixture } from '../_harness/services';

jest.mock('expo/fetch', () => ({
  fetch: jest.fn(),
}));

const PNG_BASE64 = 'iVBORw0KGgo=';
const nativeFetch = jest.requireMock<{ fetch: jest.MockedFunction<typeof globalThis.fetch> }>(
  'expo/fetch',
).fetch;

describe('AiService.generateImage AI SDK contract', () => {
  let restoreProvider: (() => void) | undefined;

  beforeEach(() => {
    nativeFetch
      .mockReset()
      .mockRejectedValue(new Error('Unexpected expo.fetch call in AI SDK contract test'));
    jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Unexpected fetch call in AI SDK contract test'));
    jest.spyOn(Crypto, 'randomUUID').mockReturnValue('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  });

  afterEach(() => {
    restoreProvider?.();
    restoreProvider = undefined;
    jest.restoreAllMocks();
  });

  test.each([
    {
      id: 'vertex',
      modelId: 'publishers/google/models/gemini-2-5-flash-image',
      wireModelId: 'gemini-2.5-flash-image',
      location: 'global',
      serviceUrl: 'https://aiplatform.googleapis.com/v1',
      action: 'generateContent',
      mode: 'edit',
    },
    {
      id: 'vertexai',
      modelId: 'imagen-4.0-generate-001',
      wireModelId: 'imagen-4.0-generate-001',
      location: 'us-central1',
      serviceUrl: 'https://relay.example.com/vertex/v1beta1',
      baseUrl: 'https://relay.example.com/vertex/v1beta1/projects/project-id/locations/us-central1',
      action: 'predict',
      mode: 'generate',
    },
  ] as const)('generates $modelId through the Vertex project under $id', async (scenario) => {
    const endpoint = ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT;
    const fixture = createContractFixture({
      modelId: scenario.modelId,
      providerOverrides: {
        id: scenario.id,
        authType: 'iam-gcp',
        defaultChatEndpoint: endpoint,
        endpointConfigs: {
          [endpoint]: { baseUrl: 'baseUrl' in scenario ? scenario.baseUrl : undefined },
        },
        settings: { extraHeaders: { 'X-Provider': 'vertex-custom', 'X-Goog-Api-Key': 'stale' } },
      },
    });
    const privateKey = '-----BEGIN PRIVATE KEY-----\nMIIabc\n-----END PRIVATE KEY-----';
    jest.mocked(fixture.services.provider.getAuthConfig).mockResolvedValue({
      type: 'iam-gcp',
      project: ' project-id ',
      location: scenario.location,
      credentials: { client_email: 'svc@example.com', private_key: privateKey },
    });
    const isGemini = scenario.action === 'generateContent';
    const fetch = isGemini ? nativeFetch : jest.mocked(globalThis.fetch);
    fetch.mockImplementation(async () =>
      Response.json(
        isGemini
          ? {
              candidates: [
                {
                  content: {
                    parts: [{ inlineData: { mimeType: 'image/png', data: PNG_BASE64 } }],
                    role: 'model',
                  },
                  finishReason: 'STOP',
                },
              ],
            }
          : { predictions: [{ bytesBase64Encoded: PNG_BASE64, mimeType: 'image/png' }] },
      ),
    );
    const signal = new AbortController().signal;
    await expect(
      new AiService(fixture.services).generateImage({
        mode: scenario.mode,
        inputImages: isGemini ? [`data:image/png;base64,${PNG_BASE64}`] : [],
        paramValues: {
          aspectRatio: '16:9',
          ...(isGemini && { imageResolution: '2K', numImages: 2 }),
        },
        prompt: 'A cherry tree.',
        uniqueModelId: fixture.model.id,
        requestOptions: {
          signal,
          headers: { Authorization: 'Bearer stale', 'X-Api-Key': 'stale' },
        },
      }),
    ).resolves.toMatchObject({
      images: Array.from({ length: isGemini ? 2 : 1 }, () => ({
        base64: PNG_BASE64,
        mediaType: 'image/png',
      })),
    });

    expect(fixture.services.vertexAuth.getAccessToken).toHaveBeenCalledWith(
      {
        providerId: scenario.id,
        projectId: 'project-id',
        serviceAccount: { clientEmail: 'svc@example.com', privateKey },
      },
      signal,
    );
    expect(fixture.spies.resolveApiKey).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(isGemini ? 2 : 1);
    const [url, request] = fetch.mock.calls[0]!;
    expect(url).toBe(
      `${scenario.serviceUrl}/projects/project-id/locations/${scenario.location}/publishers/google/models/${scenario.wireModelId}:${scenario.action}`,
    );
    const headers = new Headers(request?.headers);
    expect(headers.get('authorization')).toBe('Bearer vertex-token');
    expect(headers.get('x-provider')).toBe('vertex-custom');
    expect(headers.has('x-goog-api-key')).toBe(false);
    expect(headers.has('x-api-key')).toBe(false);
    expect(request?.redirect).toBe('error');
    expect(JSON.parse(request?.body as string)).toMatchObject(
      isGemini
        ? {
            contents: [
              {
                parts: expect.arrayContaining([
                  { inlineData: { mimeType: 'image/png', data: PNG_BASE64 } },
                ]),
              },
            ],
            generationConfig: {
              responseModalities: ['IMAGE'],
              imageConfig: { aspectRatio: '16:9', imageSize: '2K' },
            },
          }
        : {
            instances: [{ prompt: 'A cherry tree.' }],
            parameters: { aspectRatio: '16:9', sampleCount: 1 },
          },
    );
  });

  test.each([
    ['cherryin', 'cherryin', 'gemini-nano-banana-2.1'],
    ['new-api', 'newapi', 'nano-banana-2'],
  ])(
    'uses the configured %s Gemini image endpoint and passes image options',
    async (id, adapterFamily, modelId) => {
      restoreProvider = installProviderFactory('google', createGoogleGenerativeAI);
      const endpoint = ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT;
      const fixture = createContractFixture({
        modelId,
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
        modelOverrides: { endpointTypes: [endpoint] },
        providerOverrides: {
          id,
          endpointConfigs: {
            [endpoint]: { adapterFamily, baseUrl: 'https://relay.example.com/gemini/v1beta' },
          },
          settings: { extraHeaders: { 'X-Provider': 'custom' } },
        },
      });
      const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        Response.json({
          candidates: [
            {
              content: {
                parts: [{ inlineData: { mimeType: 'image/png', data: PNG_BASE64 } }],
                role: 'model',
              },
              finishReason: 'STOP',
            },
          ],
        }),
      );

      await expect(
        new AiService(fixture.services).generateImage({
          mode: 'generate',
          paramValues: { aspectRatio: '16:9', imageResolution: '2K', size: '0x1024' },
          prompt: 'A cherry tree.',
          uniqueModelId: fixture.model.id,
        }),
      ).resolves.toMatchObject({ images: [{ base64: PNG_BASE64, mediaType: 'image/png' }] });
      const [url, request] = fetch.mock.calls[0];
      expect(url).toBe(`https://relay.example.com/gemini/v1beta/models/${modelId}:generateContent`);
      const headers = new Headers(request?.headers);
      expect(headers.get('x-goog-api-key')).toBe('contract-key');
      expect(headers.get('x-provider')).toBe('custom');
      if (id === 'new-api') expect(headers.get('authorization')).toBe('Bearer contract-key');
      expect(JSON.parse(request?.body as string).generationConfig).toMatchObject({
        responseModalities: ['IMAGE'],
        imageConfig: { aspectRatio: '16:9', imageSize: '2K' },
      });
    },
  );

  test.each([
    ['generate', 'generations', []],
    ['edit', 'edits', [`data:image/png;base64,${PNG_BASE64}`]],
  ] as const)(
    'authenticates same-origin NewAPI image downloads after %s',
    async (mode, path, inputImages) => {
      const endpoint = ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION;
      const origin = 'https://relay.example.com';
      const imageUrl = `${origin}/assets/generated.png?signature=abc`;
      const fixture = createContractFixture({
        modelId: 'gpt-image-1',
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
        modelOverrides: { endpointTypes: [endpoint] },
        providerOverrides: {
          id: 'new-api',
          endpointConfigs: { [endpoint]: { adapterFamily: 'newapi', baseUrl: `${origin}/v1` } },
        },
      });
      const generationFetch = inputImages.length ? nativeFetch : jest.mocked(globalThis.fetch);
      generationFetch.mockResolvedValueOnce(Response.json({ data: [{ url: imageUrl }] }));
      nativeFetch.mockResolvedValueOnce(
        new Response(Uint8Array.from(atob(PNG_BASE64), (byte) => byte.charCodeAt(0))),
      );

      await expect(
        new AiService(fixture.services).generateImage({
          mode,
          inputImages: [...inputImages],
          paramValues: {},
          prompt: 'A cherry tree.',
          uniqueModelId: fixture.model.id,
          apiKeyOverride: 'output-key',
        }),
      ).resolves.toMatchObject({ images: [{ base64: PNG_BASE64, mediaType: 'image/png' }] });

      const generation = new Request(...generationFetch.mock.calls[0]);
      expect(generation.url).toBe(`${origin}/v1/images/${path}`);
      expect(generation.headers.get('authorization')).toBe('Bearer output-key');
      const download = new Request(...nativeFetch.mock.calls.at(-1)!);
      expect(download.url).toBe(imageUrl);
      expect(download.headers.get('authorization')).toBe('Bearer output-key');
    },
  );

  test.each([
    ['newapi', 'gemini', undefined],
    ['newapi', 'gemini', 'Custom gemini-credential'],
    ['newapi', 'openai', 'Custom newapi-credential'],
    ['openai-compatible', 'openai', 'Custom compatible-credential'],
    ['google', 'gemini', undefined],
  ] as const)(
    'scopes %s %s image download credentials to the original origin (override %s)',
    async (adapterFamily, route, authorizationOverride) => {
      if (adapterFamily === 'google') {
        restoreProvider = installProviderFactory('google', createGoogleGenerativeAI);
      } else if (adapterFamily === 'openai-compatible') {
        restoreProvider = installProviderFactory('openai-compatible', createOpenAICompatible);
      }
      const isGemini = route === 'gemini';
      const endpoint = isGemini
        ? ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT
        : ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION;
      const origin = 'https://relay.example.com';
      const imageUrl = `${origin}/assets/generated.png`;
      const cdnUrl = 'https://cdn.example.com/generated.png';
      const returnedUrl = `${origin}/assets/redirected.png`;
      const fixture = createContractFixture({
        modelId: isGemini ? 'gemini-3-pro-image-preview' : 'gpt-image-1',
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
        modelOverrides: { endpointTypes: [endpoint] },
        providerOverrides: {
          endpointConfigs: {
            [endpoint]: { adapterFamily, baseUrl: `${origin}/${isGemini ? 'v1beta' : 'v1'}` },
          },
          settings: authorizationOverride
            ? { extraHeaders: { authorization: authorizationOverride } }
            : {},
        },
      });
      const generationFetch = jest.mocked(globalThis.fetch);
      generationFetch.mockResolvedValueOnce(
        isGemini ? geminiFileResponse(imageUrl) : Response.json({ data: [{ url: imageUrl }] }),
      );
      nativeFetch
        .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: cdnUrl } }))
        .mockResolvedValueOnce(
          new Response(null, { status: 302, headers: { location: returnedUrl } }),
        )
        .mockResolvedValueOnce(
          new Response(Uint8Array.from(atob(PNG_BASE64), (byte) => byte.charCodeAt(0))),
        );

      await expect(
        new AiService(fixture.services).generateImage({
          mode: 'generate',
          paramValues: {},
          prompt: 'A cherry tree.',
          uniqueModelId: fixture.model.id,
          apiKeyOverride: 'output-key',
        }),
      ).resolves.toMatchObject({ images: [{ base64: PNG_BASE64, mediaType: 'image/png' }] });

      const generation = new Request(...generationFetch.mock.calls[0]);
      const downloads = nativeFetch.mock.calls.map(([input, init]) => new Request(input, init));
      expect(downloads.map(({ url }) => url)).toEqual([imageUrl, cdnUrl, returnedUrl]);
      const authorization =
        adapterFamily === 'google' ? null : (authorizationOverride ?? 'Bearer output-key');
      expect(generation.headers.get('authorization')).toBe(authorization);
      expect(generation.headers.get('x-goog-api-key')).toBe(isGemini ? 'output-key' : null);
      expect(downloads.map(({ headers }) => headers.get('authorization'))).toEqual([
        authorization,
        null,
        null,
      ]);
      expect(downloads.map(({ headers }) => headers.get('x-goog-api-key'))).toEqual([
        adapterFamily === 'newapi' && isGemini ? 'output-key' : null,
        null,
        null,
      ]);
    },
  );

  test('downloads a public image without credentials when the serving base URL is invalid', async () => {
    const imageUrl = new URL('https://cdn.example.com/image.png');
    const data = Uint8Array.from(atob(PNG_BASE64), (byte) => byte.charCodeAt(0));
    nativeFetch.mockResolvedValueOnce(new Response(data));

    await expect(
      downloadGeneratedImage(imageUrl, {
        baseURL: 'https://[',
        headers: { Authorization: 'Bearer output-key' },
      }),
    ).resolves.toEqual({ data, mediaType: 'image/png' });
    expect(new Request(...nativeFetch.mock.calls[0]).headers.get('authorization')).toBeNull();
  });

  test('discards a generated image when the redirect location is invalid', async () => {
    const imageUrl = new URL('https://relay.example.com/image.png');
    nativeFetch.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: 'https://[' } }),
    );

    await expect(
      downloadGeneratedImage(imageUrl, { baseURL: imageUrl.origin }),
    ).resolves.toBeNull();
    expect(nativeFetch).toHaveBeenCalledTimes(1);
  });

  test('uses the serving key for same-origin output downloads and strips it on cross-origin redirects', async () => {
    const fixture = imageFixture();
    const providerUrl = 'https://contract.invalid/assets/generated.png?signature=abc';
    const cdnUrl = 'https://cdn.example.com/generated.png?signature=xyz';
    nativeFetch
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: cdnUrl } }))
      .mockResolvedValueOnce(
        new Response(Uint8Array.from(atob(PNG_BASE64), (byte) => byte.charCodeAt(0))),
      );
    restoreProvider = installMockProvider({
      image: new MockImageModelV3({
        modelId: fixture.model.modelId,
        doGenerate: async () => ({ ...imageResult(1), images: [providerUrl] }),
      }),
    });

    await expect(
      new AiService(fixture.services).generateImage({
        mode: 'generate',
        paramValues: {},
        prompt: 'A cherry tree.',
        uniqueModelId: fixture.model.id,
        apiKeyOverride: 'output-key',
      }),
    ).resolves.toMatchObject({ images: [{ base64: PNG_BASE64, mediaType: 'image/png' }] });
    const urls = nativeFetch.mock.calls.map(([input]) => new Request(input).url);
    expect(urls).toEqual([providerUrl, cdnUrl]);
    const headers = nativeFetch.mock.calls.map(([input, init]) => new Request(input, init).headers);
    expect(headers[0].get('authorization')).toBe('Bearer output-key');
    expect(headers[1].get('authorization')).toBeNull();
    expect(nativeFetch.mock.calls[0][1]).toMatchObject({ credentials: 'omit', redirect: 'manual' });
    expect(fixture.spies.resolveApiKey).toHaveBeenCalledTimes(1);
  });

  test('preserves the abort reason when a provider output is being downloaded', async () => {
    const fixture = imageFixture();
    const controller = new AbortController();
    const reason = new Error('Cancelled during download');
    nativeFetch.mockImplementationOnce(async () => {
      controller.abort(reason);
      throw reason;
    });
    restoreProvider = installMockProvider({
      image: new MockImageModelV3({
        modelId: fixture.model.modelId,
        doGenerate: async () => ({
          ...imageResult(1),
          images: ['https://cdn.example.com/generated.png', PNG_BASE64],
        }),
      }),
    });
    await expect(
      new AiService(fixture.services).generateImage({
        mode: 'generate',
        paramValues: {},
        prompt: 'A cherry tree.',
        requestOptions: { signal: controller.signal },
        uniqueModelId: fixture.model.id,
      }),
    ).rejects.toBe(reason);
    const [input, init] = nativeFetch.mock.calls[0];
    expect(new Request(input, init).headers.get('authorization')).toBeNull();
  });

  test('cancels an in-flight AiHubMix Gemini download through its configured primary proxy', async () => {
    const origin = 'http://127.0.0.1:4242';
    const imageUrl = `${origin}/assets/generated.png`;
    const endpoint = ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT;
    const fixture = createContractFixture({
      modelId: 'gemini-3-pro-image-preview',
      capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
      modelOverrides: { endpointTypes: [endpoint] },
      providerOverrides: {
        presetProviderId: 'aihubmix',
        endpointConfigs: {
          [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: {
            adapterFamily: 'aihubmix',
            baseUrl: `${origin}/relay/v1`,
          },
          [endpoint]: { adapterFamily: 'aihubmix', baseUrl: 'https://aihubmix.com/gemini/v1beta' },
        },
      },
    });
    const generationFetch = jest.mocked(globalThis.fetch);
    generationFetch.mockResolvedValueOnce(geminiFileResponse(imageUrl));
    const controller = new AbortController();
    const reason = new Error('Cancelled AiHubMix download');
    const downloadStarted = Promise.withResolvers<void>();
    nativeFetch.mockImplementationOnce((input, init) => {
      const request = new Request(input, init);
      downloadStarted.resolve();
      return new Promise<Response>((_resolve, reject) => {
        request.signal.addEventListener('abort', () => reject(request.signal.reason), {
          once: true,
        });
      });
    });

    const result = new AiService(fixture.services).generateImage({
      mode: 'generate',
      paramValues: {},
      prompt: 'A cherry tree.',
      requestOptions: { signal: controller.signal },
      uniqueModelId: fixture.model.id,
    });
    await expect(Promise.race([downloadStarted.promise, result])).resolves.toBeUndefined();
    try {
      expect(generationFetch.mock.calls.map(([url]) => url)).toEqual([
        `${origin}/relay/gemini/v1beta/models/${fixture.model.modelId}:generateContent`,
      ]);
      const download = new Request(...nativeFetch.mock.calls[0]);
      expect(download.url).toBe(imageUrl);
      expect(download.headers.get('authorization')).toBeNull();
      expect(download.headers.get('x-goog-api-key')).toBeNull();
    } finally {
      controller.abort(reason);
      await expect(result).rejects.toBe(reason);
    }
  });

  test('downloads static SVG output and discards invalid image bodies', async () => {
    const fixture = imageFixture();
    const urls = ['https://cdn.example.com/image.svg', 'https://cdn.example.com/error.svg'];
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="3"/></svg>';
    const headers = { 'content-type': 'image/svg+xml; charset=utf-8' };
    nativeFetch
      .mockResolvedValueOnce(new Response(svg, { headers }))
      .mockResolvedValueOnce(new Response('<html>Expired</html>', { headers }));
    restoreProvider = installMockProvider({
      image: new MockImageModelV3({
        modelId: fixture.model.modelId,
        doGenerate: async () => ({ ...imageResult(1), images: urls }),
      }),
    });

    await expect(
      new AiService(fixture.services).generateImage({
        mode: 'generate',
        paramValues: {},
        prompt: 'A circle.',
        uniqueModelId: fixture.model.id,
      }),
    ).resolves.toMatchObject({ images: [{ base64: btoa(svg), mediaType: 'image/svg+xml' }] });
  });

  test('retains static inline SVG and discards active or invalid SVG', async () => {
    const fixture = imageFixture();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="3"/></svg>';
    const withScript = '<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>';
    const withEvent = '<svg xmlns="http://www.w3.org/2000/svg" onload=""/>';
    restoreProvider = installMockProvider({
      image: new MockImageModelV3({
        modelId: fixture.model.modelId,
        doGenerate: async () => ({
          ...imageResult(1),
          images: [
            `data:image/svg+xml;base64,${btoa(svg)}`,
            `data:image/svg+xml;base64,${btoa(withScript)}`,
            `data:IMAGE/SVG+XML;base64,${btoa(withEvent)}`,
            'data:image/svg+xml;base64,%%%%',
          ],
        }),
      }),
    });

    await expect(
      new AiService(fixture.services).generateImage({
        mode: 'generate',
        paramValues: {},
        prompt: 'A circle.',
        uniqueModelId: fixture.model.id,
      }),
    ).resolves.toMatchObject({ images: [{ base64: btoa(svg), mediaType: 'image/svg+xml' }] });
  });

  test('maps generation parameters into the image model call and records usage', async () => {
    const fixture = imageFixture();
    const doGenerate = jest.fn(async (_options: ImageModelV3CallOptions) => imageResult());
    const imageModel = new MockImageModelV3({
      doGenerate,
      maxImagesPerCall: 4,
      modelId: fixture.model.modelId,
      provider: 'contract-provider',
    });
    restoreProvider = installMockProvider({ image: imageModel });

    const result = await new AiService(fixture.services).generateImage({
      mode: 'generate',
      paramValues: {
        background: 'transparent',
        numImages: 2,
        quality: 'high',
        seed: 42,
        size: '1024x1024',
      },
      prompt: 'Draw two cherries.',
      requestOptions: { headers: { 'X-Contract': 'image' } },
      uniqueModelId: fixture.model.id,
    });

    expect(projectImageCall(doGenerate.mock.calls[0][0])).toMatchSnapshot('generation call');
    expect(projectContractValue(result)).toMatchSnapshot('generation result');
    expect(fixture.spies.recordInvocation).toHaveBeenCalledWith(
      expect.objectContaining({
        imageCount: 2,
        modality: 'image',
        usage: { inputTokens: 3, outputTokens: 5, totalTokens: 8 },
      }),
    );
  });

  test.each([
    ['1536×1024', '1536x1024'],
    ['1536*1024', '1536x1024'],
    [' 1536X1024 ', '1536x1024'],
    [' 01536 x 01024 ', '1536x1024'],
    ['0x1024', undefined],
    ['1024x-1', undefined],
    ['9007199254740992x1024', undefined],
    ['   ', undefined],
    ['auto', undefined],
    [' 1K ', '1K'],
    ['2K', '2K'],
    ['4K', '4K'],
  ])('normalizes image request size %j to %j', async (size, expectedSize) => {
    const fixture = imageFixture();
    const doGenerate = jest.fn(async (_options: ImageModelV3CallOptions) => imageResult(1));
    restoreProvider = installMockProvider({
      image: new MockImageModelV3({ modelId: fixture.model.modelId, doGenerate }),
    });

    await new AiService(fixture.services).generateImage({
      mode: 'generate',
      paramValues: { size },
      prompt: 'A cherry tree.',
      uniqueModelId: fixture.model.id,
    });

    expect(doGenerate.mock.calls[0][0].size).toBe(expectedSize);
  });

  test.each([
    ['MiniMax-H3-Image', 'api.minimax.io'],
    ['MiniMax-H3-Image-Highspeed', 'api.minimax.cn'],
  ])('uses the H3 generation protocol for %s on %s', async (modelId, host) => {
    const fixture = createContractFixture({
      capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
      modelId,
      modelOverrides: { endpointTypes: [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION] },
      providerOverrides: {
        id: host === 'api.minimax.cn' ? 'minimax' : 'minimax-global',
        presetProviderId: 'minimax',
        endpointConfigs: {
          [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: {
            adapterFamily: 'openai-compatible',
            baseUrl:
              host === 'api.minimax.cn'
                ? 'https://api.minimaxi.com/v1/'
                : 'https://api.minimax.io/v1/',
          },
        },
      },
    });
    const fetch = jest.spyOn(globalThis, 'fetch');
    const useBase64 = host === 'api.minimax.cn';
    const imageUrl = 'https://cdn.example.com/generated.png';
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2B8AAAAASUVORK5CYII=';
    fetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [
            useBase64 ? { b64_json: png } : { url: imageUrl },
            { error: { code: '1027', message: 'Image withheld' } },
          ],
          usage: { input_tokens: 1, output_tokens: 2, total_tokens: 3 },
        }),
        { status: 200 },
      ),
    );
    if (!useBase64) {
      fetch.mockResolvedValueOnce(
        new Response(
          Uint8Array.from(atob(png), (c) => c.charCodeAt(0)),
          {
            headers: { 'Content-Type': 'image/png' },
          },
        ),
      );
    }
    const request = {
      mode: 'generate' as const,
      uniqueModelId: fixture.model.id,
      prompt: 'Paint a cherry tree.',
      requestOptions: { maxRetries: 2 },
      paramValues: {
        numImages: 2,
        size: '1024x1024',
        aspectRatio: '1:1',
        ...(useBase64 && { outputFormat: 'base64' }),
        addWatermark: false,
        promptEnhancement: true,
      },
    };
    const service = new AiService(fixture.services);
    await expect(service.generateImage(request)).resolves.toMatchObject({
      images: [{ base64: png, mediaType: 'image/png' }],
    });
    expect(fetch.mock.calls[0][0]).toBe(`https://${host}/v1/images/generations`);
    expect(JSON.parse(fetch.mock.calls[0][1]!.body as string)).toEqual({
      model: modelId,
      prompt: request.prompt,
      n: 2,
      size: '1024x1024',
      ...(useBase64 && { response_format: 'b64_json' }),
      disable_prompt_enhanced: false,
      ...(host === 'api.minimax.cn' && { aigc_watermark: false }),
    });
    if (!useBase64) expect(fetch.mock.calls[1][0]).toBe(imageUrl);
    fetch.mockClear().mockRejectedValue(new TypeError('Connection lost'));
    await expect(service.generateImage(request)).rejects.toBeInstanceOf(AiRequestError);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test('uses multipart /images/edits for MiniMax-H3-Image edit requests', async () => {
    const fixture = createContractFixture({
      capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
      modelId: 'MiniMax-H3-Image',
      modelOverrides: {
        endpointTypes: [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION, ENDPOINT_TYPE.OPENAI_IMAGE_EDIT],
      },
      providerOverrides: {
        id: 'minimax',
        presetProviderId: 'minimax',
        endpointConfigs: {
          [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: {
            adapterFamily: 'openai-compatible',
            baseUrl: 'https://api.minimaxi.com/v1/',
          },
        },
      },
    });
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2B8AAAAASUVORK5CYII=';
    nativeFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: [{ b64_json: png }] }), {
        headers: { 'content-type': 'application/json' },
        status: 200,
      }),
    );

    await expect(
      new AiService(fixture.services).generateImage({
        mode: 'edit',
        uniqueModelId: fixture.model.id,
        prompt: 'Turn day into night.',
        inputImages: [`data:image/png;base64,${PNG_BASE64}`],
        paramValues: { size: '1024x1024', addWatermark: false },
      }),
    ).resolves.toMatchObject({
      images: [{ base64: png, mediaType: 'image/png' }],
    });
    expect(nativeFetch.mock.calls[0][0]).toBe('https://api.minimax.cn/v1/images/edits');
    const body = nativeFetch.mock.calls[0][1]?.body;
    expect(body).toBeInstanceOf(FormData);
    expect((body as FormData).get('model')).toBe('MiniMax-H3-Image');
    expect((body as FormData).get('prompt')).toBe('Turn day into night.');
    expect((body as FormData).get('size')).toBe('1024x1024');
    expect((body as FormData).get('aigc_watermark')).toBe('false');
    expect((body as FormData).get('image')).toBeInstanceOf(Blob);
  });

  test('routes CherryIN Nano Banana 2.1 on default chat endpoint through Gemini generateContent', async () => {
    restoreProvider = installProviderFactory('cherryin', createCherryIn);
    const fixture = createContractFixture({
      modelId: 'google/gemini-nano-banana-2.1',
      capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
      providerOverrides: {
        id: 'cherryin',
        defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
        endpointConfigs: {
          [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: {
            adapterFamily: 'cherryin',
            baseUrl: 'https://open.cherryin.ai/v1',
          },
          [ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT]: {
            adapterFamily: 'cherryin',
            baseUrl: 'https://open.cherryin.ai/v1beta',
          },
        },
      },
    });
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      Response.json({
        candidates: [
          {
            content: {
              parts: [{ inlineData: { mimeType: 'image/png', data: PNG_BASE64 } }],
              role: 'model',
            },
            finishReason: 'STOP',
          },
        ],
      }),
    );

    await expect(
      new AiService(fixture.services).generateImage({
        mode: 'generate',
        paramValues: { aspectRatio: '16:9', imageResolution: '2K' },
        prompt: 'A red apple on a white table.',
        uniqueModelId: fixture.model.id,
      }),
    ).resolves.toMatchObject({
      images: [{ base64: PNG_BASE64, mediaType: 'image/png' }],
    });
    const [url, request] = fetch.mock.calls[0];
    expect(url).toBe(
      'https://open.cherryin.ai/v1beta/models/google/gemini-nano-banana-2.1:generateContent',
    );
    expect(JSON.parse(request?.body as string).generationConfig).toMatchObject({
      responseModalities: ['IMAGE'],
      imageConfig: { aspectRatio: '16:9', imageSize: '2K' },
    });
  });

  test('routes CherryIN Nano Banana 3 with 8K, background, svg output, and upscale mode', async () => {
    restoreProvider = installProviderFactory('cherryin', createCherryIn);
    const fixture = createContractFixture({
      modelId: 'google/gemini-nano-banana-3',
      capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
      providerOverrides: {
        id: 'cherryin',
        defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
        endpointConfigs: {
          [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: {
            adapterFamily: 'cherryin',
            baseUrl: 'https://open.cherryin.ai/v1',
          },
          [ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT]: {
            adapterFamily: 'cherryin',
            baseUrl: 'https://open.cherryin.ai/v1beta',
          },
        },
      },
    });
    const safeSvg = '<svg xmlns="http://www.w3.org/2000/svg"><circle cx="1" cy="1" r="1"/></svg>';
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      Response.json({
        candidates: [
          {
            content: {
              parts: [
                {
                  inlineData: {
                    mimeType: 'image/png',
                    data: Buffer.from(safeSvg, 'utf8').toString('base64'),
                  },
                },
              ],
              role: 'model',
            },
            finishReason: 'STOP',
          },
        ],
      }),
    );

    await expect(
      new AiService(fixture.services).generateImage({
        mode: 'generate',
        paramValues: { imageResolution: '8K', background: 'transparent', outputFormat: 'svg' },
        prompt: 'Layered badge.',
        uniqueModelId: fixture.model.id,
      }),
    ).resolves.toMatchObject({
      images: [
        { base64: Buffer.from(safeSvg, 'utf8').toString('base64'), mediaType: 'image/svg+xml' },
      ],
    });
    const [url, request] = fetch.mock.calls[0];
    expect(url).toBe(
      'https://open.cherryin.ai/v1beta/models/google/gemini-nano-banana-3:generateContent',
    );
    expect(JSON.parse(request?.body as string).generationConfig).toMatchObject({
      responseModalities: ['TEXT', 'IMAGE'],
      imageConfig: { imageSize: '8K', background: 'TRANSPARENT', task: 'SVG_LAYERING' },
    });

    nativeFetch.mockResolvedValueOnce(
      Response.json({
        candidates: [
          {
            content: {
              parts: [{ inlineData: { mimeType: 'image/png', data: PNG_BASE64 } }],
              role: 'model',
            },
            finishReason: 'STOP',
          },
        ],
      }),
    );

    await new AiService(fixture.services).generateImage({
      inputImages: [`data:image/png;base64,${PNG_BASE64}`],
      mode: 'upscale',
      paramValues: { aspectRatio: '16:9', imageResolution: '8K' },
      prompt: '',
      uniqueModelId: fixture.model.id,
    });
    const upscaleBody = JSON.parse(nativeFetch.mock.calls[0][1]!.body as string);
    expect(upscaleBody.contents).toEqual([
      {
        role: 'user',
        parts: [{ inlineData: { mimeType: 'image/png', data: PNG_BASE64 } }],
      },
    ]);
    expect(upscaleBody.generationConfig).toMatchObject({
      responseModalities: ['IMAGE'],
      imageConfig: { imageSize: '8K', task: 'UPSCALE' },
    });
    expect(upscaleBody.generationConfig.imageConfig).not.toHaveProperty('aspectRatio');
  });

  test('rejects Seedream 5.5 through a saved DMXAPI instance before resolving credentials', async () => {
    const fixture = createContractFixture({
      capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
      modelId: 'ark-private-endpoint',
      modelOverrides: { presetModelId: 'doubao-seedream-5-5' },
      providerOverrides: { id: 'custom-dmxapi', presetProviderId: 'dmxapi' },
    });

    await expect(
      new AiService(fixture.services).generateImage({
        mode: 'generate',
        paramValues: {},
        prompt: 'A cherry tree.',
        uniqueModelId: fixture.model.id,
      }),
    ).rejects.toThrow('Seedream 5.5 is not supported through DMXAPI pending protocol verification');
    expect(fixture.spies.resolveApiKey).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test.each([
    [{ size: '512x512' }, /Seedream 5.5 size must be/],
    [{ size: '1200x800', imageResolution: '1K' }, /use only one size source/i],
    [{ background: 'transparent', outputFormat: 'jpeg' }, /transparent background requires PNG/],
  ] as const)(
    'rejects invalid Seedream 5.5 params %j before sending',
    async (paramValues, error) => {
      const fixture = seedreamFixture('doubao-seedream-5.5-2026-07-31');

      await expect(
        new AiService(fixture.services).generateImage({
          mode: 'generate',
          paramValues,
          prompt: 'A cherry tree.',
          uniqueModelId: fixture.model.id,
        }),
      ).rejects.toThrow(error);
      expect(globalThis.fetch).not.toHaveBeenCalled();
    },
  );

  test.each([
    {
      params: {},
      wire: { size: '1K', background: 'auto', output_format: 'jpeg', watermark: false },
    },
    {
      params: {
        imageResolution: 'custom',
        customSize_width: 1200,
        customSize_height: 800,
        background: 'transparent',
        outputFormat: 'png',
        addWatermark: true,
      },
      wire: { size: '1200x800', background: 'transparent', output_format: 'png', watermark: true },
    },
  ] as const)(
    'sends one Seedream 5.5 Ark request with $wire.size and $wire.output_format',
    async ({ params, wire }) => {
      const fixture = seedreamFixture();
      const fetch = jest
        .mocked(globalThis.fetch)
        .mockImplementation(async () => Response.json({ data: [{ b64_json: PNG_BASE64 }] }));
      const unsupportedParams = {
        webSearch: true,
        stream: true,
        tools: [{ type: 'web_search' }],
      };

      await expect(
        new AiService(fixture.services).generateImage({
          mode: 'generate',
          paramValues: {
            numImages: 6,
            sequentialImageGeneration: 'auto',
            maxImages: 4,
            ...unsupportedParams,
            ...params,
          },
          prompt: 'A cherry tree.',
          uniqueModelId: fixture.model.id,
        }),
      ).resolves.toMatchObject({ images: [{ base64: PNG_BASE64, mediaType: 'image/png' }] });

      // The ByteDance SDK sends one image per HTTP call and has no Ark count field.
      expect(fetch).toHaveBeenCalledTimes(1);
      const [url, init] = fetch.mock.calls[0];
      expect(url).toBe('https://ark.cn-beijing.volces.com/api/v3/images/generations');
      expect(JSON.parse(init!.body as string)).toEqual({
        model: fixture.model.modelId,
        prompt: 'A cherry tree.',
        response_format: 'b64_json',
        ...wire,
      });
    },
  );

  describe.each([
    {
      id: 'custom-ark',
      endpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      adapterFamily: 'openai-compatible',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    },
    {
      id: 'doubao-copy',
      presetProviderId: 'doubao',
      endpoint: ENDPOINT_TYPE.OPENAI_RESPONSES,
      adapterFamily: 'openai',
      baseUrl: 'https://proxy.example.com/ark/v1',
    },
  ])(
    'Ark image requests through $id',
    ({ id, presetProviderId, endpoint, adapterFamily, baseUrl }) => {
      const reference = `data:image/png;base64,${PNG_BASE64}`;
      test.each([
        ['generate', []],
        ['generate', [reference, 'data:image/png;base64,AQID']],
        ['edit', [reference]],
      ] as const)(
        'posts JSON to /images/generations for %s with inputs %j',
        async (mode, inputImages) => {
          const fixture = createContractFixture({
            capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION, MODEL_CAPABILITY.IMAGE_RECOGNITION],
            modelId: 'doubao-seedream-5-5-261028',
            modelOverrides: { endpointTypes: [endpoint] },
            providerOverrides: {
              id,
              presetProviderId,
              defaultChatEndpoint: endpoint,
              endpointConfigs: { [endpoint]: { adapterFamily, baseUrl } },
            },
          });
          const fetch = inputImages.length ? nativeFetch : jest.mocked(globalThis.fetch);
          fetch.mockResolvedValueOnce(
            Response.json({
              data: [
                { base64_json: PNG_BASE64 },
                { base64_json: PNG_BASE64, error: { code: 'OutputImageSensitiveContentDetected' } },
              ],
              usage: { input_tokens: -1, output_tokens: 16384, total_tokens: 16384 },
            }),
          );

          await expect(
            new AiService(fixture.services).generateImage({
              inputImages: [...inputImages],
              mode,
              paramValues: { imageResolution: '2K' },
              prompt: 'A watercolor scene.',
              uniqueModelId: fixture.model.id,
            }),
          ).resolves.toMatchObject({
            images: [{ base64: PNG_BASE64, mediaType: 'image/png' }],
            usage: { outputTokens: 16384, totalTokens: 16384 },
          });
          expect(fixture.spies.recordInvocation).toHaveBeenCalledWith(
            expect.objectContaining({
              imageCount: 1,
              usage: { outputTokens: 16384, totalTokens: 16384 },
            }),
          );
          expect(fetch).toHaveBeenCalledTimes(1);
          const request = new Request(...fetch.mock.calls[0]);
          expect(request.url).toBe(`${baseUrl}/images/generations`);
          expect(request.method).toBe('POST');
          expect(request.headers.get('content-type')).toBe('application/json');
          if (adapterFamily === 'openai') {
            expect(request.headers.get('x-api-key')).toBe('contract-key');
          }
          const body = await request.json();
          expect(body).toMatchObject({
            model: fixture.model.modelId,
            prompt: 'A watercolor scene.',
            size: '2K',
            response_format: 'b64_json',
          });
          if (!inputImages.length) expect(body).not.toHaveProperty('image');
          else expect(body.image).toEqual(inputImages.length === 1 ? reference : inputImages);
        },
      );
    },
  );

  test.each([
    {
      data: [{}],
      message: 'Invalid JSON response',
      code: 'runtime_error',
      retryable: false,
    },
    {
      data: [
        { error: { code: 'OutputImageSensitiveContentDetected' } },
        { error: { code: 'InternalServiceError', message: 'Upstream busy' } },
      ],
      message: 'Upstream busy',
      code: 'InternalServiceError',
      retryable: true,
    },
  ])(
    'reports Ark failure $message without recording any generated images',
    async ({ data, message, code, retryable }) => {
      const fixture = seedreamFixture();
      jest.mocked(globalThis.fetch).mockResolvedValueOnce(Response.json({ data }));
      await expect(
        new AiService(fixture.services).generateImage({
          mode: 'generate',
          paramValues: {},
          prompt: 'A cherry blossom.',
          uniqueModelId: fixture.model.id,
        }),
      ).rejects.toMatchObject({
        name: 'AiRequestError',
        message,
        detail: {
          retryable,
          failure: { source: { code }, context: { stage: 'submit', statusCode: 200 } },
        },
      });
      expect(fixture.spies.recordInvocation).not.toHaveBeenCalled();
    },
  );

  describe('Doubao proxy image downloads', () => {
    const url = 'https://proxy.example.com/ark/images/output.png';
    const imageBytes = Uint8Array.from(atob(PNG_BASE64), (byte) => byte.charCodeAt(0));

    function generate(imageUrl: string, signal?: AbortSignal) {
      const endpoint = ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS;
      const fixture = createContractFixture({
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
        modelId: 'doubao-seedream-5-5-261028',
        modelOverrides: { endpointTypes: [endpoint] },
        providerOverrides: {
          id: 'doubao-copy',
          presetProviderId: 'doubao',
          endpointConfigs: {
            [endpoint]: {
              adapterFamily: 'openai-compatible',
              baseUrl: 'https://proxy.example.com/ark/v1',
            },
          },
        },
      });
      jest.mocked(globalThis.fetch).mockResolvedValueOnce(
        Response.json({
          data: [{ url: imageUrl }],
          usage: { output_tokens: 2048, total_tokens: 2048 },
        }),
      );
      return new AiService(fixture.services).generateImage({
        mode: 'generate',
        paramValues: {},
        prompt: 'A cherry blossom.',
        requestOptions: { signal },
        uniqueModelId: fixture.model.id,
      });
    }

    test.each([
      [url, 'Bearer contract-key'],
      ['https://cdn.example.com/image.png', null],
    ] as const)('only sends auth to the provider origin for %s', async (imageUrl, auth) => {
      nativeFetch.mockResolvedValueOnce(new Response(imageBytes));
      await expect(generate(imageUrl)).resolves.toMatchObject({
        images: [{ base64: PNG_BASE64, mediaType: 'image/png' }],
        usage: { outputTokens: 2048, totalTokens: 2048 },
      });
      expect(nativeFetch).toHaveBeenCalledTimes(1);
      const download = new Request(...nativeFetch.mock.calls[0]);
      expect(download.url).toBe(imageUrl);
      expect(download.headers.get('authorization')).toBe(auth);
    });

    test('classifies HTTP 403 as a non-retryable download failure', async () => {
      nativeFetch.mockResolvedValueOnce(new Response('expired', { status: 403 }));
      await expect(generate(url)).rejects.toMatchObject({
        name: 'AiRequestError',
        message: 'Image download failed: HTTP 403',
        detail: {
          retryable: false,
          failure: {
            source: { code: 'image_download_failed' },
            context: { statusCode: 403, stage: 'download' },
          },
        },
      });
    });

    test('rejects downloads larger than the 30 MiB cap', async () => {
      nativeFetch.mockResolvedValueOnce(
        new Response(imageBytes, {
          headers: { 'content-length': String(30 * 1024 * 1024 + 1) },
        }),
      );
      await expect(generate(url)).rejects.toMatchObject({
        detail: {
          failure: { source: { code: 'image_download_failed' }, context: { stage: 'download' } },
        },
      });
    });

    test('propagates cancellation to the active download', async () => {
      const controller = new AbortController();
      let abortedDuringDownload = false;
      nativeFetch.mockImplementationOnce(async (input, init) => {
        const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
        controller.abort();
        abortedDuringDownload = signal?.aborted === true;
        throw new DOMException('Aborted', 'AbortError');
      });
      await expect(generate(url, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
      expect(abortedDuringDownload).toBe(true);
    });
  });

  test('maps input data URLs into image-edit files without using HTTP', async () => {
    const fixture = imageFixture();
    const doGenerate = jest.fn(async (_options: ImageModelV3CallOptions) => imageResult(1));
    const imageModel = new MockImageModelV3({
      doGenerate,
      modelId: fixture.model.modelId,
      provider: 'contract-provider',
    });
    restoreProvider = installMockProvider({ image: imageModel });

    await new AiService(fixture.services).generateImage({
      inputImages: [`data:image/png;base64,${PNG_BASE64}`],
      mode: 'edit',
      paramValues: {},
      prompt: 'Add a leaf.',
      uniqueModelId: fixture.model.id,
    });

    expect(projectImageCall(doGenerate.mock.calls[0][0])).toMatchSnapshot('image edit call');
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(jest.requireMock('expo/fetch').fetch).not.toHaveBeenCalled();
  });

  test('captures a separate immutable context for each image batch and preserves the serving key', async () => {
    const fixture = imageFixture();
    const records: RecordAiInvocationInput[] = [];
    fixture.services.aiUsageRecord.recordInvocation = jest.fn(async (record) => {
      records.push(record);
    });
    let nextId = 0;
    jest
      .spyOn(Crypto, 'randomUUID')
      .mockImplementation(() => `aaaaaaaa-aaaa-4aaa-8aaa-${String(++nextId).padStart(12, '0')}`);
    const source = { type: 'assistant' as const, id: 'assistant-1', name: 'First', icon: null };
    let releaseFirst!: () => void;
    const firstBatch = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let calls = 0;
    restoreProvider = installMockProvider({
      image: new MockImageModelV3({
        modelId: fixture.model.modelId,
        provider: 'contract-provider',
        maxImagesPerCall: 1,
        doGenerate: async () => {
          if (++calls === 1) {
            source.name = 'Second';
            await firstBatch;
          } else {
            releaseFirst();
          }
          return imageResult(1);
        },
      }),
    });

    const result = await new AiService(fixture.services).generateImage({
      mode: 'generate',
      paramValues: { numImages: 2 },
      prompt: 'Two batches.',
      uniqueModelId: fixture.model.id,
      usageAttribution: { source, messageRef: null },
    });

    expect(result.images).toHaveLength(2);
    expect(records).toHaveLength(2);
    expect(new Set(records.map((record) => record.requestId)).size).toBe(2);
    expect(records.map((record) => record.context.source?.name).sort()).toEqual([
      'First',
      'Second',
    ]);
    expect(records[0].context).not.toBe(records[1].context);
    for (const record of records) {
      expect(record).toMatchObject({
        imageCount: 1,
        usage: { inputTokens: 3, outputTokens: 5, totalTokens: 8 },
        context: {
          providerId: fixture.provider.id,
          modelId: fixture.model.modelId,
          credentialReceipt: expect.objectContaining({ attribution: 'explicit' }),
        },
      });
      expect(Object.isFrozen(record.context)).toBe(true);
      expect(record.context.credentialReceipt).toEqual(records[0].context.credentialReceipt);
    }
    expect(fixture.spies.resolveApiKey).toHaveBeenCalledTimes(1);
  });

  test('recaptures attribution on retry and records only the successful invocation', async () => {
    const fixture = imageFixture();
    const source = { type: 'assistant' as const, id: 'assistant-1', name: 'Initial', icon: null };
    const records: RecordAiInvocationInput[] = [];
    fixture.services.aiUsageRecord.recordInvocation = jest.fn(async (record) => {
      records.push(record);
    });
    let calls = 0;
    restoreProvider = installMockProvider({
      image: new MockImageModelV3({
        modelId: fixture.model.modelId,
        provider: 'contract-provider',
        doGenerate: async () => {
          if (++calls === 1) {
            source.name = 'Retried';
            throw new APICallError({
              message: 'Try again',
              url: 'https://contract.invalid/images',
              requestBodyValues: {},
              statusCode: 503,
              isRetryable: true,
            });
          }
          return imageResult(1);
        },
      }),
    });

    const result = await new AiService(fixture.services).generateImage({
      mode: 'generate',
      paramValues: {},
      prompt: 'Retry once.',
      requestOptions: { maxRetries: 1 },
      uniqueModelId: fixture.model.id,
      usageAttribution: { source, messageRef: null },
    });

    expect(result.images).toHaveLength(1);
    expect(calls).toBe(2);
    expect(records).toHaveLength(1);
    expect(records[0].context.source?.name).toBe('Retried');
    expect(fixture.spies.resolveApiKey).toHaveBeenCalledTimes(1);
  });

  test.each(['capture', 'completion'] as const)(
    'keeps a successful image when the %s observer throws',
    async (phase) => {
      const fixture = imageFixture();
      if (phase === 'capture') {
        Object.defineProperty(fixture.model, 'pricing', {
          get() {
            throw new Error('Cannot capture usage');
          },
        });
      } else {
        fixture.spies.recordInvocation.mockImplementationOnce(() => {
          throw new Error('Cannot record usage');
        });
      }
      restoreProvider = installMockProvider({
        image: new MockImageModelV3({
          modelId: fixture.model.modelId,
          provider: 'contract-provider',
          doGenerate: async () => imageResult(1),
        }),
      });

      await expect(
        new AiService(fixture.services).generateImage({
          mode: 'generate',
          paramValues: {},
          prompt: 'Still return the image.',
          uniqueModelId: fixture.model.id,
        }),
      ).resolves.toMatchObject({ images: [{ base64: PNG_BASE64, mediaType: 'image/png' }] });
    },
  );

  test('projects registry transport routing into the portable image request', async () => {
    const fixture = imageFixture();
    const doGenerate = jest.fn(async (_options: ImageModelV3CallOptions) => imageResult(1));
    const imageModel = new MockImageModelV3({
      doGenerate,
      modelId: fixture.model.modelId,
      provider: 'contract-provider',
    });
    restoreProvider = installMockProvider({ image: imageModel });
    fixture.services.providerRegistry.getImageGenerationSupport = jest.fn(() => ({
      modes: {
        generate: {
          supports: {},
          vendorTransport: { endpoint: '/v1/image/tasks', isSync: false },
        },
      },
    }));

    await new AiService(fixture.services).generateImage({
      mode: 'generate',
      paramValues: {},
      prompt: 'Route this request.',
      uniqueModelId: fixture.model.id,
    });

    expect(fixture.services.providerRegistry.getImageGenerationSupport).toHaveBeenCalledWith(
      fixture.provider.id,
      fixture.model.modelId,
    );
    expect(doGenerate.mock.calls[0][0].providerOptions).toMatchObject({
      [fixture.provider.id]: {
        modelDescriptor: {
          endpoint: '/v1/image/tasks',
          id: fixture.model.modelId,
          isSync: false,
          mode: 'generate',
        },
      },
    });
  });

  test.each([45_000, 0, undefined])(
    'hands custom transport timeout %s to the provider without serializing it',
    async (requestTimeoutMs) => {
      const fixture = createContractFixture({
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
        modelId: 'contract-image',
        modelOverrides: { endpointTypes: [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION] },
        providerOverrides: {
          id: 'modelscope',
          endpointConfigs: {
            [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION]: {
              adapterFamily: 'modelscope',
              baseUrl: 'https://contract.invalid/v1',
            },
          },
        },
      });
      fixture.services.providerRegistry.getImageGenerationSupport = jest.fn(() => ({
        modes: {
          generate: { supports: {}, vendorTransport: { endpoint: '/v1/images/generations' } },
        },
      }));
      const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => ({ task_id: 'task-1' }),
      } as Response);
      const transport = createModelscopeTransport({ apiKey: 'contract-key' });
      const submit = jest.fn(transport.submit.bind(transport));
      const realModel = createImageGenerationModel(fixture.model.modelId, {
        provider: 'modelscope',
        transport: { submit, poll: async () => [] },
      });
      const doGenerate = jest.fn(async (options: ImageModelV3CallOptions) => {
        await realModel.doGenerate(options);
        return imageResult(1);
      });
      const originalResolve = providerConfig.resolveAiSdkServing;
      jest.spyOn(providerConfig, 'resolveAiSdkServing').mockImplementation(async (...args) => {
        const resolved = await originalResolve(...args);
        return { ...resolved, sdkConfig: { ...resolved.sdkConfig, providerId: 'modelscope' } };
      });
      const original = extensionRegistry.get('modelscope');
      extensionRegistry.unregister('modelscope');
      extensionRegistry.register(
        ProviderExtension.create({
          name: 'modelscope',
          supportsImageGeneration: true,
          create: () =>
            new MockProviderV3({
              imageModels: {
                [fixture.model.modelId]: new MockImageModelV3({
                  doGenerate,
                  modelId: fixture.model.modelId,
                  provider: 'modelscope',
                }),
              },
            }),
        }),
      );
      restoreProvider = () => {
        extensionRegistry.unregister('modelscope');
        if (original) extensionRegistry.register(original);
      };

      await new AiService(fixture.services).generateImage({
        mode: 'generate',
        paramValues: { seed: 7 },
        prompt: 'Timeout hand-off.',
        requestTimeoutMs,
        uniqueModelId: fixture.model.id,
      });

      expect(doGenerate).toHaveBeenCalledTimes(1);
      const call = doGenerate.mock.calls[0][0];
      const { providerOptions, ...canonical } = call;
      expect(JSON.stringify(canonical)).not.toContain('requestTimeoutMs');
      expect(Object.keys(providerOptions)).toEqual(['modelscope']);
      if (requestTimeoutMs === undefined) {
        expect(JSON.stringify(providerOptions)).not.toContain('requestTimeoutMs');
      } else {
        expect(providerOptions.modelscope).toHaveProperty('requestTimeoutMs', requestTimeoutMs);
        const { requestTimeoutMs: _timeout, ...remaining } = providerOptions.modelscope;
        expect(JSON.stringify(remaining)).not.toContain('requestTimeoutMs');
      }
      expect(submit).toHaveBeenCalledTimes(1);
      expect(submit.mock.calls[0][0].requestTimeoutMs).toBe(requestTimeoutMs || undefined);
      expect(submit.mock.calls[0][0].providerParams).not.toHaveProperty('requestTimeoutMs');
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const body = JSON.parse(fetchSpy.mock.calls[0][1]!.body as string);
      expect(body).toEqual({ model: fixture.model.modelId, prompt: 'Timeout hand-off.', seed: 7 });
      expect(JSON.stringify(body)).not.toContain('requestTimeoutMs');
    },
  );

  test('does not hand a supplied timeout to a native image model', async () => {
    const fixture = imageFixture();
    const doGenerate = jest.fn(async (_options: ImageModelV3CallOptions) => imageResult(1));
    restoreProvider = installMockProvider({
      image: new MockImageModelV3({
        doGenerate,
        modelId: fixture.model.modelId,
        provider: 'contract-provider',
      }),
    });
    await new AiService(fixture.services).generateImage({
      mode: 'generate',
      paramValues: {},
      prompt: 'Native timeout.',
      requestTimeoutMs: 45_000,
      uniqueModelId: fixture.model.id,
    });
    expect(doGenerate).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(doGenerate.mock.calls[0][0].providerOptions)).not.toContain(
      'requestTimeoutMs',
    );
  });

  test('preserves status and provider facts while redacting image-model failure details', async () => {
    const fixture = imageFixture();
    const modelError = Object.assign(new Error('HTTP 401: contract-key rejected'), {
      statusCode: 401,
      responseBody: 'Invalid api_key=contract-key',
    });
    const imageModel = new MockImageModelV3({
      doGenerate: async () => {
        throw modelError;
      },
      modelId: fixture.model.modelId,
      provider: 'contract-provider',
    });
    restoreProvider = installMockProvider({ image: imageModel });

    const error = await captureRejection(
      new AiService(fixture.services).generateImage({
        mode: 'generate',
        paramValues: {},
        prompt: 'Fail.',
        uniqueModelId: fixture.model.id,
      }),
    );

    expect(error).toBeInstanceOf(AiRequestError);
    expect(error).toMatchObject({
      message: 'HTTP 401: [REDACTED] rejected',
      detail: {
        retryable: false,
        failure: {
          reasonCode: 'auth',
          context: {
            statusCode: 401,
            providerId: fixture.provider.id,
            modelId: fixture.model.modelId,
            responseBody: 'Invalid api_key=[REDACTED]',
          },
        },
      },
    });
    expect(JSON.stringify(error)).not.toContain('contract-key');
  });

  test.each([
    {
      label: 'incidental metadata',
      facts: { responseBody: '{"content_filter_results":{"filtered":false}}' },
      reason: 'unknown',
    },
    { label: 'explicit filter code', facts: { code: 'content_filter' }, reason: 'content_filter' },
    {
      label: 'structured filter finish',
      facts: { finishReason: 'safety' },
      reason: 'content_filter',
    },
    { label: 'forged reason', facts: { reasonCode: 'content_filter' }, reason: 'unknown' },
    {
      label: 'prose request classification',
      facts: { message: 'Quota exhausted' },
      reason: 'quota',
    },
    {
      label: 'explicit source code takes priority over nested data',
      facts: { code: 'invalid_api_key', data: { error: { code: 'content_filter' } } },
      reason: 'auth',
    },
    {
      label: 'invalid nested source code',
      facts: { data: { error: { code: 400, content_filter_results: {} } } },
      reason: 'unknown',
    },
  ])('classifies $label at the image request boundary', async ({ facts, reason }) => {
    const fixture = imageFixture();
    const modelError = Object.assign(new Error('Request failed'), facts);
    restoreProvider = installMockProvider({
      image: new MockImageModelV3({
        modelId: fixture.model.modelId,
        provider: 'contract-provider',
        doGenerate: async () => {
          throw modelError;
        },
      }),
    });
    const error = await captureRejection(
      new AiService(fixture.services).generateImage({
        mode: 'generate',
        paramValues: {},
        prompt: 'Fail.',
        requestOptions: { maxRetries: 0 },
        uniqueModelId: fixture.model.id,
      }),
    );
    expect(error).toBeInstanceOf(AiRequestError);
    expect(error).toMatchObject({
      message: modelError.message,
      detail: {
        retryable: false,
        failure: {
          version: 1,
          reasonCode: reason,
          source: { layer: 'provider' },
          context: { providerId: fixture.provider.id, modelId: fixture.model.modelId },
        },
      },
    });
    if ('responseBody' in facts)
      expect((error as AiRequestError).detail.failure.context?.responseBody).toBe(
        facts.responseBody,
      );
    expect((error as AiRequestError).detail).not.toHaveProperty('reasonCode');
  });

  test.each([
    { code: 'content_policy_violation', reason: 'content_filter' },
    { code: 'content_filter', reason: 'content_filter' },
    { code: 'contentFilter', reason: 'content_filter' },
    { code: 'content_filter_results', reason: 'unknown' },
    { code: undefined, reason: 'unknown' },
  ])('classifies a real APICallError with nested code $code', async ({ code, reason }) => {
    const fixture = imageFixture();
    const data = {
      error: { code, message: 'Request rejected' },
      content_filter_results: { hate: { filtered: false } },
    };
    const modelError = new APICallError({
      message: data.error.message,
      url: 'https://provider.example/v1/images/generations',
      requestBodyValues: {},
      statusCode: 400,
      responseBody: JSON.stringify(data),
      data,
    });
    restoreProvider = installMockProvider({
      image: new MockImageModelV3({
        modelId: fixture.model.modelId,
        provider: 'contract-provider',
        doGenerate: async () => {
          throw modelError;
        },
      }),
    });

    const error = await captureRejection(
      new AiService(fixture.services).generateImage({
        mode: 'generate',
        paramValues: {},
        prompt: 'Fail.',
        requestOptions: { maxRetries: 0 },
        uniqueModelId: fixture.model.id,
      }),
    );

    expect(modelError).not.toHaveProperty('code');
    expect(error).toBeInstanceOf(AiRequestError);
    expect(error).toMatchObject({
      detail: {
        retryable: false,
        failure: {
          reasonCode: reason,
          source: { layer: 'provider', name: 'AI_APICallError', code: code ?? 'runtime_error' },
          context: {
            statusCode: 400,
            providerId: fixture.provider.id,
            modelId: fixture.model.modelId,
            responseBody: JSON.stringify(data),
          },
        },
      },
    });
  });

  test('forwards aborts to the image model and preserves the abort reason', async () => {
    const fixture = imageFixture();
    let notifyStarted!: (options: ImageModelV3CallOptions) => void;
    const started = new Promise<ImageModelV3CallOptions>((resolve) => {
      notifyStarted = resolve;
    });
    const imageModel = new MockImageModelV3({
      doGenerate: async (options) => {
        notifyStarted(options);
        return new Promise((_, reject) => {
          const signal = options.abortSignal;
          if (signal?.aborted) {
            reject(signal.reason);
            return;
          }
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      },
      modelId: fixture.model.modelId,
      provider: 'contract-provider',
    });
    restoreProvider = installMockProvider({ image: imageModel });
    const controller = new AbortController();
    const abortReason = new Error('cancelled image generation');

    const rejection = captureRejection(
      new AiService(fixture.services).generateImage({
        mode: 'generate',
        paramValues: {},
        prompt: 'Wait.',
        requestOptions: { signal: controller.signal },
        uniqueModelId: fixture.model.id,
      }),
    );
    const call = await started;
    controller.abort(abortReason);
    const error = await rejection;

    expect(call.abortSignal).toMatchObject({ aborted: true, reason: abortReason });
    expect(error).toBe(abortReason);
  });

  test('accepts OpenAI-compatible base64_json and skips empty base64 in favor of URLs', async () => {
    restoreProvider = installProviderFactory('openai-compatible', createOpenAICompatible);
    const endpoint = ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION;
    const fixture = createContractFixture({
      modelId: 'custom-image-model',
      capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
      modelOverrides: { endpointTypes: [endpoint] },
      providerOverrides: {
        endpointConfigs: {
          [endpoint]: {
            adapterFamily: 'openai-compatible',
            baseUrl: 'https://relay.example.com/v1',
          },
        },
      },
    });
    jest.mocked(globalThis.fetch).mockResolvedValueOnce(
      Response.json({
        data: [
          { b64_json: '', base64_json: PNG_BASE64 },
          { b64_json: '', base64_json: '', url: 'https://cdn.example.com/image.png' },
        ],
      }),
    );
    nativeFetch.mockResolvedValueOnce(
      new Response(Uint8Array.from(atob(PNG_BASE64), (byte) => byte.charCodeAt(0))),
    );

    await expect(
      new AiService(fixture.services).generateImage({
        mode: 'generate',
        paramValues: {},
        prompt: 'A cherry tree.',
        uniqueModelId: fixture.model.id,
      }),
    ).resolves.toMatchObject({
      images: Array.from({ length: 2 }, () => ({ base64: PNG_BASE64, mediaType: 'image/png' })),
    });
  });

  test.each([
    'https://aihubmix.com/unused-proxy/v1',
    'https://unused-provider.example.com/unused-proxy/v1',
  ])(
    'scopes AiHubMix result auth to the submit endpoint when the configured image endpoint is %s',
    async (imageBaseURL) => {
      const endpoint = ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION;
      const origin = 'https://aihubmix.com';
      const serving = `${origin}/serving-proxy`;
      const contentUrl = `${serving}/ai/v1/images/task_1/content/res_1`;
      const cdnUrl = 'https://cdn.example.com/generated.png';
      const otherProxyUrl = `${origin}/unused-proxy/ai/v1/images/task_1/content/res_2`;
      const fixture = createContractFixture({
        modelId: 'gpt-image-2.6-sunburst',
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
        modelOverrides: { endpointTypes: [endpoint] },
        providerOverrides: {
          id: 'aihubmix',
          presetProviderId: 'aihubmix',
          endpointConfigs: {
            [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: {
              adapterFamily: 'aihubmix',
              baseUrl: `${serving}/v1`,
            },
            [endpoint]: {
              adapterFamily: 'aihubmix',
              baseUrl: imageBaseURL,
            },
          },
        },
      });
      jest.mocked(globalThis.fetch).mockResolvedValueOnce(
        Response.json({
          id: 'task_1',
          object: 'image',
          status: 'completed',
          output: [
            { index: 0, type: 'file', content_url: contentUrl },
            { index: 1, type: 'file', content_url: otherProxyUrl },
          ],
        }),
      );
      nativeFetch.mockImplementation(async (input) => {
        const url = new Request(input).url;
        if (url === contentUrl)
          return new Response(null, { status: 302, headers: { location: cdnUrl } });
        return new Response(Uint8Array.from(atob(PNG_BASE64), (byte) => byte.charCodeAt(0)));
      });

      await expect(
        new AiService(fixture.services).generateImage({
          mode: 'generate',
          paramValues: {},
          prompt: 'A cherry tree.',
          uniqueModelId: fixture.model.id,
          apiKeyOverride: 'aihubmix-secret',
          requestOptions: { headers: { authorization: 'Bearer request-credential' } },
        }),
      ).resolves.toMatchObject({
        images: Array.from({ length: 2 }, () => ({ base64: PNG_BASE64, mediaType: 'image/png' })),
      });

      const submit = new Request(...jest.mocked(globalThis.fetch).mock.calls[0]);
      expect(submit.url).toBe(`${serving}/ai/v1/images/generations`);
      expect(submit.headers.get('authorization')).toBe('Bearer request-credential');
      const downloads = new Map(
        nativeFetch.mock.calls.map(([input, init]) => {
          const request = new Request(input, init);
          return [request.url, request.headers.get('authorization')];
        }),
      );
      expect(downloads).toEqual(
        new Map([
          [contentUrl, submit.headers.get('authorization')],
          [cdnUrl, null],
          [otherProxyUrl, null],
        ]),
      );
    },
  );

  test.each([404, 410])(
    'reports HTTP %d from the actual failing download, with the AiHubMix task ID',
    async (status) => {
      const fixture = createContractFixture({
        modelId: 'gpt-image-2.6-flare',
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
        modelOverrides: { endpointTypes: [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION] },
        providerOverrides: {
          id: 'aihubmix',
          presetProviderId: 'aihubmix',
          endpointConfigs: {
            [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION]: {
              adapterFamily: 'aihubmix',
              baseUrl: 'https://aihubmix.com/v1',
            },
          },
        },
      });
      nativeFetch
        .mockResolvedValueOnce(
          new Response(null, {
            status: 302,
            headers: { location: 'https://cdn.example.com/expired.png?signature=secret' },
          }),
        )
        .mockResolvedValueOnce(new Response(null, { status }));
      jest.mocked(globalThis.fetch).mockResolvedValueOnce(
        Response.json({
          id: 'task_result',
          status: 'completed',
          output: [{ content_url: 'https://aihubmix.com/ai/v1/images/task_result/content/res_1' }],
        }),
      );

      const error = await captureRejection(
        new AiService(fixture.services).generateImage({
          mode: 'generate',
          paramValues: {},
          prompt: 'A cherry tree.',
          uniqueModelId: fixture.model.id,
        }),
      );

      expect(error).toBeInstanceOf(AiRequestError);
      expect(error).toMatchObject({
        message: expect.stringMatching(new RegExp(`download failed.*${status}`, 'i')),
        detail: {
          retryable: false,
          failure: {
            reasonCode: 'network',
            context: {
              statusCode: status,
              stage: 'download',
              requestUrl: 'https://cdn.example.com/expired.png',
              taskId: 'task_result',
              providerId: fixture.provider.id,
              modelId: fixture.model.modelId,
            },
          },
        },
      });
      expect(JSON.stringify(error)).not.toContain('signature=secret');
    },
  );

  test('reports invalid media type when downloaded image body is HTML instead of an image', async () => {
    const fixture = imageFixture();
    nativeFetch.mockResolvedValueOnce(
      new Response('<html>Expired</html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
    );
    restoreProvider = installMockProvider({
      image: new MockImageModelV3({
        modelId: fixture.model.modelId,
        doGenerate: async () => ({
          ...imageResult(1),
          images: ['https://cdn.example.com/expired.png'],
        }),
      }),
    });

    const error = await captureRejection(
      new AiService(fixture.services).generateImage({
        mode: 'generate',
        paramValues: {},
        prompt: 'A cherry tree.',
        uniqueModelId: fixture.model.id,
      }),
    );

    expect(error).toBeInstanceOf(AiRequestError);
    expect(error).toMatchObject({
      message: expect.stringMatching(/not a supported image/i),
      detail: {
        retryable: false,
        failure: {
          reasonCode: 'parse',
        },
      },
    });
  });

  test('reports missing image fields when provider returns an empty images array', async () => {
    const fixture = imageFixture();
    restoreProvider = installMockProvider({
      image: new MockImageModelV3({
        modelId: fixture.model.modelId,
        doGenerate: async () => ({ ...imageResult(0), images: [] }),
      }),
    });

    const error = await captureRejection(
      new AiService(fixture.services).generateImage({
        mode: 'generate',
        paramValues: {},
        prompt: 'A cherry tree.',
        uniqueModelId: fixture.model.id,
      }),
    );

    expect(error).toBeInstanceOf(AiRequestError);
    expect(error).toMatchObject({
      message: expect.stringMatching(/no usable image data/i),
      detail: {
        retryable: false,
        failure: {
          reasonCode: 'parse',
        },
      },
    });
  });

  test('records sanitized requestUrl and protocol in failure diagnostics without leaking credentials', async () => {
    const fixture = imageFixture();
    const modelError = Object.assign(
      new APICallError({
        message:
          'This model does not support the legacy protocol. https://user:pass@aihubmix.com/v1/images/generations?signature=echoed-secret',
        url: 'https://user:pass@aihubmix.com/v1/images/generations?api_key=contract-key&foo=bar#frag',
        requestBodyValues: {},
        statusCode: 400,
        responseBody: '{"error":{"message":"legacy protocol"}}',
      }),
      { protocol: 'openai-images' },
    );
    restoreProvider = installMockProvider({
      image: new MockImageModelV3({
        modelId: fixture.model.modelId,
        doGenerate: async () => {
          throw modelError;
        },
      }),
    });

    const error = await captureRejection(
      new AiService(fixture.services).generateImage({
        mode: 'generate',
        paramValues: {},
        prompt: 'Fail.',
        uniqueModelId: fixture.model.id,
      }),
    );

    expect(error).toBeInstanceOf(AiRequestError);
    expect(error).toMatchObject({
      detail: {
        failure: {
          context: {
            statusCode: 400,
            providerId: fixture.provider.id,
            modelId: fixture.model.modelId,
            requestUrl: 'https://aihubmix.com/v1/images/generations',
            protocol: 'openai-images',
          },
        },
      },
    });
    expect(JSON.stringify(error)).not.toContain('contract-key');
    expect(JSON.stringify(error)).not.toContain('user:pass');
    expect(JSON.stringify(error)).not.toContain('foo=bar');
    expect(JSON.stringify(error)).not.toContain('echoed-secret');
  });

  test('injects UPSCALE task and omits prompt text and aspectRatio for Nano Banana 3 upscale', async () => {
    const endpoint = ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT;
    const fixture = createContractFixture({
      capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
      modelId: 'gemini-nano-banana-3',
      modelOverrides: { endpointTypes: [endpoint] },
      providerOverrides: {
        id: 'google',
        endpointConfigs: {
          [endpoint]: {
            adapterFamily: 'google',
            baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
          },
        },
      },
    });
    restoreProvider = installProviderFactory('google', createGoogleGenerativeAI);
    const fetchSpy = nativeFetch.mockResolvedValueOnce(
      Response.json({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ inlineData: { mimeType: 'image/png', data: PNG_BASE64 } }],
            },
            finishReason: 'STOP',
          },
        ],
      }),
    );

    await new AiService(fixture.services).generateImage({
      inputImages: [`data:image/png;base64,${PNG_BASE64}`],
      mode: 'upscale',
      paramValues: { aspectRatio: '16:9', imageResolution: '8K' },
      prompt: '',
      uniqueModelId: fixture.model.id,
    });

    const body = JSON.parse(fetchSpy.mock.calls[0][1]!.body as string);
    expect(body.contents).toEqual([
      {
        role: 'user',
        parts: [{ inlineData: { mimeType: 'image/png', data: PNG_BASE64 } }],
      },
    ]);
    expect(body.generationConfig.imageConfig).toEqual({
      imageSize: '8K',
      task: 'UPSCALE',
    });
  });

  test('sniffs safe inline SVG payloads even when the AI SDK defaults mediaType to image/png', async () => {
    const fixture = imageFixture();
    const safeSvg = '<svg xmlns="http://www.w3.org/2000/svg"><circle cx="1" cy="1" r="1"/></svg>';
    restoreProvider = installMockProvider({
      image: new MockImageModelV3({
        modelId: fixture.model.modelId,
        doGenerate: async () => ({
          ...imageResult(1),
          images: [Buffer.from(safeSvg, 'utf8').toString('base64')],
        }),
      }),
    });

    const result = await new AiService(fixture.services).generateImage({
      mode: 'generate',
      paramValues: {},
      prompt: 'Vector icon.',
      uniqueModelId: fixture.model.id,
    });

    expect(result.images).toEqual([
      {
        base64: Buffer.from(safeSvg, 'utf8').toString('base64'),
        mediaType: 'image/svg+xml',
      },
    ]);
  });

  test('rejects unsafe inline SVG payloads even when labeled image/png', async () => {
    const fixture = imageFixture();
    const unsafeSvg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    restoreProvider = installMockProvider({
      image: new MockImageModelV3({
        modelId: fixture.model.modelId,
        doGenerate: async () => ({
          ...imageResult(1),
          images: [Buffer.from(unsafeSvg, 'utf8').toString('base64')],
        }),
      }),
    });

    const error = await captureRejection(
      new AiService(fixture.services).generateImage({
        mode: 'generate',
        paramValues: {},
        prompt: 'Unsafe vector icon.',
        uniqueModelId: fixture.model.id,
      }),
    );

    expect(error).toBeInstanceOf(AiRequestError);
    expect(error).toMatchObject({
      message: expect.stringMatching(/unsafe|unsupported|script/i),
    });
  });

  test.each([
    ['PNG labeled application/octet-stream', 'application/octet-stream', PNG_BASE64, 'image/png'],
    ['JPEG labeled image/png', 'image/png', hexToBase64('ffd8ffe000104a464946'), 'image/jpeg'],
    [
      'WebP labeled application/octet-stream',
      'application/octet-stream',
      hexToBase64('524946460000000057454250'),
      'image/webp',
    ],
    [
      'GIF labeled application/octet-stream',
      'application/octet-stream',
      hexToBase64('474946383961'),
      'image/gif',
    ],
    [
      'AVIF labeled application/octet-stream',
      'application/octet-stream',
      hexToBase64('000000186674797061766966000000006d69663161766966'),
      'image/avif',
    ],
    [
      'HEIC labeled application/octet-stream',
      'application/octet-stream',
      hexToBase64('000000146674797068656963000000006d696631'),
      'image/heic',
    ],
    [
      'HEIF labeled application/octet-stream',
      'application/octet-stream',
      hexToBase64('00000014667479706d696631000000006d696631'),
      'image/heif',
    ],
  ])('normalizes %s from image magic bytes', async (_label, declaredType, base64, expectedType) => {
    const fixture = imageFixture();
    restoreProvider = installMockProvider({
      image: new MockImageModelV3({
        modelId: fixture.model.modelId,
        doGenerate: async () => ({
          ...imageResult(1),
          images: [`data:${declaredType};base64,${base64}`],
        }),
      }),
    });

    const result = await new AiService(fixture.services).generateImage({
      mode: 'generate',
      paramValues: {},
      prompt: 'A cherry blossom.',
      uniqueModelId: fixture.model.id,
    });

    expect(result.images).toEqual([{ base64, mediaType: expectedType }]);
  });

  test('sniffs safe inline SVG labeled application/octet-stream and rejects unsafe SVG', async () => {
    const fixture = imageFixture();
    const safeSvg = '<svg xmlns="http://www.w3.org/2000/svg"><circle cx="1" cy="1" r="1"/></svg>';
    const unsafeSvg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    const safeBase64 = Buffer.from(safeSvg, 'utf8').toString('base64');
    const unsafeBase64 = Buffer.from(unsafeSvg, 'utf8').toString('base64');
    restoreProvider = installMockProvider({
      image: new MockImageModelV3({
        modelId: fixture.model.modelId,
        doGenerate: async () => ({
          ...imageResult(2),
          images: [
            `data:application/octet-stream;base64,${safeBase64}`,
            `data:application/octet-stream;base64,${unsafeBase64}`,
          ],
        }),
      }),
    });

    const result = await new AiService(fixture.services).generateImage({
      mode: 'generate',
      paramValues: {},
      prompt: 'Vector icon.',
      uniqueModelId: fixture.model.id,
    });

    expect(result.images).toEqual([{ base64: safeBase64, mediaType: 'image/svg+xml' }]);
  });

  test('discards corrupt or non-image items while preserving valid images in order', async () => {
    const fixture = imageFixture();
    const jpegBase64 = hexToBase64('ffd8ffe000104a464946');
    const htmlBase64 = Buffer.from('<html>502 Bad Gateway</html>', 'utf8').toString('base64');
    restoreProvider = installMockProvider({
      image: new MockImageModelV3({
        modelId: fixture.model.modelId,
        doGenerate: async () => ({
          ...imageResult(4),
          images: [
            `data:application/octet-stream;base64,${htmlBase64}`,
            `data:application/octet-stream;base64,${PNG_BASE64}`,
            'data:application/octet-stream;base64,%%%%',
            `data:image/png;base64,${jpegBase64}`,
          ],
        }),
      }),
    });

    const result = await new AiService(fixture.services).generateImage({
      mode: 'generate',
      paramValues: {},
      prompt: 'Two valid images.',
      uniqueModelId: fixture.model.id,
    });

    expect(result.images).toEqual([
      { base64: PNG_BASE64, mediaType: 'image/png' },
      { base64: jpegBase64, mediaType: 'image/jpeg' },
    ]);
  });

  test('rejects when all returned inline items are non-image or malformed base64', async () => {
    const fixture = imageFixture();
    const htmlBase64 = Buffer.from('<html>error</html>', 'utf8').toString('base64');
    restoreProvider = installMockProvider({
      image: new MockImageModelV3({
        modelId: fixture.model.modelId,
        doGenerate: async () => ({
          ...imageResult(2),
          images: [
            `data:application/octet-stream;base64,${htmlBase64}`,
            'data:image/png;base64,%%%%',
          ],
        }),
      }),
    });

    const error = await captureRejection(
      new AiService(fixture.services).generateImage({
        mode: 'generate',
        paramValues: {},
        prompt: 'Broken image.',
        uniqueModelId: fixture.model.id,
      }),
    );

    expect(error).toBeInstanceOf(AiRequestError);
    expect(error).toMatchObject({
      detail: {
        retryable: false,
        failure: {
          source: { code: 'invalid_response' },
        },
      },
      message: expect.stringMatching(/not a supported image/i),
    });
  });
});

function hexToBase64(hex: string): string {
  return Buffer.from(hex, 'hex').toString('base64');
}

function installProviderFactory<TSettings>(
  name: string,
  create: (settings: TSettings) => ProviderV3,
): () => void {
  const original = extensionRegistry.get(name)!;
  extensionRegistry.unregister(name);
  extensionRegistry.register(ProviderExtension.create({ ...original.config, create }));
  return () => {
    extensionRegistry.unregister(name);
    extensionRegistry.register(original);
  };
}

function geminiFileResponse(fileUri: string): Response {
  return Response.json({
    candidates: [
      {
        content: { role: 'model', parts: [{ fileData: { mimeType: 'image/png', fileUri } }] },
        finishReason: 'STOP',
      },
    ],
  });
}

function imageFixture() {
  return createContractFixture({
    capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
    modelId: 'contract-image',
    modelOverrides: { endpointTypes: [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION] },
  });
}

function seedreamFixture(modelId = 'doubao-seedream-5-5') {
  const endpoint = ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION;
  return createContractFixture({
    capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
    modelId,
    modelOverrides: { endpointTypes: [endpoint] },
    providerOverrides: {
      id: 'doubao',
      endpointConfigs: {
        [endpoint]: {
          adapterFamily: 'openai-compatible',
          baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
        },
      },
    },
  });
}

function imageResult(count = 2) {
  return {
    images: Array.from({ length: count }, () => PNG_BASE64),
    response: {
      headers: {},
      modelId: 'contract-image',
      timestamp: new Date('2026-08-08T00:00:00.000Z'),
    },
    usage: { inputTokens: 3, outputTokens: 5, totalTokens: 8 },
    warnings: [],
  };
}

async function captureRejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('Expected promise to reject');
}
