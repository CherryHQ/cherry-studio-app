import type {
  AudioTranscriptionInput,
  AudioTranscriptionOptions,
  AudioTranscriptionResult,
  DictationSession,
  SpeechPhase,
  SpeechPlaybackRate,
  SpeechProgress,
  SpeechVoice,
  ModelEngineId,
  VoiceEngineCapabilities,
  VoiceEngineId,
  VoiceEngineStatus,
} from '@/shared/contracts/voice';
import type { AppLanguage } from '@/shared/utils/languages';

import type { VoiceModel } from './voiceModel';

export type DictationStart = {
  language: AppLanguage;
  /** Aborting discards capture and rejects the session result. */
  signal: AbortSignal;
  onText(text: string): void;
  onLevel(level: number): void;
  onTranscribing?(): void;
};

/** One way of turning speech into text. Adapters own their native resources and permissions. */
export interface DictationEngine {
  status(signal: AbortSignal): Promise<VoiceEngineStatus>;
  /** Resolves once capture has started. */
  start(input: DictationStart): Promise<DictationSession>;
}

export type SpeechPlaybackControls = {
  pause(): void;
  resume(): SpeechPhase | void;
  /** Updates speed in place, preserving pause state and position. */
  setPlaybackRate?(rate: SpeechPlaybackRate): void;
};

export type SpeechPlaybackCallbacks = {
  onPhase(phase: SpeechPhase): void;
  onProgress(progress: SpeechProgress): void;
  onControls(controls: SpeechPlaybackControls | null): void;
  onInterrupted?(): void;
};

export type SpeechRequest = {
  /** Android/iOS background admission state or live getter evaluated when configuring audio mode. */
  backgroundPlayback?: boolean | (() => boolean);
  /** Plain prose; the runtime has already removed Markdown. */
  text: string;
  language: AppLanguage;
  /** Voice for this audition only. Undefined uses the saved preference. */
  voiceId?: string;
  /** Live preference for regular reading. Auditions omit it and use the default rate. */
  getPlaybackRate?(): SpeechPlaybackRate;
  /** Aborting stops output and rejects. */
  signal: AbortSignal;
  /** Optional lifecycle and progress hooks for playback UI. */
  playback?: SpeechPlaybackCallbacks;
};

/** One way of reading text aloud. */
export interface SpeechEngine {
  status(signal: AbortSignal): Promise<VoiceEngineStatus>;
  listVoices(language: AppLanguage, signal: AbortSignal): Promise<SpeechVoice[]>;
  /** Resolves when the whole text has been read. */
  speak(input: SpeechRequest): Promise<void>;
}

export interface TranscriptionEngine {
  transcribePrivate?(
    uri: string,
    options: AudioTranscriptionOptions & { signal: AbortSignal },
  ): Promise<{ text: string; durationSeconds: number }>;
  status(signal: AbortSignal): Promise<VoiceEngineStatus>;
  run(
    input: AudioTranscriptionInput,
    options: AudioTranscriptionOptions & { signal: AbortSignal },
  ): Promise<AudioTranscriptionResult>;
}

type EngineByCapability = {
  dictation: DictationEngine;
  speech: SpeechEngine;
  transcription: TranscriptionEngine;
};

/** Each engine binds its declared capabilities and owns its optional download. */
export type RegisteredVoiceEngines = {
  [E in VoiceEngineId]: Pick<EngineByCapability, VoiceEngineCapabilities<E>> &
    (E extends ModelEngineId
      ? { model: VoiceModel; modelStatus(signal: AbortSignal): Promise<VoiceEngineStatus> }
      : unknown);
};

export type VoiceEngines = Partial<Record<VoiceEngineId, Partial<EngineByCapability>>>;
