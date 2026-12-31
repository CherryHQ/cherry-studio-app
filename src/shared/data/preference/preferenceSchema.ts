/**
 * Every DB-backed preference the mobile app has.
 *
 * Hand-maintained. This used to be generated from desktop's classification.json
 * and carried all 244 desktop keys; mobile preference data is independent of
 * desktop, so a key belongs here only when mobile code reads it.
 *
 * Key naming: `namespace.sub.key_name` — at least two dot-separated segments,
 * each lowercase letters, digits, or underscores. Desktop enforces this with
 * its `data-schema-key/valid-key` ESLint rule, which does not run here; the
 * shape is asserted in `__tests__/preferenceUtils.test.ts` instead.
 */

import {
  DEFAULT_DOCUMENT_PARSER_MODE,
  type DocumentParserMode,
  type OcrEngine,
} from '@/shared/contracts/fileAttachment';
import type { ChatBackground, SidebarBackground } from '@/shared/contracts/profile';
import {
  DEFAULT_SPEECH_PLAYBACK_RATE,
  DEFAULT_TRANSCRIPTION_ENGINE,
  SPEECH_ENGINES,
  isSpeechVoiceId,
  type SpeechEngineId,
  type SpeechVoicePreference,
  speechVoicePreference,
  VOICE_ENGINE_DEFINITIONS,
  SPEECH_PLAYBACK_RATE_PREFERENCE,
  type SpeechPlaybackRate,
  type VoiceEngineId,
} from '@/shared/contracts/voice';
import {
  type AssistantMessageToolbarConfig,
  DEFAULT_ASSISTANT_MESSAGE_TOOLBAR_CONFIG,
} from '@/shared/data/types/assistantMessageToolbar';
import type { DesktopDispatchLastTarget } from '@/shared/data/types/desktopDispatchTool';
import type {
  WebSearchCompressionMethod,
  WebSearchProviderId,
  WebSearchProviderOverrides,
} from '@/shared/data/types/webSearch';

import type { LanguageVarious } from './preferenceTypes';
import { ThemeMode } from './preferenceTypes';

export type ModelWebToolsPreference = 'preferred' | 'fallback' | 'disabled';

export const FONT_SIZE_STEPS = [0, 1, 2] as const;
export type FontSizeStep = (typeof FONT_SIZE_STEPS)[number];

export const NAVIGATION_PINNABLE_TAB_IDS = [
  'agents',
  'marketplace',
  'miniApps',
  'drawings',
  'files',
  'plugins',
  'builtinTools',
  'devices',
] as const;
export type NavigationPinTabId = (typeof NAVIGATION_PINNABLE_TAB_IDS)[number];

export const MINI_APP_DOCK_TAB_PREFIX = 'miniApp:';
export type MiniAppDockTabId = `${typeof MINI_APP_DOCK_TAB_PREFIX}${string}`;
export type NavigationDockPinId = NavigationPinTabId | MiniAppDockTabId;

const VALID_MINI_APP_DOCK_APP_ID = /^[a-z0-9.-]+$/;

export function toMiniAppDockTabId(appId: string): MiniAppDockTabId {
  return `${MINI_APP_DOCK_TAB_PREFIX}${appId}`;
}

export function parseMiniAppDockTabId(id: string): string | null {
  if (!id.startsWith(MINI_APP_DOCK_TAB_PREFIX)) return null;
  const appId = id.slice(MINI_APP_DOCK_TAB_PREFIX.length);
  if (
    !appId ||
    appId.length > 120 ||
    appId.includes('..') ||
    !VALID_MINI_APP_DOCK_APP_ID.test(appId)
  ) {
    return null;
  }
  return appId;
}

export function isMiniAppDockTabId(id: string): id is MiniAppDockTabId {
  return parseMiniAppDockTabId(id) !== null;
}

