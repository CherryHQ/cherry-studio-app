import { getVoiceInput, type VoiceRecordingResult } from '../../../../../modules/voice-input';
import { createRecordedDictationEngine, normalizeRecordedAudioLevel } from '../recordedDictation';

jest.mock('expo-audio', () => ({
  getRecordingPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  requestRecordingPermissionsAsync: jest.fn(),
}));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'rec-1' }));
jest.mock('expo-file-system', () => ({
  File: class {
    get exists() {
      return false;
    }
    delete() {}
  },
}));
jest.mock('../../../../../modules/voice-input', () => ({ getVoiceInput: jest.fn() }));

describe('normalizeRecordedAudioLevel', () => {
  test('clamps non-finite, zero, and negative levels to 0', () => {
    expect(normalizeRecordedAudioLevel(0)).toBe(0);
    expect(normalizeRecordedAudioLevel(-0.2)).toBe(0);
    expect(normalizeRecordedAudioLevel(Number.NaN)).toBe(0);
    expect(normalizeRecordedAudioLevel(Number.POSITIVE_INFINITY)).toBe(0);
  });

  test('maps quiet noise floor to 0, normal speech into mid-high range, and peaks to 1', () => {
    expect(normalizeRecordedAudioLevel(0.002)).toBe(0);
    const softSpeech = normalizeRecordedAudioLevel(0.05);
    const normalSpeech = normalizeRecordedAudioLevel(0.15);
    expect(softSpeech).toBeGreaterThan(0.5);
    expect(softSpeech).toBeLessThan(0.6);
    expect(normalSpeech).toBeGreaterThan(0.7);
    expect(normalSpeech).toBeLessThan(0.82);
    expect(normalizeRecordedAudioLevel(0.55)).toBe(1);
    expect(normalizeRecordedAudioLevel(1.5)).toBe(1);
  });
});

test('recorded dictation forwards perceptual dB normalized levels for active session only', async () => {
  const handlers = new Map<string, (event: VoiceRecordingResult) => void>();
  const native = {
    start: jest.fn(async () => {}),
    stop: jest.fn(async () => {}),
    cancel: jest.fn(async () => {}),
    addListener: jest.fn((name: string, handler: (event: VoiceRecordingResult) => void) => {
      handlers.set(name, handler);
      return { remove: () => handlers.delete(name) };
    }),
  };
  jest.mocked(getVoiceInput).mockReturnValue(native as unknown as ReturnType<typeof getVoiceInput>);
  const recognize = jest.fn(async () => 'hello');
  const engine = createRecordedDictationEngine(
    {
      runWithSystemPrompt: (op) => op(),
      isPresentingSystemPrompt: () => false,
    },
    async () => 'ready',
    async () => ({ recognize, release: jest.fn(async () => {}) }),
  );
  const levels: number[] = [];
  const controller = new AbortController();
  const session = await engine.start({
    signal: controller.signal,
    language: 'en-US',
    onText: jest.fn(),
    onLevel: (value) => levels.push(value),
  });

  handlers.get('level')?.({ id: 'other', value: 0.2 } as unknown as VoiceRecordingResult);
  handlers.get('level')?.({ id: 'rec-1', value: 0.1 } as unknown as VoiceRecordingResult);
  expect(levels).toHaveLength(1);
  expect(levels[0]).toBeCloseTo(normalizeRecordedAudioLevel(0.1), 5);

  controller.abort();
  await expect(session.result).rejects.toMatchObject({ name: 'AbortError' });
});
