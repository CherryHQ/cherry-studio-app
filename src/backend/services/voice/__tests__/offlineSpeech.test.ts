import { File } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import { zipSync } from 'fflate/browser';

import { downloadFile, FileDownloadError } from '@/backend/services/download';
import { hashLocalFile } from '@/backend/services/file/hash';
import type { NetworkRegion } from '@/backend/services/region';
import { VOICE_ENGINE_DEFINITIONS, OFFLINE_SPEECH_ENGINES } from '@/shared/contracts/voice';

import { getVoiceInput } from '../../../../../modules/voice-input';
import {
  CHIBI_ASSETS,
  CHIBI_DIRECTORY,
  KITTEN_ASSETS,
  KITTEN_DIRECTORY,
  MILI_DIRECTORY,
  MILI_YOMI,
  miliVoiceAsset,
} from '../speechAssets';
import { createSpeechModels } from '../speechModels';
import { playWaveSpeech } from '../waveSpeech';

jest.mock('../../../../../modules/voice-input', () => ({ getVoiceInput: jest.fn() }));
let mockArchive: Uint8Array;
jest.mock('expo-file-system', () => ({
  File: jest.fn((uri: string) => ({
    text: async () => (uri.endsWith('/vocab.json') ? '{"h":50}' : '{"hello":"h"}'),
    bytes: async () => mockArchive,
  })),
}));
jest.mock('expo-file-system/legacy', () => ({ getInfoAsync: jest.fn(), deleteAsync: jest.fn() }));
jest.mock('@/backend/services/download', () => ({
  ...jest.requireActual('@/backend/services/download'),
  downloadFile: jest.fn(),
}));
jest.mock('@/backend/services/file/hash', () => ({ hashLocalFile: jest.fn() }));
jest.mock('../waveSpeech', () => ({ playWaveSpeech: jest.fn() }));

const root = `file:///Voice%20Models/${MILI_DIRECTORY}/`;
const shared = root + MILI_YOMI.name;
const signal = new AbortController().signal;

function loadModels(getRegion: () => Promise<NetworkRegion>) {
  const models = createSpeechModels(getRegion, async (engine) =>
    engine === 'kitten' ? 'otis' : VOICE_ENGINE_DEFINITIONS[engine].voices[0].id,
  );
  const packages = Object.values(models).flatMap((engine) => engine.modelPackages);
  const pack = (id: string) => packages.find((item) => item.id === `voice-model-${id}`)!.model;
  const dispose = () => Promise.all(Object.values(models).map((engine) => engine.dispose()));
  return { engines: models, packages, pack, dispose };
}

function setup(getRegion: () => Promise<NetworkRegion> = async () => 'GLOBAL') {
  const files = new Map<string, { size: number; digest: string }>();
  const native = {
    modelDirectory: async () => 'file:///Voice%20Models/',
    openChibiSpeech: jest.fn(async () => {}),
    synthesizeChibiSpeech: jest.fn(
      async (_text: string): Promise<Uint8Array> => new Uint8Array([1]),
    ),
    openKittenSpeech: jest.fn(async () => {}),
    synthesizeKittenSpeech: jest.fn(async () => new Uint8Array([0, 0])),
    closeOfflineSpeech: jest.fn(async () => {}),
  };
  jest.mocked(getVoiceInput).mockReturnValue(native as unknown as ReturnType<typeof getVoiceInput>);
  jest.mocked(FileSystem.getInfoAsync).mockImplementation(async (uri) => {
    const file = files.get(uri);
    return file
      ? { exists: true, isDirectory: false, uri, modificationTime: 1, size: file.size }
      : { exists: false, isDirectory: false, uri };
  });
  jest.mocked(FileSystem.deleteAsync).mockImplementation(async (uri) => {
    for (const path of files.keys()) if (path.startsWith(uri)) files.delete(path);
  });
  jest.mocked(hashLocalFile).mockImplementation(async (uri) => files.get(uri)!.digest);
  jest.mocked(downloadFile).mockImplementation(async ({ destination, bytes, sha256 }) => {
    files.set(destination, { size: bytes!, digest: sha256! });
    return destination;
  });
  jest.mocked(playWaveSpeech).mockImplementation(async (request, chunks, synthesize) => {
    for (const chunk of chunks) await synthesize(chunk, request.signal);
  });
  const models = loadModels(getRegion);
  const engine = models.engines.mili.speech;
  return { files, native, models, engine };
}

