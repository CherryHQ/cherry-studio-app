import type { TextKey } from '@/frontend/i18n';
import { VoiceError, type VoiceErrorCode } from '@/shared/contracts/voice';

const VOICE_ERROR_KEYS = {
  'service-not-configured': 'voice.error.serviceNotConfigured',
  unsupported: 'voice.error.unsupported',
  'not-configured': 'voice.error.notConfigured',
  'offline-recognition-unavailable': 'voice.error.offlineRecognitionUnavailable',
  'recognition-not-configured': 'settings.voice.dictation.setupRequired',
  'model-not-downloaded': 'voice.error.modelNotDownloaded',
  'model-download-failed': 'settings.voice.model.downloadFailed',
  'model-verification-failed': 'settings.voice.model.verificationFailed',
  'model-storage-failed': 'settings.voice.model.storageFailed',
  'model-load-failed': 'settings.voice.model.loadFailed',
  'permission-denied': 'voice.error.permissionDenied',
  'permission-blocked': 'voice.error.permissionDenied',
  'invalid-voice': 'voice.error.invalidVoice',
  busy: 'voice.error.busy',
  'no-speech': 'voice.error.noSpeech',
  failed: 'voice.error.failed',
  'invalid-audio': 'voice.error.invalidAudio',
  'audio-too-long': 'voice.error.audioTooLong',
  'file-too-large': 'voice.error.fileTooLarge',
  'file-unavailable': 'filePreview.unavailable',
} as const satisfies Record<VoiceErrorCode, TextKey>;

/** Labels come from closed codes; backend messages are diagnostics only. */
export function voiceErrorLabelKey(error: unknown): TextKey {
  if (!(error instanceof VoiceError)) return VOICE_ERROR_KEYS.failed;
  return error.provider?.setupMessage ?? voiceErrorCodeLabelKey(error.code);
}

/** Persisted tool outcomes carry a code, not an Error instance. */
export function voiceErrorCodeLabelKey(code: unknown): TextKey {
  return typeof code === 'string' && Object.hasOwn(VOICE_ERROR_KEYS, code)
    ? VOICE_ERROR_KEYS[code as VoiceErrorCode]
    : VOICE_ERROR_KEYS.failed;
}
