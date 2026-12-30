import type { FileEntry, FileEntryId } from '@/shared/data/types/file';

/** Engines a capability can run on. Each engine is one adapter under `backend/services/voice`. */
export const VOICE_ENGINES = [
  'system',
  'sensevoice',
  'mili',
  'chibi',
  'kitten',
  'deepseek',
] as const;
export type VoiceEngineId = (typeof VOICE_ENGINES)[number];

/** Dictation captures speech; transcription reads audio files; speech reads text aloud. */
export type VoiceCapability = 'dictation' | 'speech' | 'transcription';

export type VoiceEngineDefinition = {
  readonly capabilities: readonly VoiceCapability[];
  readonly automaticSelection: boolean;
  readonly setup: 'system' | 'model' | 'provider';
};

const OFFLINE_READING = {
  capabilities: ['speech'],
  automaticSelection: false,
  setup: 'model',
} as const;

export const VOICE_ENGINE_DEFINITIONS = {
  system: {
    capabilities: ['dictation', 'transcription', 'speech'],
    automaticSelection: true,
    setup: 'system',
  },
  sensevoice: {
    capabilities: ['dictation', 'transcription'],
    automaticSelection: true,
    setup: 'model',
  },
  mili: OFFLINE_READING,
  chibi: OFFLINE_READING,
  kitten: OFFLINE_READING,
  deepseek: {
    capabilities: ['dictation', 'transcription', 'speech'],
    automaticSelection: false,
    setup: 'provider',
  },
} as const satisfies Record<VoiceEngineId, VoiceEngineDefinition>;

export function voiceEnginesForCapability(capability: VoiceCapability): readonly VoiceEngineId[] {
  return VOICE_ENGINES.filter((engine) =>
    (VOICE_ENGINE_DEFINITIONS[engine].capabilities as readonly VoiceCapability[]).includes(
      capability,
    ),
  );
}

export function automaticVoiceEnginesForCapability(
  capability: VoiceCapability,
): readonly VoiceEngineId[] {
  return voiceEnginesForCapability(capability).filter(
    (engine) => VOICE_ENGINE_DEFINITIONS[engine].automaticSelection,
  );
}

/** Dictation is opt-in; speech finds a supported engine; transcription defaults to SenseVoice. */
export const VOICE_ENGINE_PREFERENCE = {
  dictation: 'feature.voice.dictation_engine',
  speech: 'feature.voice.speech_engine',
  transcription: 'feature.voice.transcription_engine',
} as const satisfies Record<VoiceCapability, string>;

/** `needs-setup` requires device configuration; `needs-service` needs cloud credentials. */
export type VoiceEngineStatus =
  | 'ready'
  | 'needs-setup'
  | 'needs-model'
  | 'needs-service'
  | 'unsupported';

export type VoiceModelState = {
  status:
    | 'not-downloaded'
    | 'checking'
    | 'downloading'
    | 'verifying'
    | 'ready'
    | 'removing'
    | 'failed';
  receivedBytes: number;
  totalBytes: number;
  /** Files owned by this package, excluding the pronunciation data shared by other voices. */
  hasLocalFiles: boolean;
  failure?: 'download' | 'verification' | 'storage' | 'load';
};

/** One optional offline voice package. Its transfer outlives settings navigation. */
export interface VoiceModelModule {
  getState(): VoiceModelState;
  subscribe(listener: () => void): () => void;
  refresh(): Promise<void>;
  download(): Promise<void>;
  cancel(): Promise<void>;
  remove(): Promise<void>;
}

export type SpeechVoice = { id: string; name: string; language?: string; downloaded?: boolean };

export const OFFLINE_SPEECH_VOICES = {
  mili: [
    { id: 'suqing', name: '苏晴', language: 'zh-CN' },
    { id: 'linxi', name: '林溪', language: 'zh-CN' },
    { id: 'luchuan', name: '陆川', language: 'zh-CN' },
  ],
  chibi: [
    { id: 'yamato', name: 'Yamato', language: 'ja-JP' },
    { id: 'mio', name: 'Mio', language: 'ja-JP' },
  ],
  kitten: [
    { id: 'eleanor', name: 'Eleanor', language: 'en-US' },
    { id: 'edith', name: 'Edith', language: 'en-US' },
    { id: 'otis', name: 'Otis', language: 'en-US' },
    { id: 'frank', name: 'Frank', language: 'en-US' },
  ],
} as const;

export type OfflineSpeechEngine = keyof typeof OFFLINE_SPEECH_VOICES;
export type OfflineSpeechVoiceId<E extends OfflineSpeechEngine> =
  (typeof OFFLINE_SPEECH_VOICES)[E][number]['id'];

