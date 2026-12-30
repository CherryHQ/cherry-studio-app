import {
  DEFAULT_DOCUMENT_PARSER_MODE,
  normalizeOcrEngine,
} from '@/shared/contracts/fileAttachment';
import {
  SPEECH_ENGINES,
  speechVoicePreference,
  type SpeechVoicePreference,
  VOICE_ENGINE_DEFINITIONS,
  normalizeSpeechPlaybackRate,
  SPEECH_PLAYBACK_RATE_PREFERENCE,
} from '@/shared/contracts/voice';
import { normalizeAssistantMessageToolbarConfig } from '@/shared/data/types/assistantMessageToolbar';

import {
  FONT_SIZE_STEPS,
  type FontSizeStep,
  PreferenceDefaults,
  type PreferenceKeyType,
  type PreferenceSchema,
} from './preferenceSchema';
import { ThemeMode } from './preferenceTypes';
import { normalizeNavigationPinnedTabs, resolveModelWebToolsPreference } from './preferenceUtils';

export type PreferenceValueNormalizerMap = {
  readonly [K in PreferenceKeyType]?: (value: unknown) => PreferenceSchema[K];
};

const SPEECH_NORMALIZERS = Object.fromEntries(
  SPEECH_ENGINES.map((engine) => {
    const definition = VOICE_ENGINE_DEFINITIONS[engine];
    const key = speechVoicePreference(engine);
    return [
      key,
      (value: unknown) => {
        if (definition.setup === 'system') return typeof value === 'string' ? value : '';
        return definition.voices.find((voice) => voice.id === value)?.id ?? PreferenceDefaults[key];
      },
    ];
  }),
) as Pick<PreferenceValueNormalizerMap, SpeechVoicePreference>;

/**
 * Runtime normalization registry for constrained/structured DB-backed preferences.
 * Applied uniformly on DB load and writes inside `PreferenceService` so malformed or
 * legacy persisted values never leak into consumers as trusted `PreferenceSchema[K]`.
 */
export const PREFERENCE_VALUE_NORMALIZERS = {
  [SPEECH_PLAYBACK_RATE_PREFERENCE]: normalizeSpeechPlaybackRate,
  'ui.chat.assistant_toolbar_actions': normalizeAssistantMessageToolbarConfig,
  'chat.web_search.model_tools': resolveModelWebToolsPreference,
  'file.ocr.engine': normalizeOcrEngine,
  'file.document_parser.mode': (value) =>
    value === 'anydoc' || value === 'builtin' || value === 'deepseek'
      ? value
      : DEFAULT_DOCUMENT_PARSER_MODE,
  'ui.font_size_step': (value) =>
    FONT_SIZE_STEPS.includes(value as FontSizeStep)
      ? (value as FontSizeStep)
      : PreferenceDefaults['ui.font_size_step'],
  'ui.theme_mode': (value) =>
    value === ThemeMode.light || value === ThemeMode.dark || value === ThemeMode.system
      ? value
      : PreferenceDefaults['ui.theme_mode'],
  'ui.sidebar.recent_view_mode': (value) =>
    value === 'agents' || value === 'sessions'
      ? value
      : PreferenceDefaults['ui.sidebar.recent_view_mode'],
  ...SPEECH_NORMALIZERS,
  'app.feedback.shake_hint_decision': (value) =>
    value === 'unseen' || value === 'accepted' || value === 'ignored'
      ? value
      : PreferenceDefaults['app.feedback.shake_hint_decision'],
  'chat.web_search.compression.method': (value) =>
    value === 'none' || value === 'cutoff'
      ? value
      : PreferenceDefaults['chat.web_search.compression.method'],
  'ui.navigation.pinned_tabs': normalizeNavigationPinnedTabs,
} as const satisfies PreferenceValueNormalizerMap;

export function normalizePreferenceValue<K extends PreferenceKeyType>(
  key: K,
  value: unknown,
): PreferenceSchema[K] {
  if (!Object.hasOwn(PREFERENCE_VALUE_NORMALIZERS, key)) {
    return value as PreferenceSchema[K];
  }
  const normalizer = (
    PREFERENCE_VALUE_NORMALIZERS as {
      readonly [P in PreferenceKeyType]?: (raw: unknown) => PreferenceSchema[P];
    }
  )[key];
  return normalizer ? normalizer(value) : (value as PreferenceSchema[K]);
}
