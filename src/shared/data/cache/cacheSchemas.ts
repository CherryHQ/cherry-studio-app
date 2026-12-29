/**
 * Mobile-owned cache key tables and the type machinery that keeps them safe.
 *
 * Keys follow `namespace.sub.key_name` — lowercase segments joined by dots,
 * with `${variable}` placeholders as literal segments in template keys
 * (`/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/`). Persisted MMKV key strings are
 * data on real devices: renaming a persist key strands its stored value.
 *
 * Division of labor vs. preferences: `PreferenceService` (SQLite) holds
 * user-visible configuration; the cache tiers hold recoverable runtime state.
 */

import type { ReasoningEffortOption } from '@cherrystudio/universal/types/aiSdk';

import type { DiagnosticFeedbackRecord } from '@/shared/contracts/diagnostics';
import type { RemoteModelOption } from '@/shared/contracts/remoteAgent';
import type { NotificationItem } from '@/shared/data/api/schemas/notifications';
import type { MessageTranslations } from '@/shared/data/types/messageTranslation';
import {
  DEFAULT_FEATURE_GUIDE_STATE,
  type FeatureGuidePersistedState,
} from '@/shared/featureGuide';

// ============================================================================
// Template Key Type Utilities
// ============================================================================

/** `true` when the key contains at least one `${...}` placeholder. */
export type IsTemplateKey<K extends string> = K extends `${string}\${${string}}${string}`
  ? true
  : false;

/**
 * Expands each `${variable}` placeholder to `string`, so concrete keys
 * (`scroll.position.topic123`) match their template pattern.
 */
export type ExpandTemplateKey<T extends string> =
  T extends `${infer Prefix}\${${string}}${infer Suffix}`
    ? `${Prefix}${string}${ExpandTemplateKey<Suffix>}`
    : T;

/** Expanded pattern for template keys; the key itself for fixed keys. */
export type ProcessKey<K extends string> = IsTemplateKey<K> extends true ? ExpandTemplateKey<K> : K;

// ============================================================================
// Memory Cache Schemas
// ============================================================================

export type ChatScrollAnchor = Readonly<{
  key: string;
  offset: number;
}> | null;

export type DraftWorkspaceSelection = Readonly<{ folderId: string | null }> | null;

/**
 * Frontend memory cache schema (TTL-capable, lost on app restart).
 */
export type UseCacheSchema = {
  // Null inherits the Agent default; a selection with a null folderId explicitly clears it.
  'chat.draft_workspace.${workspaceDraftId}': DraftWorkspaceSelection;
  // Only a partial answer needs its merged content while the original is offscreen.
  'chat.interactive_inputs.${cardId}': {
    content?: string;
    state: Record<string, number | boolean | number[] | string>;
  } | null;
  // Completion acknowledged by opening the Session, scoped to this app process.
  'chat.last_seen_turn.${sessionId}': string | null;
  // Per-Session reading anchor. `null` means follow the current live edge.
  'chat.scroll_anchor.${sessionId}': ChatScrollAnchor;
  // Template-key probe keeps the generic string-value path covered independently.
  'internal.memory_probe.${instanceId}': string;
};

// PascalCase kept verbatim from the desktop export of the same name (like
// DefaultPreferences in the preference domain) so schema entries port with
// zero rewrites — deliberate exception to the UPPER_SNAKE_CASE constant rule.
export const DefaultUseCache: UseCacheSchema = {
  'chat.draft_workspace.${workspaceDraftId}': null,
  'chat.interactive_inputs.${cardId}': null,
  'chat.last_seen_turn.${sessionId}': null,
  'chat.scroll_anchor.${sessionId}': null,
  'internal.memory_probe.${instanceId}': '',
};

/** Entry limits for disposable frontend memory cache state. */
export const BOUNDED_USE_CACHE_PREFIX_LIMITS = {
  'chat.interactive_inputs.': 64,
  'chat.scroll_anchor.': 100,
} as const;

/**
 * Backend memory cache schema. Unlike {@link UseCacheSchema}, misses remain
 * observable as `undefined`; entries are not initialized from defaults.
 */
export type BackendCacheSchema = {
  // Round-robin cursor for enabled provider API keys.
  'settings.provider.${providerId}.last_used_key_id': string;
};

// ============================================================================
// Persist Cache Schemas
// ============================================================================

export type ChatArtifactsHandleDock = Readonly<{ side: 'left' | 'right'; yRatio: number }> | null;

export type AppUpdateNotificationRecord = Readonly<{
  id: string;
  version: string | null;
  notes: string | null;
  markdown: boolean;
  discoveredAt: number;
  discoveredOnBuild: string | null;
  read: boolean;
  active: boolean;
}>;

/**
 * Persist cache schema (fixed keys only, no TTL). Values MUST be
 * JSON-serializable (no Date/Map/Set/undefined) and defaults must not be
 * `undefined` — the backing store round-trips every value through JSON.
 */