beforeEach(() => {
  jest.clearAllMocks();
});

test('every registered offline voice has a package and is discovered without downloading', async () => {
  const { models } = setup();
  expect(Object.keys(models.engines)).toEqual(OFFLINE_SPEECH_ENGINES);
  const packages = models.packages;
  expect(new Set(packages.map((item) => item.id)).size).toBe(packages.length);
  for (const item of packages) await expect(item.status(signal)).resolves.toBe('needs-model');
  for (const id of OFFLINE_SPEECH_ENGINES) {
    const definition = VOICE_ENGINE_DEFINITIONS[id];
    const engine = models.engines[id].speech;
    expect(await engine.listVoices('en-US', signal)).toEqual(
      definition.voices.map((voice) => ({ ...voice, modelStatus: 'needs-model' })),
    );
    for (const voice of definition.voices)
      await expect(engine.status(signal, voice.id)).resolves.toBe('needs-model');
  }
  expect(downloadFile).not.toHaveBeenCalled();
});

test('a package row checks its own voice even when a different voice is selected', async () => {
  const { engine, models } = setup();
  const row = models.packages.find((item) => item.id === 'voice-model-mili-linxi')!;
  expect(row.voiceCount).toBe(1);
  await row.model.download();
  await expect(row.status(signal)).resolves.toBe('ready');
  await expect(engine.status(signal)).resolves.toBe('needs-model');
  await row.model.remove();
  await expect(row.status(signal)).resolves.toBe('needs-model');
});

test('availability never initiates a download, and older clients cannot select offline reading', async () => {
  const getRegion = jest.fn(async (): Promise<NetworkRegion> => 'CN');
  const { engine } = setup(getRegion);
  await expect(engine.status(signal)).resolves.toBe('needs-model');
  jest.mocked(getVoiceInput).mockReturnValue(null);
  await expect(engine.status(signal)).resolves.toBe('unsupported');
  await expect(engine.listVoices('zh-CN', signal)).resolves.toEqual([]);
  expect(downloadFile).not.toHaveBeenCalled();
  expect(getRegion).not.toHaveBeenCalled();
});

test('a failed storage check leaves other installed voices available', async () => {
  const { engine, models } = setup();
  await models.pack('mili-linxi').download();
  jest.mocked(FileSystem.getInfoAsync).mockRejectedValueOnce(new Error('Storage unavailable'));
  await expect(engine.status(signal)).resolves.toBe('model-storage-failed');
  expect(await engine.listVoices('zh-CN', signal)).toMatchObject([
    { id: 'suqing', modelStatus: 'model-storage-failed' },
    { id: 'linxi', modelStatus: 'ready' },
    { id: 'luchuan', modelStatus: 'needs-model' },
  ]);
});

test.each(['CN', 'GLOBAL'] as const)(
  'the %s download pins both the shared model and each voice',
  async (region) => {
    const getRegion = jest.fn(async () => region);
    const { models } = setup(getRegion);
    const host = region === 'CN' ? 'https://hf-mirror.com' : 'https://huggingface.co';
    for (const id of ['suqing', 'linxi', 'luchuan'] as const) {
      jest.mocked(downloadFile).mockClear();
      await models.pack(`mili-${id}`).download();
      expect(downloadFile).toHaveBeenCalledTimes(2);
      for (const file of [MILI_YOMI, miliVoiceAsset(id)]) {
        expect(downloadFile).toHaveBeenCalledWith(
          expect.objectContaining({
            url: host + new URL(file.url).pathname,
            destination: root + file.name,
            bytes: file.bytes,
            maxBytes: file.bytes,
            sha256: file.sha256,
          }),
        );
      }
    }
    expect(getRegion).toHaveBeenCalledTimes(3);
  },
);

