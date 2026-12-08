import { ENDPOINT_TYPE } from '@cherrystudio/universal/data/types/model';
import { describe, expect, it } from 'vitest';

import {
  isVertexProvider,
  normalizeVertexCredentials,
  resolveVertexImageModel,
  resolveVertexUrls,
  supportsVertexImageEndpoint,
} from '../vertex';

describe('Vertex connection facts', () => {
  it.each([
    [{ id: 'custom-account', authType: 'iam-gcp' }, true],
    [{ id: 'vertexai', authType: 'api-key' }, true],
    [{ id: 'custom-account', presetProviderId: 'vertexai', authType: 'api-key' }, true],
    [{ id: 'vertex', authType: 'api-key' }, false],
    [{ id: 'google-vertex', authType: 'api-key' }, false],
    [{ id: 'vertexai', presetProviderId: 'google-vertex', authType: 'api-key' }, false],
  ] as const)('identifies Vertex providers for %o as %s', (provider, expected) => {
    expect(isVertexProvider(provider)).toBe(expected);
  });

  it.each([
    [undefined, true],
    ['google', true],
    ['vertex', true],
    ['vertexai', true],
    ['google-vertex', true],
    ['anthropic', false],
    ['openai-compatible', false],
  ] as const)('checks Vertex image endpoint compatibility for adapter %s', (family, expected) => {
    const endpoint = ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT;
    expect(
      supportsVertexImageEndpoint(
        {
          defaultChatEndpoint: ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
          endpointConfigs: { [endpoint]: { adapterFamily: family } },
        },
        endpoint,
      ),
    ).toBe(expected);
  });

  it('allows an unconfigured Google image endpoint only when explicitly selected over Anthropic', () => {
    const provider = { defaultChatEndpoint: ENDPOINT_TYPE.ANTHROPIC_MESSAGES };

    expect(supportsVertexImageEndpoint(provider, ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT)).toBe(true);
    expect(supportsVertexImageEndpoint(provider)).toBe(false);
  });

  it.each([
    ['gemini-2-5-flash-image', 'gemini-2.5-flash-image', 'gemini'],
    ['models/gemini-3-pro-image', 'gemini-3-pro-image', 'gemini'],
    ['google/gemini-nano-banana-2-1', 'gemini-nano-banana-2.1', 'gemini'],
    [
      'projects/old/locations/us-central1/publishers/google/models/imagen-4.0-fast-generate-001',
      'imagen-4.0-fast-generate-001',
      'imagen',
    ],
  ])('resolves %s to its Google publisher model ID', (input, modelId, family) => {
    expect(resolveVertexImageModel(input)).toEqual({ modelId, family });
  });

  it.each([
    'gemini-2.5-flash',
    'gemini-embedding-001',
    'publishers/other/models/gemini-3-pro-image',
    'imagen-4.0-upscale-preview',
    'imagen-3.0-capability-001',
    'gemini-3-pro-image:predict',
  ])('does not select an image-generation route for %s', (modelId) => {
    expect(resolveVertexImageModel(modelId)).toBeUndefined();
  });
  it('normalizes either persisted credential shape without accepting non-string secrets', () => {
    expect(
      normalizeVertexCredentials({ client_email: ' svc@example.com ', private_key: ' key ' }),
    ).toEqual({ clientEmail: 'svc@example.com', privateKey: 'key' });
    expect(normalizeVertexCredentials({ clientEmail: {}, privateKey: 12 })).toEqual({});
  });

  it.each([
    ['', 'global', 'https://aiplatform.googleapis.com'],
    ['', 'us', 'https://aiplatform.us.rep.googleapis.com'],
    ['', 'eu', 'https://aiplatform.eu.rep.googleapis.com'],
    ['', 'us-central1', 'https://us-central1-aiplatform.googleapis.com'],
    ['https://us-east5-aiplatform.googleapis.com', 'global', 'https://aiplatform.googleapis.com'],
    ['https://aiplatform.googleapis.com', 'us', 'https://aiplatform.us.rep.googleapis.com'],
    ['https://aiplatform.us.rep.googleapis.com', 'eu', 'https://aiplatform.eu.rep.googleapis.com'],
    ['https://aiplatform.eu.rep.googleapis.com', 'global', 'https://aiplatform.googleapis.com'],
    ['https://gateway.example/vertex/v1', 'global', 'https://gateway.example/vertex'],
    ['https://gateway.example/vertex/v1', 'eu', 'https://gateway.example/vertex'],
    [
      'https://gateway.example/vertex/v1/projects/project-id/locations/global',
      'global',
      'https://gateway.example/vertex',
    ],
    ['https://evilaiplatform.googleapis.com', 'global', 'https://evilaiplatform.googleapis.com'],
    [
      'https://aiplatform.eu.rep.googleapis.com.gateway.example',
      'eu',
      'https://aiplatform.eu.rep.googleapis.com.gateway.example',
    ],
  ])(
    'resolves %s at %s without losing or duplicating the project path',
    (baseUrl, location, serviceUrl) => {
      expect(resolveVertexUrls(baseUrl, 'project-id', location)).toEqual({
        serviceUrl,
        apiUrl: `${serviceUrl}/v1`,
        resourceUrl: `${serviceUrl}/v1/projects/project-id/locations/${location}`,
      });
    },
  );

  it.each([
    'https://gateway.example/v1/projects/other/locations/global',
    'https://gateway.example/v1/projects/project-id/locations/global/publishers/google/models/gemini:streamGenerateContent',
    'https://user:secret@gateway.example',
    'https://gateway.example?key=secret',
    'file:///tmp/key',
  ])('rejects ambiguous or credential-bearing overrides: %s', (baseUrl) => {
    expect(() => resolveVertexUrls(baseUrl, 'project-id', 'global')).toThrow();
  });

  it('preserves an explicit beta version and the existing no-version marker', () => {
    expect(
      resolveVertexUrls('https://gateway.example/v1beta1', 'project-id', 'global'),
    ).toMatchObject({
      apiUrl: 'https://gateway.example/v1beta1',
      resourceUrl: 'https://gateway.example/v1beta1/projects/project-id/locations/global',
    });
    expect(
      resolveVertexUrls('https://gateway.example/vertex#', 'project-id', 'global'),
    ).toMatchObject({
      apiUrl: 'https://gateway.example/vertex',
      resourceUrl: 'https://gateway.example/vertex/projects/project-id/locations/global',
    });
  });
});