/** These defaults are delivered by the organization in enterprise profiles. */
export const ENTERPRISE_DEFAULT_MODEL_KEYS = [
  'agent.default_model_id',
  'agent.session_naming.model_id',
  'feature.translate.model_id',
] as const;
export type EnterpriseDefaultModels = Pick<
  PreferenceSchema,
  (typeof ENTERPRISE_DEFAULT_MODEL_KEYS)[number]
>;

type SpeechDefinitions = typeof VOICE_ENGINE_DEFINITIONS;
type SpeechPreferences = {
  [E in SpeechEngineId as SpeechVoicePreference<E>]: SpeechDefinitions[E] extends {
    voices: readonly { id: infer Id extends string }[];
  }
    ? Id
    : string;
};

// A single catalog pass keeps persisted keys, defaults, validation and restore policy together.
function createSpeechPreferences() {
  const defaults: Record<string, string> = {};
  const lifecycle: Record<string, PreferenceLifecycle> = {};
  const normalizers: Record<string, (value: unknown) => string> = {};
  for (const engine of SPEECH_ENGINES) {
    const key = speechVoicePreference(engine);
    const definition = VOICE_ENGINE_DEFINITIONS[engine];
    const fallback = definition.setup === 'system' ? '' : definition.voices[0].id;
    defaults[key] = fallback;
    lifecycle[key] = {
      inherit: 'never',
      restore: definition.setup === 'provider' ? 'portable' : 'keepDeviceValue',
    };
    normalizers[key] = (value) => (isSpeechVoiceId(engine, value) ? value : fallback);
  }
  return { defaults, lifecycle, normalizers } as {
    defaults: SpeechPreferences;
    lifecycle: {
      [E in SpeechEngineId as SpeechVoicePreference<E>]: {
        inherit: 'never';
        restore: SpeechDefinitions[E]['setup'] extends 'provider' ? 'portable' : 'keepDeviceValue';
      };
    };
    normalizers: { [K in keyof SpeechPreferences]: (value: unknown) => SpeechPreferences[K] };
  };
}

const speechPreferences = createSpeechPreferences();
export const SPEECH_VOICE_NORMALIZERS = speechPreferences.normalizers;

export interface PreferenceSchema extends SpeechPreferences {
  /** Device-local opt-in to foreground shake detection and feedback screenshots. */
  'app.feedback.shake_enabled': boolean;
  'app.feedback.shake_hint_decision': 'unseen' | 'accepted' | 'ignored';
  /**
   * Keep the screen awake while a generation or task is running. On by default: the OS
   * suspends the app once the screen auto-locks, which reads to the user as a task that
   * silently died. The lease is dropped as soon as no run is active, or the run is waiting
   * for an approval, so idle auto-lock and battery behaviour are unchanged.
   */
  'app.keep_screen_on.enabled': boolean;
  /** A prompt was reserved in this local profile. Only Agent bindings grant Skill access. */
  'app.skills.suggestions_seen': string[];
  'app.language': LanguageVarious | null;
  'app.onboarding.status':
    | 'unseen'
    | 'welcome'
    | 'privacy'
    | 'pending'
    | 'permissions'
    | 'notifications'
    | 'login'
    | 'skipped'
    | 'completed';
  /** Opt-out switch for anonymous product analytics. Only honoured under the current policy. */
  'app.privacy.data_collection.enabled': boolean;
  /**
   * Disclosure the user was last shown. Both consent answers record it, so whether
   * collection runs is carried by the switch above; anything but the latest version
   * revokes collection and asks again.
   */
  'app.privacy.policy_version': string;
  /** `avatar-file:{uuid}.webp` for a managed avatar image, or a direct image URI. */
  'app.user.avatar': string;
  /**
   * Analytics client identity (UUID). Generated on first use, and replaced by the
   * desktop's own identity when this device pairs with a computer.
   */
  'app.user.id': string;
  'app.user.name': string;

