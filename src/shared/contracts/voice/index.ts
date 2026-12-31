import type { FileEntry, FileEntryId } from '@/shared/data/types/file';

export type VoiceCapability = 'dictation' | 'speech' | 'transcription';
export type SpeechVoice = {
  id: string;
  name: string;
  language?: string;
  modelStatus?: VoiceModelStatus;
};

type VoiceEngineDefinition = {
  capabilities: readonly VoiceCapability[];
  /** Engines with fixed speech voices use the first preset by default. */
  voices?: readonly [SpeechVoice, ...SpeechVoice[]];
} & (
  | { setup: 'system' }
  | {
      setup: 'model';
      model: { id: string; name: string; purpose: string };
    }
  | {
      setup: 'provider';
      provider: {
        id: string;
        name: string;
        setupMessage: string;
        transcriptionDescription: string;
      };
    }
);

/** Ordered public catalog. Native bindings, files and credentials stay in the backend. */
export const VOICE_ENGINE_DEFINITIONS = {
  system: {
    capabilities: ['dictation', 'transcription', 'speech'],
    setup: 'system',
  },
  sensevoice: {
    capabilities: ['dictation', 'transcription'],
    setup: 'model',
    model: {
      id: 'voice-model',
      name: 'SenseVoiceSmall',
      purpose: 'settings.voice.model.recognition',
    },
  },
  mili: {
    capabilities: ['speech'],
    setup: 'model',
    model: { id: 'voice-model-mili', name: 'mili-tts', purpose: 'settings.voice.model.speech' },
    voices: [
      { id: 'suqing', name: '苏晴', language: 'zh-CN' },
      { id: 'linxi', name: '林溪', language: 'zh-CN' },
      { id: 'luchuan', name: '陆川', language: 'zh-CN' },
    ],
  },
  chibi: {
    capabilities: ['speech'],
    setup: 'model',
    model: { id: 'voice-model-chibi', name: 'chibi-tts', purpose: 'settings.voice.model.japanese' },
    voices: [
      { id: 'yamato', name: 'Yamato', language: 'ja-JP' },
      { id: 'mio', name: 'Mio', language: 'ja-JP' },
    ],
  },
  kitten: {
    capabilities: ['speech'],
    setup: 'model',
    model: {
      id: 'voice-model-kitten',
      name: 'KittenTTS 2 Pico',
      purpose: 'settings.voice.model.english',
    },
    voices: [
      { id: 'eleanor', name: 'Eleanor', language: 'en-US' },
      { id: 'edith', name: 'Edith', language: 'en-US' },
      { id: 'otis', name: 'Otis', language: 'en-US' },
      { id: 'frank', name: 'Frank', language: 'en-US' },
    ],
  },
  deepseek: {
    capabilities: ['dictation', 'transcription', 'speech'],
    setup: 'provider',
    provider: {
      id: 'deepseek',
      name: 'DeepSeek',
      setupMessage: 'deepseek.setupRequired',
      transcriptionDescription: 'deepseek.transcriptionDescription',
    },
    voices: [
      { id: 'stella', name: 'Stella' },
      { id: 'tide', name: 'Tide' },
    ],
  },
} as const satisfies Record<string, VoiceEngineDefinition>;

type Definitions = typeof VOICE_ENGINE_DEFINITIONS;
export type VoiceEngineId = keyof Definitions;
export type VoiceEngineCapabilities<E extends VoiceEngineId> =
  Definitions[E]['capabilities'][number];
type VoiceEngineFor<C extends VoiceCapability> = {
  [E in VoiceEngineId]: C extends VoiceEngineCapabilities<E> ? E : never;
}[VoiceEngineId];
export type SpeechEngineId = VoiceEngineFor<'speech'>;
export type OfflineSpeechEngine = Extract<SpeechEngineId, ModelEngineId>;
export type SpeechVoicePreference<E extends SpeechEngineId = SpeechEngineId> =
  `feature.voice.${E}_voice`;
export const VOICE_ENGINES = Object.keys(VOICE_ENGINE_DEFINITIONS) as readonly VoiceEngineId[];

export function voiceEnginesForCapability<C extends VoiceCapability>(capability: C) {
  return VOICE_ENGINES.filter((engine): engine is VoiceEngineFor<C> =>
    (VOICE_ENGINE_DEFINITIONS[engine].capabilities as readonly VoiceCapability[]).includes(
      capability,
    ),
  );
}