test('an unavailable domestic mirror is skipped for the rest of the package', async () => {
  const { models } = setup(async () => 'CN');
  jest.mocked(downloadFile).mockRejectedValueOnce(new FileDownloadError('download', 503));
  await models.pack('mili-linxi').download();
  expect(
    jest
      .mocked(downloadFile)
      .mock.calls.map(([{ url, destination }]) => [new URL(url).host, destination]),
  ).toEqual([
    ['hf-mirror.com', shared],
    ['hf-cdn.sufy.com', shared],
    ['hf-cdn.sufy.com', root + miliVoiceAsset('linxi').name],
  ]);
});

test('only the failed file moves to the original source after both mirrors fail', async () => {
  const { models } = setup(async () => 'CN');
  const voice = miliVoiceAsset('luchuan');
  jest
    .mocked(downloadFile)
    .mockResolvedValueOnce(shared)
    .mockRejectedValueOnce(new FileDownloadError('download', 404))
    .mockRejectedValueOnce(new FileDownloadError('download'));
  await models.pack('mili-luchuan').download();
  const attempts = jest.mocked(downloadFile).mock.calls.map(([options]) => options);
  expect(attempts.map((attempt) => new URL(attempt.url).host)).toEqual([
    'hf-mirror.com',
    'hf-mirror.com',
    'hf-cdn.sufy.com',
    'huggingface.co',
  ]);
  for (const attempt of attempts.slice(1)) {
    expect(attempt).toMatchObject({
      destination: root + voice.name,
      sha256: voice.sha256,
      bytes: voice.bytes,
      maxBytes: voice.bytes,
    });
  }
  expect(attempts.at(-1)?.url).toBe(voice.url);
});

test.each([
  new FileDownloadError('verification'),
  new FileDownloadError('download', undefined, 'disk-space'),
  new FileDownloadError('download', undefined, 'oversized'),
])('a local or integrity failure never switches mirrors (%s)', async (error) => {
  const { models } = setup(async () => 'CN');
  jest.mocked(downloadFile).mockRejectedValueOnce(error);
  await expect(models.pack('mili-suqing').download()).rejects.toBe(error);
  expect(downloadFile).toHaveBeenCalledTimes(1);
});

test('cancelling an in-flight transfer cannot start a fallback', async () => {
  const { models } = setup(async () => 'CN');
  let notify!: () => void;
  const started = new Promise<void>((resolve) => {
    notify = resolve;
  });
  jest.mocked(downloadFile).mockImplementationOnce(
    ({ signal }) =>
      new Promise<string>((_, reject) => {
        signal.addEventListener('abort', () => reject(new FileDownloadError('download')), {
          once: true,
        });
        notify();
      }),
  );
  const model = models.pack('mili-suqing');
  const download = model.download();
  await started;
  await model.cancel();
  await download;
  expect(downloadFile).toHaveBeenCalledTimes(1);
  expect(model.getState().status).toBe('not-downloaded');
});

test('sibling downloads share a pinned path, and removal checks other installed voices on disk after restart', async () => {
  const { models, files } = setup();
  await Promise.all([models.pack('mili-suqing').download(), models.pack('mili-linxi').download()]);
  expect(files.size).toBe(3);
  expect([...files.keys()]).toEqual([
    shared,
    root + miliVoiceAsset('suqing').name,
    root + miliVoiceAsset('linxi').name,
  ]);
  for (const asset of [MILI_YOMI, miliVoiceAsset('suqing'), miliVoiceAsset('linxi')]) {
    expect(downloadFile).toHaveBeenCalledWith(
      expect.objectContaining({
        url: asset.url,
        bytes: asset.bytes,
        maxBytes: asset.bytes,
        sha256: asset.sha256,
        destination: root + asset.name,
      }),
    );
  }
  await models.dispose();
  const restarted = loadModels(async () => 'GLOBAL');
  await restarted.pack('mili-suqing').remove();
  expect(files.has(shared)).toBe(true);
  await expect(restarted.engines.mili.speech.status(signal, 'linxi')).resolves.toBe('ready');
  await expect(restarted.engines.mili.speech.status(signal, 'suqing')).resolves.toBe('needs-model');
  expect(restarted.pack('mili-suqing').getState()).toMatchObject({
    receivedBytes: MILI_YOMI.bytes,
    hasLocalFiles: false,
  });
  await restarted.pack('mili-linxi').remove();
  expect(files.size).toBe(0);
});