  'app.background_run_guidance.seen': boolean;
  /** Device-local audio opt-in; null means unseen, and only explicit confirmation stores true. */
  'app.background_audio.consent': boolean | null;
  /** Allows iOS to continue explicitly started tasks on this device. */
  'app.ios_continued_processing.enabled': boolean;
  'app.android_background_service.enabled': boolean;

  /** Cherry Live Activities on iOS, independent of system progress and notification delivery. */
  'chat.background_reply.enabled': boolean;
  'chat.notifications.enabled': boolean;
  'chat.notification_sound.enabled': boolean;
  'chat.decision_notifications.enabled': boolean;
  'chat.failure_notifications.enabled': boolean;
  'chat.completion_notifications.enabled': boolean;
  'chat.multi_model.cards_enabled': boolean;
  'chat.process.auto_collapse': boolean;
  'agent.subagents.enabled': boolean;
  'agent.default_model_id': string | null;
  'chat.web_search.compression.cutoff_limit': number;
  'chat.web_search.compression.method': WebSearchCompressionMethod;
  'chat.web_search.default_fetch_urls_provider': WebSearchProviderId;
  'chat.web_search.default_search_keywords_provider': WebSearchProviderId;
  'chat.web_search.max_results': number;
  'chat.web_search.model_tools': ModelWebToolsPreference;
  'chat.web_search.provider_overrides': WebSearchProviderOverrides;
  'chat.input.enter_to_send': boolean;
  'chat.deepseek.safety_check': boolean;

  'desktop.dispatch.last_target': DesktopDispatchLastTarget | null;

  'feature.paintings.default_model_id': string | null;
  'feature.translate.model_id': string | null;
  /** Null disables voice input and keeps the composer's send action. */
  'feature.voice.dictation_engine': VoiceEngineId | null;
  /** Null follows the app language. */
  'feature.voice.dictation_language': LanguageVarious | null;
  /** Null uses system speech. Cloud speech requires an explicit choice. */
  'feature.voice.speech_engine': VoiceEngineId | null;
  [SPEECH_PLAYBACK_RATE_PREFERENCE]: SpeechPlaybackRate;
  /** Device-local background read-aloud toggle; migrated once from legacy audio consent on upgrade. */
  'feature.voice.background_reading': boolean;
  /** Audio files default to SenseVoice independently of the microphone selection. */
  'feature.voice.transcription_engine': VoiceEngineId;
  /** Null follows the app language; independent of microphone dictation. */
  'feature.voice.transcription_language': LanguageVarious | null;

  'file.document_parser.mode': DocumentParserMode;
  'file.ocr.engine': OcrEngine;
  'file.export.watermark_enabled': boolean;

  'agent.session_naming.enabled': boolean;
  'agent.session_naming.model_id': string | null;

  'ui.chat.assistant_toolbar_actions': AssistantMessageToolbarConfig;
  'ui.chat.background': ChatBackground | null;
  'ui.chat.long_press_actions': boolean;
  'ui.font_size_step': FontSizeStep;
  'ui.haptics.enabled': boolean;
  'ui.navigation.pinned_tabs': NavigationDockPinId[];
  'ui.sidebar.background': SidebarBackground;
  /** The user hid the sidebar a wide window would otherwise keep beside the content. */
  'ui.sidebar.collapsed': boolean;
  'ui.sidebar.recent_view_mode': 'agents' | 'sessions';
  'ui.sidebar.session_tree_enabled': boolean;
  'ui.theme_mode': ThemeMode;
}