export type MiliSpeechVoiceId = OfflineSpeechVoiceId<'mili'>;

export function isOfflineSpeechEngine(engine: VoiceEngineId): engine is OfflineSpeechEngine {
  return Object.hasOwn(OFFLINE_SPEECH_VOICES, engine);
}

export function isOfflineSpeechVoice<E extends OfflineSpeechEngine>(
  engine: E,
  value: unknown,
): value is OfflineSpeechVoiceId<E> {
  return OFFLINE_SPEECH_VOICES[engine].some((voice) => voice.id === value);
}

export const DEEPSEEK_SPEECH_VOICES = [
  { id: 'stella', name: 'Stella' },
  { id: 'tide', name: 'Tide' },
] as const;
export type DeepseekSpeechVoiceId = (typeof DEEPSEEK_SPEECH_VOICES)[number]['id'];
export const DEFAULT_DEEPSEEK_SPEECH_VOICE: DeepseekSpeechVoiceId = 'stella';

export function isDeepseekSpeechVoiceId(value: unknown): value is DeepseekSpeechVoiceId {
  return DEEPSEEK_SPEECH_VOICES.some((voice) => voice.id === value);
}

export function normalizeDeepseekSpeechVoice(value: unknown): DeepseekSpeechVoiceId {
  return isDeepseekSpeechVoiceId(value) ? value : DEFAULT_DEEPSEEK_SPEECH_VOICE;
}

export const SPEECH_PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;
export type SpeechPlaybackRate = (typeof SPEECH_PLAYBACK_RATES)[number];
export const DEFAULT_SPEECH_PLAYBACK_RATE: SpeechPlaybackRate = 1;
export const SPEECH_PLAYBACK_RATE_PREFERENCE = 'feature.voice.speech_playback_rate';

export function normalizeSpeechPlaybackRate(value: unknown): SpeechPlaybackRate {
  return SPEECH_PLAYBACK_RATES.find((rate) => rate === value) ?? DEFAULT_SPEECH_PLAYBACK_RATE;
}

export function formatSpeechPlaybackRate(rate: SpeechPlaybackRate): string {
  return `${rate}×`;
}

export type VoiceRequestOptions = { signal?: AbortSignal };

export type AudioTranscriptionInput = {
  fileEntryId: FileEntryId;
  /** UI chooses the source folder; Agent tools use their captured workspace. */
  folderId?: string | null;
};

export type AudioTranscriptionProgress = { completedSeconds: number; totalSeconds: number };
export type AudioTranscriptionOptions = VoiceRequestOptions & {
  /** Optional captions use the actual decoder windows, not inferred word times. */
  subtitles?: boolean;
  /** Caller identity, such as the Agent tool call, for live progress presentation. */
  key?: string;
  /** Reject execution if the engine advertised by the caller is no longer selected. */
  expectedEngine?: VoiceEngineId;
  onProgress?: (progress: AudioTranscriptionProgress) => void;
};
export type AudioTranscriptionResult = { entry: FileEntry; durationSeconds: number };

export type DictationOptions = VoiceRequestOptions & {
  expectedEngine?: VoiceEngineId;
  /** The whole transcript so far; engines without live results call it once with the final text. */
  onText?: (text: string) => void;
  /** Input level from 0 to 1 while capturing. */
  onLevel?: (level: number) => void;
  /** Capture ended automatically and the engine is producing the final text. */
  onTranscribing?: () => void;
};

export interface DictationSession {
  /** Settles after `stop()`, an engine-initiated end, abort or failure. */
  readonly result: Promise<string>;
  /** Ends capture and keeps what was said. Aborting the start signal discards it instead. */
  stop(): void;
}

export type SpeechPhase = 'preparing' | 'playing' | 'paused';

export type SpeechSourceRef =
  | { kind: 'local'; sessionId: string }
  | { kind: 'desktop'; connectionId: string; sessionId: string };

export type SpeechMetadata = {
  title?: string;
  subtitle?: string;
  source?: SpeechSourceRef;
};

export type SpeechProgress = {
  completedChunks: number;
  totalChunks: number;
};

/**
 * Privacy-safe localized labels published to system media surfaces (lock screen, notification
 * shade, control center). Keep titles generic; never pass conversation titles or message prose.
 */
export type SpeakSystemLabels = {
  title: string;
  subtitle: string;
  channelName: string;
  play: string;
  pause: string;
  stop: string;
  deepLinkUrl?: string;
};