test('a saved voice reads after restart without fetching files or changing other voices', async () => {
  const { models, native } = setup(async () => 'CN');
  await models.pack('mili-suqing').download();
  await models.dispose();
  jest.mocked(downloadFile).mockClear();
  const getRegion = jest.fn(async (): Promise<NetworkRegion> => 'GLOBAL');
  const restarted = loadModels(getRegion);
  const speech = restarted.engines.mili.speech;
  await expect(speech.status(signal)).resolves.toBe('ready');
  const request = { text: '你好，世界。', language: 'zh-CN', signal } as const;
  await speech.speak(request);
  expect(playWaveSpeech).toHaveBeenCalledWith(request, [request.text], expect.any(Function));
  expect(native.synthesizeChibiSpeech).toHaveBeenCalledWith(request.text, 'suqing');
  expect(native.closeOfflineSpeech).toHaveBeenCalledTimes(1);
  expect(downloadFile).not.toHaveBeenCalled();
  expect(getRegion).not.toHaveBeenCalled();
  await restarted.pack('mili-suqing').remove();
});

test('a failed first download drops orphaned data and a corrupt shared model blocks native use', async () => {
  const { models, files } = setup();
  jest
    .mocked(downloadFile)
    .mockImplementationOnce(async () => {
      files.set(shared, { size: MILI_YOMI.bytes, digest: MILI_YOMI.sha256 });
      return shared;
    })
    .mockRejectedValueOnce(new FileDownloadError('verification'));
  await expect(models.pack('mili-luchuan').download()).rejects.toMatchObject({
    code: 'verification',
  });
  expect(files.size).toBe(0);
  await models.pack('mili-luchuan').download();
  files.get(shared)!.digest = 'corrupt';
  await models.dispose();
  const restarted = loadModels(async () => 'GLOBAL');
  await expect(restarted.engines.mili.speech.status(signal, 'luchuan')).resolves.toBe(
    'model-verification-failed',
  );
  await expect(restarted.engines.mili.speech.status(signal, 'linxi')).resolves.toBe('needs-model');
  await expect(
    restarted.engines.mili.speech.speak({
      text: '你好',
      language: 'zh-CN',
      voiceId: 'luchuan',
      signal,
    }),
  ).rejects.toMatchObject({
    code: 'model-verification-failed',
  });
});

test('preview selects only the requested installed voice, reuses it across chunks and releases on failure', async () => {
  const { engine, models, native } = setup();
  await models.pack('mili-linxi').download();
  await expect(engine.status(signal)).resolves.toBe('needs-model');
  await expect(engine.status(signal, 'linxi')).resolves.toBe('ready');
  native.synthesizeChibiSpeech
    .mockResolvedValueOnce(new Uint8Array([1]))
    .mockRejectedValueOnce(new Error('failed'));
  await expect(
    engine.speak({ text: '早'.repeat(65), voiceId: 'linxi', language: 'zh-CN', signal }),
  ).rejects.toMatchObject({ code: 'failed' });
  expect(native.openChibiSpeech).toHaveBeenCalledTimes(1);
  expect(native.openChibiSpeech).toHaveBeenCalledWith(
    `/Voice Models/${MILI_DIRECTORY}/${miliVoiceAsset('linxi').name}`,
    `/Voice Models/${MILI_DIRECTORY}/${MILI_YOMI.name}`,
    null,
  );
  expect(native.synthesizeChibiSpeech.mock.calls.map(([text]) => text.length)).toEqual([60, 5]);
  expect(native.closeOfflineSpeech).toHaveBeenCalledTimes(1);
  await models.pack('mili-linxi').remove();
});

test('stop waits for native synthesis before releasing the voice for deletion', async () => {
  const { engine, models, native } = setup();
  await models.pack('mili-suqing').download();
  const controller = new AbortController();
  let done!: (value: Uint8Array) => void;
  const audio = new Promise<Uint8Array>((resolve) => {
    done = resolve;
  });
  let notify!: () => void;
  const started = new Promise<void>((resolve) => {
    notify = resolve;
  });
  native.synthesizeChibiSpeech.mockImplementationOnce(() => {
    notify();
    return audio;
  });
  const reading = engine.speak({
    text: '播报天气。',
    language: 'zh-CN',
    signal: controller.signal,
  });
  await started;
  controller.abort();
  await expect(models.pack('mili-suqing').remove()).rejects.toMatchObject({ code: 'busy' });
  expect(native.closeOfflineSpeech).not.toHaveBeenCalled();
  done(new Uint8Array([2]));
  await expect(reading).rejects.toBe(controller.signal.reason);
  expect(native.closeOfflineSpeech).toHaveBeenCalledTimes(1);
  await models.pack('mili-suqing').remove();
});