export const PreferenceDefaults = {
  'app.feedback.shake_enabled': false,
  'app.feedback.shake_hint_decision': 'unseen',
  'app.keep_screen_on.enabled': true,
  'app.skills.suggestions_seen': [],
  'app.language': null,
  'app.onboarding.status': 'unseen',
  'app.privacy.data_collection.enabled': true,
  // Empty until the consent sheet records a choice, so nothing is collected before
  // the disclosure is shown. A later policy bump leaves stored installs behind the
  // current version and shows the sheet again.
  'app.privacy.policy_version': '',
  'app.user.avatar': '',
  'app.user.id': '',
  'app.user.name': '',

  'app.background_run_guidance.seen': false,
  'app.background_audio.consent': null,
  'app.ios_continued_processing.enabled': true,
  'app.android_background_service.enabled': true,

  'chat.background_reply.enabled': true,
  'chat.notifications.enabled': true,
  'chat.notification_sound.enabled': true,
  'chat.decision_notifications.enabled': true,
  'chat.failure_notifications.enabled': true,
  'chat.completion_notifications.enabled': true,
  'chat.multi_model.cards_enabled': true,
  'chat.process.auto_collapse': true,
  'agent.subagents.enabled': true,
  'agent.default_model_id': null,
  'chat.web_search.compression.cutoff_limit': 2000,
  'chat.web_search.compression.method': 'cutoff',
  'chat.web_search.default_fetch_urls_provider': 'jina',
  'chat.web_search.default_search_keywords_provider': 'exa-mcp',
  'chat.web_search.max_results': 5,
  'chat.web_search.model_tools': 'preferred',
  'chat.web_search.provider_overrides': {},
  'chat.input.enter_to_send': false,

  'desktop.dispatch.last_target': null,

  'feature.paintings.default_model_id': null,
  'feature.translate.model_id': null,
  'chat.deepseek.safety_check': false,
  'feature.voice.dictation_engine': null,
  'feature.voice.dictation_language': null,
  'feature.voice.speech_engine': null,
  [SPEECH_PLAYBACK_RATE_PREFERENCE]: DEFAULT_SPEECH_PLAYBACK_RATE,
  'feature.voice.background_reading': false,
  ...speechPreferences.defaults,
  'feature.voice.transcription_engine': DEFAULT_TRANSCRIPTION_ENGINE,
  'feature.voice.transcription_language': null,

  'file.document_parser.mode': DEFAULT_DOCUMENT_PARSER_MODE,
  'file.ocr.engine': 'local',
  'file.export.watermark_enabled': true,

  'agent.session_naming.enabled': true,
  'agent.session_naming.model_id': null,

  'ui.chat.assistant_toolbar_actions': DEFAULT_ASSISTANT_MESSAGE_TOOLBAR_CONFIG,
  'ui.chat.background': null,
  'ui.chat.long_press_actions': false,
  'ui.font_size_step': 0,
  'ui.haptics.enabled': true,
  'ui.navigation.pinned_tabs': ['agents'],
  'ui.sidebar.background': null,
  'ui.sidebar.collapsed': false,
  'ui.sidebar.recent_view_mode': 'sessions',
  'ui.sidebar.session_tree_enabled': true,
  'ui.theme_mode': ThemeMode.system,
} satisfies PreferenceSchema;

export type PreferenceKeyType = keyof PreferenceSchema;

export type PreferenceLifecycle = {
  readonly inherit: 'never' | 'copy' | 'normalize';
  readonly restore: 'portable' | 'keepDeviceValue';
};

/**
 * Exhaustive lifecycle policy for every persisted preference key.
 * Adding a key to `PreferenceSchema` fails typecheck until both policies are declared here.
 */
