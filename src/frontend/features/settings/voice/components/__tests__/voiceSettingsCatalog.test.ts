import type { VoiceAccountSummary, VoiceModelInfo, VoiceVendorId } from '@/shared/contracts/voice';

import {
  filterVoiceModels,
  resolveVoiceAccount,
  VOICE_ENGINES_BY_CAPABILITY,
  VOICE_VENDOR_IDS,
  VOICE_VENDOR_SETTINGS,
} from '../voiceSettingsCatalog';

test('curates supported engines per capability and includes every voice vendor once', () => {
  expect(VOICE_ENGINES_BY_CAPABILITY).toEqual({
    dictation: [
      'system',
      'sensevoice',
      'openai',
      'volcengine',
      'dashscope',
      'deepseek',
      'openai-compatible',
    ],
    transcription: ['sensevoice', 'system', 'openai', 'deepseek', 'openai-compatible'],
    speech: [
      'system',
      'openai',
      'minimax',
      'volcengine',
      'elevenlabs',
      'deepseek',
      'openai-compatible',
    ],
  });
  expect(VOICE_VENDOR_IDS).toEqual([
    'openai',
    'gemini',
    'volcengine',
    'minimax',
    'dashscope',
    'elevenlabs',
    'deepseek',
    'openai-compatible',
  ]);
  expect(VOICE_VENDOR_IDS.filter((id) => VOICE_VENDOR_SETTINGS[id].chatProvider)).toEqual([
    'openai',
    'gemini',
    'minimax',
    'dashscope',
    'deepseek',
  ]);
});

const model = (
  vendorId: VoiceVendorId,
  capability: VoiceModelInfo['capabilities'][number],
): VoiceModelInfo => ({
  id: capability,
  name: capability,
  vendorId,
  capabilities: [capability],
  source: 'builtin',
});

test('filters by vendor and capability, including batch recognition for OpenAI-compatible dictation', () => {
  const batch = model('openai', 'stt-batch');
  const streaming = model('openai', 'stt-stream');
  const compatibleBatch = model('openai-compatible', 'stt-batch');
  const streamSpeech = model('openai', 'tts-stream');
  const batchSpeech = model('openai', 'tts-batch');
  const call = model('openai', 'realtime-s2s');
  const models = [batch, streaming, compatibleBatch, streamSpeech, batchSpeech, call];
  expect(filterVoiceModels(models, 'openai', 'dictation')).toEqual([streaming]);
  expect(filterVoiceModels(models, 'openai-compatible', 'dictation')).toEqual([compatibleBatch]);
  expect(filterVoiceModels(models, 'openai', 'transcription')).toEqual([batch]);
  expect(filterVoiceModels(models, 'openai', 'speech')).toEqual([streamSpeech, batchSpeech]);
  expect(filterVoiceModels(models, 'openai', 'call')).toEqual([call]);
});

test('prefers a standalone override and reveals the matching chat provider when the override is cleared', () => {
  const chat: VoiceAccountSummary = {
    vendorId: 'minimax',
    source: 'chat-provider',
    providerId: 'my-minimax',
    providerName: 'My MiniMax',
    region: 'global',
    capabilities: ['tts-stream'],
  };
  const standalone: VoiceAccountSummary = {
    vendorId: 'minimax',
    source: 'standalone',
    region: 'cn',
    capabilities: ['tts-stream'],
  };
  expect(resolveVoiceAccount([chat, standalone], 'minimax')).toBe(standalone);
  expect(resolveVoiceAccount([chat], 'minimax')).toBe(chat);
  expect(resolveVoiceAccount([chat, standalone], 'gemini')).toBeUndefined();
});