test('one Japanese download serves both voices and uses the raw Sufy dictionary on fallback', async () => {
  const { models, native } = setup(async () => 'CN');
  const speech = models.engines.chibi.speech;
  await expect(speech.status(signal)).resolves.toBe('needs-model');
  expect(downloadFile).not.toHaveBeenCalled();
  jest.mocked(downloadFile).mockRejectedValueOnce(new FileDownloadError('download', 503));
  await models.pack('chibi').download();
  const attempts = jest.mocked(downloadFile).mock.calls.map(([{ url }]) => url);
  expect(attempts).toEqual([
    CHIBI_ASSETS.voice.url.replace('huggingface.co', 'hf-mirror.com'),
    CHIBI_ASSETS.voice.url.replace('huggingface.co', 'hf-cdn.sufy.com'),
    CHIBI_ASSETS.yomi.url.replace('huggingface.co', 'hf-cdn.sufy.com'),
    CHIBI_ASSETS.words.url
      .replace('huggingface.co', 'hf-cdn.sufy.com')
      .replace('/resolve/', '/raw/'),
  ]);
  expect(await speech.listVoices('en-US', signal)).toMatchObject([
    { id: 'yamato', language: 'ja-JP', modelStatus: 'ready' },
    { id: 'mio', language: 'ja-JP', modelStatus: 'ready' },
  ]);
  const request = {
    text: 'おはようございます。',
    voiceId: 'mio',
    language: 'ja-JP',
    signal,
  } as const;
  await speech.speak(request);
  const path = `/Voice Models/${CHIBI_DIRECTORY}/`;
  expect(native.openChibiSpeech).toHaveBeenCalledWith(
    path + CHIBI_ASSETS.voice.name,
    path + CHIBI_ASSETS.yomi.name,
    path + CHIBI_ASSETS.words.name,
  );
  expect(native.synthesizeChibiSpeech).toHaveBeenCalledWith(request.text, 'mio');
  expect(native.closeOfflineSpeech).toHaveBeenCalledTimes(1);
  await expect(speech.speak({ ...request, voiceId: 'frank' })).rejects.toMatchObject({
    code: 'invalid-voice',
  });
  expect(downloadFile).toHaveBeenCalledTimes(4);
});

test('English uses pinned ModelScope files and keeps its four voices after deleting Japanese offline', async () => {
  const { models } = setup(async () => 'CN');
  await models.pack('kitten').download();
  const urls = jest.mocked(downloadFile).mock.calls.map(([{ url }]) => url);
  expect(urls).toHaveLength(4);
  expect(
    urls.every((url) =>
      url.startsWith(
        'https://www.modelscope.cn/models/KittenML/kitten-tts-2-pico/resolve/df909c3a9a04318ebb9698a31ea7719d8e6b0b30/',
      ),
    ),
  ).toBe(true);
  expect(urls).toContainEqual(expect.stringMatching(/\/g2p\/cmu_misaki_us\.json$/));
  await models.pack('chibi').download();
  await models.dispose();
  jest.mocked(downloadFile).mockClear();
  const region = jest.fn(async (): Promise<NetworkRegion> => 'GLOBAL');
  const restarted = loadModels(region);
  await restarted.pack('chibi').remove();
  const english = restarted.engines.kitten.speech;
  expect(restarted.packages.find((item) => item.id === 'voice-model-kitten')?.voiceCount).toBe(
    VOICE_ENGINE_DEFINITIONS.kitten.voices.length,
  );
  await expect(restarted.engines.chibi.speech.status(signal)).resolves.toBe('needs-model');
  await expect(english.status(signal)).resolves.toBe('ready');
  expect(await english.listVoices('zh-CN', signal)).toMatchObject(
    ['eleanor', 'edith', 'otis', 'frank'].map((id) => ({
      id,
      language: 'en-US',
      modelStatus: 'ready',
    })),
  );
  await restarted.pack('kitten').remove();
  await expect(english.status(signal)).resolves.toBe('needs-model');
  expect(downloadFile).not.toHaveBeenCalled();
  expect(region).not.toHaveBeenCalled();
});