export const PREFERENCE_LIFECYCLE = {
  'app.feedback.shake_enabled': { inherit: 'copy', restore: 'keepDeviceValue' },
  'app.feedback.shake_hint_decision': { inherit: 'copy', restore: 'keepDeviceValue' },
  'app.keep_screen_on.enabled': { inherit: 'never', restore: 'keepDeviceValue' },
  'app.skills.suggestions_seen': { inherit: 'never', restore: 'keepDeviceValue' },
  'app.language': { inherit: 'copy', restore: 'portable' },
  'app.onboarding.status': { inherit: 'copy', restore: 'keepDeviceValue' },
  'app.privacy.data_collection.enabled': { inherit: 'copy', restore: 'keepDeviceValue' },
  'app.privacy.policy_version': { inherit: 'copy', restore: 'keepDeviceValue' },
  'app.user.avatar': { inherit: 'never', restore: 'portable' },
  'app.user.id': { inherit: 'never', restore: 'keepDeviceValue' },
  'app.user.name': { inherit: 'never', restore: 'portable' },

  'app.background_run_guidance.seen': { inherit: 'copy', restore: 'keepDeviceValue' },
  'app.background_audio.consent': { inherit: 'never', restore: 'keepDeviceValue' },
  'app.ios_continued_processing.enabled': { inherit: 'never', restore: 'keepDeviceValue' },
  'app.android_background_service.enabled': { inherit: 'never', restore: 'keepDeviceValue' },

  'chat.background_reply.enabled': { inherit: 'copy', restore: 'keepDeviceValue' },
  'chat.notifications.enabled': { inherit: 'copy', restore: 'keepDeviceValue' },
  'chat.notification_sound.enabled': { inherit: 'copy', restore: 'keepDeviceValue' },
  'chat.decision_notifications.enabled': { inherit: 'copy', restore: 'keepDeviceValue' },
  'chat.failure_notifications.enabled': { inherit: 'copy', restore: 'keepDeviceValue' },
  'chat.completion_notifications.enabled': { inherit: 'copy', restore: 'keepDeviceValue' },
  'chat.multi_model.cards_enabled': { inherit: 'never', restore: 'portable' },
  'chat.process.auto_collapse': { inherit: 'never', restore: 'portable' },
  'agent.subagents.enabled': { inherit: 'never', restore: 'portable' },
  'agent.default_model_id': { inherit: 'never', restore: 'portable' },
  'chat.web_search.compression.cutoff_limit': { inherit: 'never', restore: 'portable' },
  'chat.web_search.compression.method': { inherit: 'never', restore: 'portable' },
  'chat.web_search.default_fetch_urls_provider': { inherit: 'never', restore: 'portable' },
  'chat.web_search.default_search_keywords_provider': { inherit: 'never', restore: 'portable' },
  'chat.web_search.max_results': { inherit: 'never', restore: 'portable' },
  'chat.web_search.model_tools': { inherit: 'never', restore: 'portable' },
  'chat.web_search.provider_overrides': { inherit: 'never', restore: 'portable' },
  'chat.input.enter_to_send': { inherit: 'never', restore: 'portable' },
  'chat.deepseek.safety_check': { inherit: 'never', restore: 'portable' },

  'desktop.dispatch.last_target': { inherit: 'never', restore: 'keepDeviceValue' },

  'feature.paintings.default_model_id': { inherit: 'never', restore: 'portable' },
  'feature.translate.model_id': { inherit: 'never', restore: 'portable' },
  'feature.voice.dictation_engine': { inherit: 'never', restore: 'keepDeviceValue' },
  'feature.voice.dictation_language': { inherit: 'never', restore: 'portable' },
  'feature.voice.speech_engine': { inherit: 'never', restore: 'keepDeviceValue' },
  [SPEECH_PLAYBACK_RATE_PREFERENCE]: { inherit: 'never', restore: 'keepDeviceValue' },
  'feature.voice.background_reading': { inherit: 'never', restore: 'keepDeviceValue' },
  'feature.voice.transcription_engine': { inherit: 'never', restore: 'keepDeviceValue' },
  'feature.voice.transcription_language': { inherit: 'never', restore: 'portable' },
  ...speechPreferences.lifecycle,

  'file.document_parser.mode': { inherit: 'normalize', restore: 'portable' },
  'file.ocr.engine': { inherit: 'never', restore: 'portable' },
  'file.export.watermark_enabled': { inherit: 'copy', restore: 'portable' },

  'agent.session_naming.enabled': { inherit: 'never', restore: 'portable' },
  'agent.session_naming.model_id': { inherit: 'never', restore: 'portable' },

  'ui.chat.assistant_toolbar_actions': { inherit: 'copy', restore: 'portable' },
  'ui.chat.background': { inherit: 'never', restore: 'keepDeviceValue' },
  'ui.chat.long_press_actions': { inherit: 'copy', restore: 'portable' },
  'ui.font_size_step': { inherit: 'copy', restore: 'portable' },
  'ui.haptics.enabled': { inherit: 'copy', restore: 'keepDeviceValue' },
  'ui.navigation.pinned_tabs': { inherit: 'copy', restore: 'portable' },
  'ui.sidebar.background': { inherit: 'never', restore: 'keepDeviceValue' },
  'ui.sidebar.collapsed': { inherit: 'copy', restore: 'keepDeviceValue' },
  'ui.sidebar.recent_view_mode': { inherit: 'copy', restore: 'portable' },
  'ui.sidebar.session_tree_enabled': { inherit: 'never', restore: 'portable' },
  'ui.theme_mode': { inherit: 'copy', restore: 'portable' },
} as const satisfies Record<PreferenceKeyType, PreferenceLifecycle>;