export const SPEECH_ENGINES = voiceEnginesForCapability('speech');
export const OFFLINE_SPEECH_ENGINES = SPEECH_ENGINES.filter(
  (id): id is OfflineSpeechEngine => VOICE_ENGINE_DEFINITIONS[id].setup === 'model',
);

export function isSpeechEngine(engine: VoiceEngineId): engine is SpeechEngineId {
  return SPEECH_ENGINES.some((id) => id === engine);
}

/** System voices are discovered on the device. An empty ID selects its default. */
export function isSpeechVoiceId(engine: SpeechEngineId, value: unknown): value is string {
  const definition = VOICE_ENGINE_DEFINITIONS[engine];
  return (
    typeof value === 'string' &&
    (definition.setup === 'system' || definition.voices.some(({ id }) => id === value))
  );
}

export function speechVoicePreference<E extends SpeechEngineId>(
  engine: E,
): SpeechVoicePreference<E> {
  return `feature.voice.${engine}_voice`;
}

export function voiceEngineLabelKey(engine: VoiceEngineId) {
  return `settings.voice.engine.${engine}` as const;
}

export function voiceProvider(engine: VoiceEngineId) {
  const definition = VOICE_ENGINE_DEFINITIONS[engine];
  return definition?.setup === 'provider' ? definition.provider : undefined;
}

/** Only system speech can start without an explicit speech engine choice. */
export const DEFAULT_SPEECH_ENGINE = 'system' satisfies VoiceEngineFor<'speech'>;
export const DEFAULT_TRANSCRIPTION_ENGINE = 'sensevoice' satisfies VoiceEngineFor<'transcription'>;
export const VOICE_ENGINE_PREFERENCE = {
  dictation: 'feature.voice.dictation_engine',
  speech: 'feature.voice.speech_engine',
  transcription: 'feature.voice.transcription_engine',
} as const satisfies Record<VoiceCapability, string>;

const MODEL_FAILURES = [
  'model-download-failed',
  'model-verification-failed',
  'model-storage-failed',
  'model-load-failed',
] as const;
type VoiceModelFailure = (typeof MODEL_FAILURES)[number];
export type VoiceModelStatus = 'ready' | 'needs-model' | VoiceModelFailure;

export function isVoiceModelFailure(value: unknown): value is VoiceModelFailure {
  return MODEL_FAILURES.some((code) => code === value);
}

/** `needs-setup` requires device configuration; `needs-service` needs cloud credentials. */
export type VoiceEngineStatus = VoiceModelStatus | 'needs-setup' | 'needs-service' | 'unsupported';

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
  /** Includes partial downloads and corrupt files that can be removed. */
  hasLocalFiles: boolean;
  failure?: VoiceModelFailure;
};

/** One optional offline voice package. Its transfer outlives settings navigation. */
export interface VoiceModelModule {
  getState(): VoiceModelState;
  subscribe(listener: () => void): () => void;
  download(): Promise<void>;
  cancel(): Promise<void>;
  remove(): Promise<void>;
}

export type ModelEngineId = {
  [E in VoiceEngineId]: Definitions[E]['setup'] extends 'model' ? E : never;
}[VoiceEngineId];

export const MODEL_ENGINES = VOICE_ENGINES.filter(
  (id): id is ModelEngineId => VOICE_ENGINE_DEFINITIONS[id].setup === 'model',
);

/** A model can expose separate downloads for individual voices. */
export type VoiceModelPackage = {
  readonly id: string;
  readonly name: string;
  readonly purpose: Definitions[ModelEngineId]['model']['purpose'];
  readonly voiceCount?: number;
  readonly model: VoiceModelModule;
  status(signal: AbortSignal): Promise<VoiceEngineStatus>;
};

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
  | VoiceModelFailure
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
  readonly provider?: ReturnType<typeof voiceProvider>;

  constructor(
    readonly code: VoiceErrorCode,
    message: string,
    options?: { cause?: unknown; engine?: VoiceEngineId },
  ) {
    super(message, options);
    this.name = 'VoiceError';
    if (code === 'service-not-configured' && options?.engine)
      this.provider = voiceProvider(options.engine);
  }
}

/**
 * Device voice input and output. Dictation and speech follow the user's engine settings.
 * File transcription defaults to SenseVoice and can use the system's on-device recognizer.
 * One voice operation runs at a time. Backgrounding ends live capture/playback; file work follows its caller's abort signal.
 */
export interface VoiceModule {
  readonly modelPackages: readonly VoiceModelPackage[];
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