test('English retries the same revision of each origin without changing expected hashes', async () => {
  const { models } = setup(async () => 'CN');
  jest
    .mocked(downloadFile)
    .mockRejectedValueOnce(new FileDownloadError('download', 503))
    .mockRejectedValueOnce(new FileDownloadError('download', 404));
  await models.pack('kitten').download();
  const attempts = jest.mocked(downloadFile).mock.calls.map(([options]) => options);
  expect(attempts[1]?.url).toBe(KITTEN_ASSETS.model.url.replace('huggingface.co', 'hf-mirror.com'));
  for (const attempt of attempts.slice(0, 3)) {
    expect(attempt).toMatchObject({
      bytes: KITTEN_ASSETS.model.bytes,
      sha256: KITTEN_ASSETS.model.sha256,
    });
  }
  expect(attempts.slice(2).map(({ url }) => url)).toEqual(
    Object.values(KITTEN_ASSETS).map((asset) => asset.url),
  );
});

test('global downloads use original files for both language packs', async () => {
  const { models } = setup();
  await models.pack('chibi').download();
  await models.pack('kitten').download();
  expect(jest.mocked(downloadFile).mock.calls.map(([{ url }]) => url)).toEqual(
    [...Object.values(CHIBI_ASSETS), ...Object.values(KITTEN_ASSETS)].map((asset) => asset.url),
  );
});

test('English requires the runtime and releases the installed pack after a failed native call', async () => {
  const { models, native } = setup();
  const english = models.engines.kitten.speech;
  jest.mocked(getVoiceInput).mockReturnValueOnce({
    ...native,
    openKittenSpeech: undefined,
    synthesizeKittenSpeech: undefined,
  } as unknown as ReturnType<typeof getVoiceInput>);
  await expect(english.status(signal)).resolves.toBe('unsupported');
  expect(downloadFile).not.toHaveBeenCalled();
  await models.pack('kitten').download();
  const request = { text: 'Hello', language: 'en-US', signal } as const;
  const tokens = new Uint8Array([0, 50, 10, 0]);
  const style = new Uint8Array(1024);
  const matrix = new Uint8Array(128 + 510 * 1024);
  matrix[0] = 0x93;
  matrix[6] = 1;
  matrix[8] = 118;
  mockArchive = zipSync({ 'otis.npy': matrix }, { level: 0 });
  native.synthesizeKittenSpeech.mockRejectedValueOnce(new Error('inference'));
  await expect(english.speak(request)).rejects.toMatchObject({ code: 'failed' });
  expect(File).toHaveBeenCalledWith(
    `file:///Voice%20Models/${KITTEN_DIRECTORY}/${KITTEN_ASSETS.voices.name}`,
  );
  expect(native.openKittenSpeech).toHaveBeenCalledWith(
    `/Voice Models/${KITTEN_DIRECTORY}/${KITTEN_ASSETS.model.name}`,
  );
  expect(native.synthesizeKittenSpeech).toHaveBeenCalledWith(tokens, style);
  expect(native.closeOfflineSpeech).toHaveBeenCalledTimes(1);
  await models.pack('kitten').remove();
});

test.each(['chibi', 'kitten'] as const)(
  '%s can delete partial files after cancelling and after restart',
  async (id) => {
    const { files, models } = setup();
    const model = models.pack(id);
    let notify!: () => void;
    const second = new Promise<void>((resolve) => {
      notify = resolve;
    });
    jest.mocked(downloadFile).mockImplementation(({ destination, bytes, sha256, signal }) => {
      if (files.size === 0) {
        files.set(destination, { size: bytes!, digest: sha256! });
        return Promise.resolve(destination);
      }
      return new Promise<string>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        notify();
      });
    });
    const download = model.download();
    await second;
    await model.cancel();
    await download;
    expect(files.size).toBe(1);
    expect(model.getState()).toMatchObject({ status: 'not-downloaded', hasLocalFiles: true });
    await models.dispose();
    const restored = loadModels(async () => 'GLOBAL');
    const item = restored.packages.find((entry) => entry.id === `voice-model-${id}`)!;
    await item.status(signal);
    const restarted = item.model;
    expect(restarted.getState()).toMatchObject({ status: 'not-downloaded', hasLocalFiles: true });
    await restarted.remove();
    expect(files.size).toBe(0);
    expect(restarted.getState().hasLocalFiles).toBe(false);
  },
);