type PreferenceKeysMatching<Policy> = {
  [K in PreferenceKeyType]: (typeof PREFERENCE_LIFECYCLE)[K] extends Policy ? K : never;
}[PreferenceKeyType];

export type InheritablePreferenceKey = PreferenceKeysMatching<{
  readonly inherit: 'copy' | 'normalize';
}>;

export type DeviceLocalPreferenceKey = PreferenceKeysMatching<{
  readonly restore: 'keepDeviceValue';
}>;

const PREFERENCE_KEYS = Object.keys(PREFERENCE_LIFECYCLE) as PreferenceKeyType[];

/** Application choices inherited once by a newly created account/organization profile. */
export const INHERITABLE_PREFERENCE_KEYS = PREFERENCE_KEYS.filter(
  (key) => PREFERENCE_LIFECYCLE[key].inherit !== 'never',
) as readonly InheritablePreferenceKey[];

/**
 * Preferences that describe this device or its consent rather than the user's content.
 * Restoring a backup keeps the target device's values for these keys.
 */
export const DEVICE_LOCAL_PREFERENCE_KEYS = PREFERENCE_KEYS.filter(
  (key) => PREFERENCE_LIFECYCLE[key].restore === 'keepDeviceValue',
) as readonly DeviceLocalPreferenceKey[];

type NormalizedInheritedPreferenceKey = PreferenceKeysMatching<{
  readonly inherit: 'normalize';
}>;

const INHERITED_PREFERENCE_NORMALIZERS: {
  readonly [K in NormalizedInheritedPreferenceKey]: (value: unknown) => PreferenceSchema[K];
} = {
  'file.document_parser.mode': (value) =>
    value === 'anydoc' || value === 'builtin' ? value : DEFAULT_DOCUMENT_PARSER_MODE,
};

/** Normalizes provider-bound inherited preferences before seeding a fresh profile. */
export function normalizeInheritedPreferences<T extends Partial<PreferenceSchema>>(
  values: T,
): {
  [K in keyof T]: K extends NormalizedInheritedPreferenceKey ? PreferenceSchema[K] : T[K];
} {
  let next: Record<string, unknown> | undefined;
  for (const key of Object.keys(
    INHERITED_PREFERENCE_NORMALIZERS,
  ) as NormalizedInheritedPreferenceKey[]) {
    if (!Object.hasOwn(values, key) || values[key] === undefined) continue;
    const normalized = INHERITED_PREFERENCE_NORMALIZERS[key](values[key]);
    if (normalized !== values[key]) {
      next ??= { ...values };
      next[key] = normalized;
    }
  }
  return (next ?? values) as {
    [K in keyof T]: K extends NormalizedInheritedPreferenceKey ? PreferenceSchema[K] : T[K];
  };
}