export type PersistCacheSchema = {
  'ui.emoji.recently_used': string[];
  'chat.artifacts_handle_dock': ChatArtifactsHandleDock;
  /** Origin of the last sign-in attempt, retained for cold and duplicate callback delivery. */
  'account.sign_in.return_to': string | null;
  'cloud.model_login_return': string | null;
  'cloud.subscription_login_return': { href: string; request: unknown } | null;
  /** Last optional update dialog shown on this profile; throttles cold-start re-prompts for 24 h. */
  'app_update.last_reminder': { releaseId: string; remindedAt: number } | null;
  /** Compact history of discovered app updates displayed in Notification Center. */
  'app_update.notifications': AppUpdateNotificationRecord[];
  /** Skill document translations indexed by content hash and target language. */
  'skills.translations': Record<string, string>;
  'diagnostics.feedback_history': DiagnosticFeedbackRecord[];
  'remote_agent.drafts': Record<string, string>;
  'remote_agent.active_drafts': Record<string, { draftId: string; agentId?: string }>;
  'remote_agent.draft_models': Record<string, { agentId: string; model: RemoteModelOption }>;
  /** Bounded phone-owned remote reading aids, keyed by source/message/revision/content hash. */
  'remote_agent.translations': Record<string, MessageTranslations>;
  // Last local chat Agent; used as fallback when no active Session is restored.
  'chat.last_agent_id': string | null;
  // Local chat Session to restore on cold launch only if its turn was running when
  // backgrounded or settled before the user viewed it in the active foreground.
  'chat.interrupted_session_id': string | null;
  // Last composer effort per Agent; clearing the cache restores model defaults.
  'chat.reasoning_efforts': Record<string, ReasoningEffortOption>;
  // Reconciled formal-release feature guide progress and queued multi-version guides.
  'feature_guide.state': FeatureGuidePersistedState;
  // Persist-layer self-test key: exercises the typed persist API and round-trip
  // tests for the generic mechanism, independent of any real consumer.
  'internal.persist_probe': number;
};

export const DefaultPersistCache: PersistCacheSchema = {
  'ui.emoji.recently_used': [],
  'chat.artifacts_handle_dock': null,
  'account.sign_in.return_to': null,
  'cloud.model_login_return': null,
  'cloud.subscription_login_return': null,
  'app_update.last_reminder': null,
  'app_update.notifications': [],
  'skills.translations': {},
  'diagnostics.feedback_history': [],
  'remote_agent.drafts': {},
  'remote_agent.active_drafts': {},
  'remote_agent.draft_models': {},
  'remote_agent.translations': {},
  'chat.last_agent_id': null,
  'chat.interrupted_session_id': null,
  'chat.reasoning_efforts': {},
  'feature_guide.state': DEFAULT_FEATURE_GUIDE_STATE,
  'internal.persist_probe': 0,
};

/**
 * Backend-owned persist cache schema, physically independent from the
 * frontend persist cache.
 */
export type BackendPersistCacheSchema = {
  'notifications.feeds': Record<string, { items: NotificationItem[]; cursor?: string }>;
  // Local date (`YYYY-MM-DD`) of the last analytics activity ping, so cold starts
  // and foreground entries report at most once a day. Empty means never reported.
  'analytics.last_activity_date': string;
  // Keep the original time only until acknowledged. A closed activation cannot
  // be attributed a second time after pairing, revocation, or a process restart.
  'analytics.activation': null | 'eligible' | { clientId: string; occurredAt: number } | 'closed';
  // Only the anonymous wire fields of committed calls made under this identity and consent.
  'analytics.pending_usage': {
    clientId: string;
    items: {
      occurredAt: number;
      data: {
        provider: string;
        model: string;
        input_tokens: number;
        output_tokens: number;
        source: 'chat' | 'agent';
      };
    }[];
  } | null;
  'internal.persist_probe': number;
};

export const DefaultBackendPersistCache: BackendPersistCacheSchema = {
  'notifications.feeds': {},
  'analytics.last_activity_date': '',
  'analytics.activation': null,
  'analytics.pending_usage': null,
  'internal.persist_probe': 0,
};

// ============================================================================
// Cache Key Types
// ============================================================================

/** Key type for persist cache (fixed keys only). */
export type PersistCacheKey = keyof PersistCacheSchema;

/** Backend persist keys are fixed and backend-owned. */
export type BackendPersistCacheKey = keyof BackendPersistCacheSchema;

/** Frontend memory keys, including concrete instances of template entries. */
export type UseCacheKey = {
  [K in keyof UseCacheSchema]: ProcessKey<K & string>;
}[keyof UseCacheSchema];

/** Backend memory keys, including concrete instances of template entries. */
export type BackendCacheKey = {
  [K in keyof BackendCacheSchema]: ProcessKey<K & string>;
}[keyof BackendCacheSchema];

/** Resolves a concrete frontend memory key to its schema value (`never` on miss). */
export type InferUseCacheValue<K extends string> = {
  [S in keyof UseCacheSchema]: K extends ProcessKey<S & string> ? UseCacheSchema[S] : never;
}[keyof UseCacheSchema];

/** Resolves a concrete backend memory key to its schema value. */
export type InferBackendCacheValue<K extends string> = {
  [S in keyof BackendCacheSchema]: K extends ProcessKey<S & string> ? BackendCacheSchema[S] : never;
}[keyof BackendCacheSchema];