test('failed downloads keep a delete action only for files left on disk', async () => {
  const { models, files } = setup();
  const model = models.pack('kitten');
  const error = new FileDownloadError('download');
  jest.mocked(downloadFile).mockRejectedValueOnce(error);
  await expect(model.download()).rejects.toBe(error);
  await expect(models.engines.kitten.speech.status(signal)).resolves.toBe('model-download-failed');
  expect(model.getState()).toMatchObject({ status: 'failed', hasLocalFiles: false });
  const file = KITTEN_ASSETS.model;
  files.set(`file:///Voice%20Models/${KITTEN_DIRECTORY}/${file.name}`, {
    size: file.bytes,
    digest: file.sha256,
  });
  jest.mocked(downloadFile).mockRejectedValueOnce(error);
  await expect(model.download()).rejects.toBe(error);
  expect(model.getState()).toMatchObject({ status: 'failed', hasLocalFiles: true });
  await model.remove();
  expect(files.size).toBe(0);
});

test('a native model load error invalidates only that package and releases the failed open', async () => {
  const getRegion = jest.fn(async (): Promise<NetworkRegion> => 'GLOBAL');
  const { models, native, engine } = setup(getRegion);
  await models.pack('mili-suqing').download();
  await models.pack('mili-linxi').download();
  native.openChibiSpeech.mockRejectedValueOnce({ code: 'ERR_SPEECH_MODEL' });
  await expect(engine.speak({ text: '你好', language: 'zh-CN', signal })).rejects.toMatchObject({
    code: 'model-load-failed',
  });
  expect(native.closeOfflineSpeech).not.toHaveBeenCalled();
  expect(models.pack('mili-suqing').getState()).toMatchObject({
    status: 'failed',
    failure: 'model-load-failed',
    hasLocalFiles: true,
  });
  await expect(engine.status(signal)).resolves.toBe('model-load-failed');
  await expect(engine.status(signal, 'linxi')).resolves.toBe('ready');
  expect(await engine.listVoices('zh-CN', signal)).toMatchObject([
    { id: 'suqing', modelStatus: 'model-load-failed' },
    { id: 'linxi', modelStatus: 'ready' },
    { id: 'luchuan', modelStatus: 'needs-model' },
  ]);
  await expect(engine.speak({ text: '你好', language: 'zh-CN', signal })).rejects.toMatchObject({
    code: 'model-load-failed',
  });
  expect(native.openChibiSpeech).toHaveBeenCalledTimes(1);
  getRegion.mockClear();
  jest.mocked(downloadFile).mockClear();
  await models.pack('mili-suqing').download();
  await expect(engine.status(signal)).resolves.toBe('ready');
  expect(getRegion).not.toHaveBeenCalled();
  expect(downloadFile).not.toHaveBeenCalled();
  await engine.speak({ text: '你好', language: 'zh-CN', signal });
  expect(native.openChibiSpeech).toHaveBeenCalledTimes(2);
  await models.pack('mili-suqing').remove();
  await models.pack('mili-suqing').download();
  await expect(engine.status(signal)).resolves.toBe('ready');
});

test('a missing runtime does not mark a verified language pack corrupt', async () => {
  const { models, native, engine } = setup();
  await models.pack('mili-suqing').download();
  native.openChibiSpeech.mockRejectedValueOnce({ code: 'ERR_SPEECH_RUNTIME' });
  await expect(engine.speak({ text: '你好', language: 'zh-CN', signal })).rejects.toMatchObject({
    code: 'unsupported',
  });
  await expect(engine.status(signal)).resolves.toBe('unsupported');
  expect(models.pack('mili-suqing').getState().status).toBe('ready');
  await models.pack('mili-suqing').remove();
});
