export type GuidePresentationMode = 'spotlight' | 'popover';
export type GuideShape = 'rounded' | 'pill' | 'circle';
export type GuidePadding = 'none' | 'default' | 'wide';
export type GuideAudience = 'new-user' | 'upgraded-user' | 'all';
export type GuidePlacement = 'auto' | 'above' | 'below';

/** Compile-time registry of anchorable controls across the app. */
export type GuideTargetId = 'chat.composer_plus' | 'chat.agent_header' | 'nav.dock_more';

/** Organic user actions that satisfy and suppress related guides. */
export type GuideActionId = 'composer.plus_opened' | 'chat.agent_header_opened';

/** Route or surface scope in which a guide is eligible to appear. */
export type GuideScopeId = 'chat' | 'sidebar' | 'settings';

export type GuideStepDefinition = {
  id: string;
  targetId: GuideTargetId;
  titleKey: `featureGuide.${string}.title`;
  bodyKey: `featureGuide.${string}.body`;
  shape?: GuideShape;
  padding?: GuidePadding;
  placement?: GuidePlacement;
  /**
   * When true (spotlight mode), tapping inside the cutout forwards the touch
   * to the underlying control instead of absorbing it for step advancement.
   */
  allowTargetPress?: boolean;
};

export type GuideDefinition = {
  id: string;
  mode: GuidePresentationMode;
  audience: GuideAudience;
  scope: GuideScopeId;
  /** Formal app release version introducing this guide (inclusive). */
  minVersion: string;
  /** Optional upper formal release version that still auto-triggers this guide. */
  maxVersion?: string;
  /** Higher priority wins when multiple guides qualify in the same version. */
  priority: number;
  /** If any listed action was already performed, this guide never auto-triggers. */
  invalidateOnActions?: readonly GuideActionId[];
  steps: readonly GuideStepDefinition[];
};

export type FeatureGuidePersistedState = {
  schemaVersion: 1;
  /** Highest formal app version already reconciled on this installation. */
  lastSeenVersion: string | null;
  /** Formal-release upgrade guide IDs queued across one or more missed versions. */
  pendingGuideIds: string[];
  /** Map of guideId -> version in which it was completed or superseded. */
  completedGuides: Record<string, string>;
  /** Map of guideId -> epoch ms when explicitly skipped/dismissed. */
  dismissedGuides: Record<string, number>;
  /** Deduplicated organic actions performed by the user. */
  recordedActions: GuideActionId[];
};

export const DEFAULT_FEATURE_GUIDE_STATE: FeatureGuidePersistedState = {
  schemaVersion: 1,
  lastSeenVersion: null,
  pendingGuideIds: [],
  completedGuides: {},
  dismissedGuides: {},
  recordedActions: [],
};

export type GuideSessionStep = {
  guideId: string;
  guideVersion: string;
  step: GuideStepDefinition;
};

export type ActiveGuideSession = {
  mode: GuidePresentationMode;
  scope: GuideScopeId;
  /** Unique guide IDs represented by active steps in display order. */
  guideIds: readonly string[];
  /** Older guide IDs whose steps were all deduplicated out by a newer guide in the same batch. */
  supersededGuideIds: readonly string[];
  steps: readonly GuideSessionStep[];
};

export type GuideMachineState =
  | { status: 'idle' }
  | { status: 'measuring' | 'presenting'; session: ActiveGuideSession; stepIndex: number };
