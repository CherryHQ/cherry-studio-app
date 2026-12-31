import type { ResolvedProviderConnection } from '@/backend/ai/provider/providerConnection';
import { createHttpClient } from '@/backend/services/http';
import type { VideoSession } from '@/backend/services/videos/transport';
import { videoPrompt, type VideoInput, type VideoRequest } from '@/shared/data/types/video';
import { sha256HexOfText } from '@/shared/utils/sha256';
import type { VideoProtocol } from '@/shared/utils/videoCapabilities';

import { aihubmix, hailuo, happyhorse, ppio, vidu } from './aggregators';
import { ark, xai } from './native';
import { omni } from './omni';
import { createVideoApi, taskId, type Protocol } from './protocol';

const protocols = { aihubmix, hailuo, happyhorse, ppio, vidu, ark, xai, omni } satisfies Record<
  VideoProtocol,
  Protocol
>;

function serviceBase(base: string, protocol: VideoProtocol) {
  const url = new URL(base);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw new Error('Invalid video service address');
  const root = url.href.replace(/\/+$/, '');
  if (protocol === 'ppio') return root.replace(/\/v3(?:\/.*)?$/, '');
  if (protocol === 'omni') return root.replace(/\/v1(beta)?$/, '') + '/v1beta';
  if (protocol === 'ark') return root;
  return root.endsWith('/v1') ? root : `${root}/v1`;
}

function submission(request: VideoRequest, model: string, media: ReadonlyMap<string, string>) {
  function source(input: VideoInput) {
    const value = media.get(input.fileId);
    if (!value) throw new Error('Video input unavailable');
    return value;
  }
  function slot(role: VideoInput['role']) {
    const input = request.inputs.find((item) => item.role === role);
    return input && source(input);
  }
  return {
    request,
    model,
    prompt: videoPrompt(request),
    firstFrame: slot('firstFrame'),
    lastFrame: slot('lastFrame'),
    images: request.inputs.filter((item) => item.role === 'referenceImage').map(source),
    audio: slot('referenceAudio'),
    video: slot('sourceVideo'),
  };
}

export function createVideoSession(
  request: VideoRequest,
  protocol: VideoProtocol,
  connection: ResolvedProviderConnection,
  key: string,
  clientFactory = createHttpClient,
): VideoSession {
  if (!key || !connection.wireModelId)
    throw new Error('Missing video provider credentials or model');
  const baseUrl = serviceBase(connection.baseUrl, protocol);
  const headers = Object.fromEntries(
    Object.entries(connection.headers).filter(
      ([name]) => !['authorization', 'x-goog-api-key'].includes(name.toLowerCase()),
    ),
  );
  const rawKey = protocol === 'hailuo' || protocol === 'happyhorse' || protocol === 'vidu';
  const client = clientFactory({
    baseUrl,
    headers:
      protocol === 'omni'
        ? { ...headers, 'x-goog-api-key': key }
        : { ...headers, Authorization: rawKey ? key : `Bearer ${key}` },
    serviceName: 'VideoGeneration',
    timeoutMs: 60_000,
    errorDecoder: () => ({ message: 'Video provider request failed' }),
  });
  const adapter = protocols[protocol];
  // Compare on every resume. A new account, route, or wire model must not receive another task's ID.
  const accountFingerprint = sha256HexOfText(
    JSON.stringify([
      request.uniqueModelId,
      protocol,
      baseUrl,
      connection.wireModelId,
      Object.entries(headers).sort(),
      key,
    ]),
  );
  return {
    accountFingerprint,
    sourceSeconds:
      protocol !== 'xai'
        ? undefined
        : request.mode === 'extend'
          ? { min: 2, max: 15 }
          : request.mode === 'edit'
            ? { min: 0, max: 8.7 }
            : undefined,
    async submit(media, signal) {
      signal.throwIfAborted();
      return taskId(
        await adapter.submit(
          createVideoApi(client, signal),
          submission(request, connection.wireModelId, media),
        ),
      );
    },
    async poll(id, signal) {
      signal.throwIfAborted();
      return adapter.poll(createVideoApi(client, signal), taskId(id));
    },
  };
}