export type SpeakOptions = VoiceRequestOptions & {
  expectedEngine?: VoiceEngineId;
  /** Caller identity of the text being read, for example a message id. */
  key?: string;
  /** Defaults to Markdown. Use plainText for prose that has already been extracted. */
  inputFormat?: 'markdown' | 'plainText';
  /** Foreground settings audition with a request-scoped voice. Empty voiceId means system default. */
  preview?: { engine: VoiceEngineId; voiceId: string };
  /** In-app conversation and agent presentation for the reading capsule. */
  metadata?: SpeechMetadata;
  /** Localized system media controls for an opted-in background reading. */
  systemLabels?: SpeakSystemLabels;
};

export type SpeechStopTarget = {
  key?: string;
  source?: SpeechSourceRef;
};

export function isSameSpeechSource(
  a: SpeechSourceRef | undefined,
  b: SpeechSourceRef | undefined,
): boolean {
  if (!a || !b || a.kind !== b.kind || a.sessionId !== b.sessionId) return false;
  return a.kind === 'local' || (b.kind === 'desktop' && a.connectionId === b.connectionId);
}

export type VoiceActivity =
  | { kind: 'idle' }
  | { kind: 'dictating' }
  | {
      kind: 'transcribing';
      fileEntryId: FileEntryId | null;
      key?: string;
      progress?: AudioTranscriptionProgress;
    }
  | {
      kind: 'speaking';
      key: string | null;
      phase: SpeechPhase;
      preview?: true;
      metadata?: SpeechMetadata;
      progress?: SpeechProgress;
    };

export type VoiceErrorCode =
  | 'unsupported'
  | 'not-configured'
  | 'service-not-configured'
  | 'recognition-not-configured'
  | 'offline-recognition-unavailable'
  | 'model-not-downloaded'
  | 'model-load-failed'
  | 'permission-denied'
  | 'permission-blocked'
  | 'invalid-voice'
  | 'busy'
  | 'no-speech'
  | 'invalid-audio'
  | 'audio-too-long'
  | 'file-too-large'
  | 'file-unavailable'
  | 'failed';

export class VoiceError extends Error {
  constructor(
    readonly code: VoiceErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'VoiceError';
  }
}

/**
 * Device voice input and output. Dictation and speech follow the user's engine settings.
 * File transcription defaults to SenseVoice and can use the system's on-device recognizer.
 * One voice operation runs at a time. Backgrounding ends live capture/playback; file work follows its caller's abort signal.
 */
export interface VoiceModule {
  /** Shared by dictation and audio-file transcription. */
  readonly localModel: VoiceModelModule;
  /** Mandarin has a file per voice. Japanese and English each ship all voices together. */
  readonly speechModels: Readonly<
    Record<MiliSpeechVoiceId | Exclude<OfflineSpeechEngine, 'mili'>, VoiceModelModule>
  >;
  getTranscriptionStatus(options?: VoiceRequestOptions): Promise<VoiceEngineStatus>;
  getReadyTranscriptionEngine(options?: VoiceRequestOptions): Promise<VoiceEngineId | null>;
  /** Creates a managed text document; an explicitly selected cloud engine uploads audio windows. */
  transcribeAudio(
    input: AudioTranscriptionInput,
    options?: AudioTranscriptionOptions,
  ): Promise<AudioTranscriptionResult>;
  getEngineStatus(
    capability: VoiceCapability,
    engine: VoiceEngineId,
    options?: VoiceRequestOptions,
  ): Promise<VoiceEngineStatus>;
  /** Dictation requires a choice; transcription defaults to SenseVoice; speech finds support. */
  getEffectiveEngine(
    capability: VoiceCapability,
    options?: VoiceRequestOptions,
  ): Promise<VoiceEngineId | null>;
  listVoices(engine: VoiceEngineId, options?: VoiceRequestOptions): Promise<SpeechVoice[]>;
  /** Resolves once capture has started; a running speech stops first. Rejects `busy` when dictating. */
  startDictation(options?: DictationOptions): Promise<DictationSession>;
  /**
   * Reads Markdown or plain prose aloud, replacing a running speech; rejects `busy` during dictation.
   * Resolves when reading finishes or is stopped.
   */
  speak(text: string, options?: SpeakOptions): Promise<void>;
  pauseSpeaking(): void;
  resumeSpeaking(): void;
  togglePauseSpeaking(): void;
  /** Stops the current reading, optionally filtering by caller key or conversation source. */
  stopSpeaking(match?: SpeechStopTarget): void;
  getActivity(): VoiceActivity;
  subscribeActivity(listener: () => void): () => void;
}
