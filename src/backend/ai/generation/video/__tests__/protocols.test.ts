import type { CreateHttpClientOptions, HttpClient, HttpRequest } from '@/backend/services/http';
import { createUniqueModelId } from '@/shared/data/types/model';
import type { VideoRequest } from '@/shared/data/types/video';
import type { VideoProtocol } from '@/shared/utils/videoCapabilities';

import { createVideoSession } from '..';

const signal = new AbortController().signal;
const first = '00000000-0000-4000-8000-000000000001';
const last = '00000000-0000-4000-8000-000000000002';
const media = new Map([
  [first, 'data:image/png;base64,YQ=='],
  [last, 'data:image/png;base64,Yg=='],
]);
const request: VideoRequest = {
  uniqueModelId: createUniqueModelId('provider', 'video'),
  mode: 't2v',
  inputs: [],
  prompt: 'A sunrise',
  shots: [],
};
const keyframe: VideoRequest = {
  ...request,
  mode: 'keyframe',
  inputs: [
    { role: 'lastFrame', fileId: last },
    { role: 'firstFrame', fileId: first },
  ],
};
const url = 'https://media.example.com/out.mp4';
const envelope = (text: string) => ({ output: [{ content: [{ text }] }] });

function harness(protocol: VideoProtocol, responses: unknown[], input = request, key = 'test-key') {
  const calls: HttpRequest[] = [];
  const options: CreateHttpClientOptions[] = [];
  const client: HttpClient = {
    async request<T>(config: HttpRequest) {
      calls.push(config);
      return { headers: {}, status: 200, data: responses.shift() as T };
    },
  };
  const session = createVideoSession(
    input,
    protocol,
    {
      adapterFamily: undefined,
      baseUrl: protocol === 'ppio' ? 'https://example.com/v3/openai/' : 'https://example.com/v1/',
      endpointType: undefined,
      headers: { authorization: 'stale' },
      wireModelId: 'remote-model',
    },
    key,
    (config) => {
      options.push(config);
      return client;
    },
  );
  return { session, calls, options: options[0] };
}

test('PPIO preserves role order independently of selection order, returns every output and never repeats submit', async () => {
  const { session, calls, options } = harness(
    'ppio',
    [
      { task_id: 'id-1' },
      { task: { status: 'RUNNING', progress_percent: 45 } },
      {
        task: { status: 'TASK_STATUS_SUCCEED' },
        videos: [{ video_url: url }, { video_url: url + '?v=2' }],
      },
    ],
    keyframe,
  );
  const id = await session.submit(media, signal);
  expect(await session.poll(id, signal)).toEqual({ state: 'running', progress: 45 });
  expect(await session.poll(id, signal)).toMatchObject({
    state: 'ready',
    artifacts: [{ url }, { url: url + '?v=2' }],
  });
  expect(options).toMatchObject({
    baseUrl: 'https://example.com',
    headers: { Authorization: 'Bearer test-key' },
  });
  expect(options.headers).not.toHaveProperty('authorization');
  expect(calls.map((call) => call.method)).toEqual(['POST', 'GET', 'GET']);
  expect(calls[0]).toMatchObject({
    path: '/v3/video/create',
    body: { image: media.get(first), end_image: media.get(last) },
  });
  expect(calls[1]).toMatchObject({ path: '/v3/async/task-result', query: { task_id: id } });
});

test('AiHubMix defers authenticated bytes until the job owns a destination', async () => {
  const { session, calls } = harness('aihubmix', [
    { id: 'a' },
    { status: 'completed' },
    new Uint8Array([3]).buffer,
  ]);
  const result = await session.poll(await session.submit(media, signal), signal);
  expect(calls).toHaveLength(2);
  if (result.state !== 'ready' || result.artifacts[0].kind !== 'private')
    throw new Error('Expected private video');
  expect(await result.artifacts[0].read(100, signal)).toEqual(new Uint8Array([3]));
  expect(calls[2]).toMatchObject({
    path: '/videos/a/content',
    redirect: 'error',
    maxResponseBytes: 100,
  });
});

