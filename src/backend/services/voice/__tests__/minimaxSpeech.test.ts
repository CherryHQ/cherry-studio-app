import type { SpeechRequest } from '../engines';
import { createMinimaxSpeech } from '../minimaxSpeech';

const mockProvider = jest.fn();
const mockResolveKey = jest.fn();
const mockRequest = jest.fn();
const mockClient = jest.fn((_config: object) => ({ request: mockRequest }));
const mockPlay = jest.fn(
  async (
    _request: SpeechRequest,
    chunks: string[],
    synthesize: (text: string, signal: AbortSignal) => Promise<Uint8Array>,
  ) => {
    mockBytes(await synthesize(chunks[0]!, _request.signal));
  },
);
const mockBytes = jest.fn();

jest.mock('@cherrystudio/ai-runtime/provider', () => ({
  getBaseUrl: (provider: { baseUrl: string }) => provider.baseUrl,
}));
jest.mock('@/backend/data/services/ProviderService', () => ({
  providerService: {
    getByProviderId: (id: string) => mockProvider(id),
    resolveApiKey: (id: string) => mockResolveKey(id),
    listApiKeys: async () => ({ keys: [{ key: 'test' }] }),
  },
}));
jest.mock('@/backend/services/http', () => ({
  createHttpClient: (config: object) => mockClient(config),
}));
jest.mock('../playSynthesizedSpeech', () => ({
  playSynthesizedSpeech: (...args: Parameters<typeof mockPlay>) => mockPlay(...args),
}));

const input: SpeechRequest = {
  text: 'Hello.',
  language: 'en-US',
  signal: new AbortController().signal,
};

beforeEach(() => {
  jest.clearAllMocks();
  mockResolveKey.mockResolvedValue({ value: 'test' });
});

test.each([
  ['minimax', 'https://api.minimaxi.com'],
  ['minimax-global', 'https://api.minimax.io'],
] as const)(
  'synthesizes with the selected %s account and decodes audio for playback',
  async (id, origin) => {
    mockProvider.mockResolvedValue({
      id,
      isEnabled: true,
      authType: 'api-key',
      baseUrl: origin + '/v1/',
    });
    mockRequest.mockResolvedValue({
      data: { base_resp: { status_code: 0 }, data: { audio: '000aFf' } },
    });
    const engine = createMinimaxSpeech(id);
    await expect(engine.status(input.signal)).resolves.toBe('ready');
    await engine.speak(input);
    expect(mockResolveKey).toHaveBeenCalledWith(id);
    expect(mockClient).toHaveBeenCalledWith(expect.objectContaining({ baseUrl: origin }));
    expect(mockRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        path: '/v1/t2a_v2',
        method: 'POST',
        headers: { Authorization: 'Bearer test' },
        body: expect.objectContaining({
          model: 'speech-2.8-hd',
          text: 'Hello.',
          output_format: 'hex',
          stream: false,
        }),
      }),
    );
    expect(mockBytes).toHaveBeenCalledWith(Uint8Array.of(0, 10, 255));
  },
);

test.each([
  { base_resp: { status_code: 2013 }, data: { audio: '00' } },
  { base_resp: { status_code: 0 }, data: { audio: 'xyz' } },
  { base_resp: { status_code: 0 }, data: null },
])('rejects an unsuccessful or malformed speech response before playback', async (data) => {
  mockProvider.mockResolvedValue({
    id: 'minimax',
    isEnabled: true,
    authType: 'api-key',
    baseUrl: 'https://api.minimaxi.com',
  });
  mockRequest.mockResolvedValue({ data });
  await expect(createMinimaxSpeech('minimax').speak(input)).rejects.toThrow('invalid speech audio');
  expect(mockBytes).not.toHaveBeenCalled();
});

test('does not send credentials from a different configured host', async () => {
  mockProvider.mockResolvedValue({
    id: 'minimax',
    isEnabled: true,
    authType: 'api-key',
    baseUrl: 'https://private.example/v1',
  });
  const engine = createMinimaxSpeech('minimax');
  await expect(engine.status(input.signal)).resolves.toBe('needs-service');
  await expect(engine.speak(input)).rejects.toThrow(
    'Configure the selected MiniMax provider first',
  );
  expect(mockResolveKey).not.toHaveBeenCalled();
  expect(mockRequest).not.toHaveBeenCalled();
});