test('DMXAPI uses the raw key and resolves Hailuo file ids without leaking it to the CDN', async () => {
  const { session, calls, options } = harness('hailuo', [
    { task_id: 't' },
    { status: 'Success', file_id: 'f' },
    { file: { download_url: url } },
  ]);
  expect(await session.poll(await session.submit(media, signal), signal)).toEqual({
    state: 'ready',
    artifacts: [{ kind: 'public', url }],
  });
  expect(options.headers).toEqual({ Authorization: 'test-key' });
  expect(calls[2]).toMatchObject({
    path: '/files/retrieve',
    query: { task_id: 't', file_id: 'f' },
  });
});

test('DMXAPI distinguishes the HappyHorse and Vidu responses envelopes', async () => {
  const horse = harness('happyhorse', [
    envelope('{"task_id":"a"}'),
    envelope('{"task_status":"EXPIRED"}'),
  ]);
  expect(await horse.session.poll(await horse.session.submit(media, signal), signal)).toEqual({
    state: 'failed',
  });
  expect(horse.calls[1].body).toEqual({ model: 'happyhorse-get', input: 'a' });
  const vidu = harness('vidu', [{ task_id: 'b' }, envelope('视频URL： ' + url)], keyframe);
  expect(await vidu.session.poll(await vidu.session.submit(media, signal), signal)).toMatchObject({
    state: 'ready',
  });
  expect(vidu.calls[0].body).toMatchObject({ input: [media.get(first), media.get(last)] });
  expect(vidu.calls[1].body).toEqual({ model: 'vidu-get', input: 'b', stream: false });
});

test('Ark and xAI use distinct native request and moderation rules', async () => {
  const ark = harness('ark', [{ id: 'a' }], keyframe);
  await ark.session.submit(media, signal);
  expect(ark.calls[0].body).toMatchObject({
    content: [{ text: 'A sunrise' }, { role: 'first_frame' }, { role: 'last_frame' }],
  });
  const xai = harness(
    'xai',
    [{ request_id: 'b' }, { status: 'done', video: { url, respect_moderation: false } }],
    { ...request, mode: 'extend', duration: 4, inputs: [{ fileId: first, role: 'sourceVideo' }] },
  );
  const id = await xai.session.submit(new Map([[first, 'data:video/mp4;base64,YQ==']]), signal);
  expect(xai.calls[0]).toMatchObject({ path: '/videos/extensions', body: { duration: 4 } });
  expect(await xai.session.poll(id, signal)).toEqual({ state: 'failed' });
});

test('Gemini fetches only the relative Files resource from its configured API', async () => {
  const omni = harness('omni', [
    { id: 'a' },
    {
      status: 'completed',
      steps: [
        {
          type: 'model_output',
          content: [
            {
              type: 'video',
              uri: 'https://other.example.com/v1beta/files/video123:download?alt=media',
            },
          ],
        },
      ],
    },
    { state: 'ACTIVE' },
  ]);
  const result = await omni.session.poll(await omni.session.submit(media, signal), signal);
  expect(result).toMatchObject({ state: 'ready', artifacts: [{ kind: 'private' }] });
  expect(omni.options).toMatchObject({
    baseUrl: 'https://example.com/v1beta',
    headers: { 'x-goog-api-key': 'test-key' },
  });
  expect(omni.calls.map((call) => call.path)).toEqual([
    '/interactions',
    '/interactions/a',
    '/files/video123',
  ]);
});

test('rejects path traversal, local output addresses and unavailable inputs before use', async () => {
  const { session, calls } = harness(
    'ppio',
    [{ task: { status: 'TASK_STATUS_SUCCEED' }, videos: [{ video_url: 'https://127.0.0.1/a' }] }],
    keyframe,
  );
  await expect(session.submit(new Map(), signal)).rejects.toThrow();
  await expect(session.poll('..', signal)).rejects.toThrow();
  await expect(session.poll('%2e%2e', signal)).rejects.toThrow();
  expect(calls).toHaveLength(0);
  await expect(session.poll('id', signal)).rejects.toThrow();
  expect(session.accountFingerprint).not.toContain('test-key');
  expect(session.accountFingerprint).not.toEqual(
    harness('ppio', [], request, 'other').session.accountFingerprint,
  );
});
