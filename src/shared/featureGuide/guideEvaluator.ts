import { compareReleaseVersions, tryParseReleaseVersion } from '@/shared/utils/releaseVersion';

import type {
  ActiveGuideSession,
  FeatureGuidePersistedState,
  GuideActionId,
  GuideDefinition,
  GuideScopeId,
  GuideSessionStep,
} from './types';

function compareGuidesChronologically(left: GuideDefinition, right: GuideDefinition): number {
  const versionOrder = compareReleaseVersions(left.minVersion, right.minVersion);
  if (versionOrder !== 0) return versionOrder;
  const priorityOrder = right.priority - left.priority;
  if (priorityOrder !== 0) return priorityOrder;
  return left.id.localeCompare(right.id);
}

function isGuideWithinVersionRange(guide: GuideDefinition, currentVersion: string): boolean {
  if (tryParseReleaseVersion(guide.minVersion) === null) return false;
  if (compareReleaseVersions(guide.minVersion, currentVersion) > 0) return false;
  if (guide.maxVersion !== undefined) {
    if (tryParseReleaseVersion(guide.maxVersion) === null) return false;
    if (compareReleaseVersions(currentVersion, guide.maxVersion) > 0) return false;
  }
  return true;
}

function isUpgradeAudience(guide: GuideDefinition): boolean {
  return guide.audience === 'upgraded-user' || guide.audience === 'all';
}

function isSettled(state: FeatureGuidePersistedState, guideId: string): boolean {
  return guideId in state.completedGuides || guideId in state.dismissedGuides;
}

export function isGuideInvalidatedByActions(
  guide: GuideDefinition,
  recordedActions: readonly GuideActionId[],
): boolean {
  if (!guide.invalidateOnActions?.length || recordedActions.length === 0) return false;
  const recorded = new Set(recordedActions);
  return guide.invalidateOnActions.some((actionId) => recorded.has(actionId));
}

function dedupeStrings(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result;
}

/**
 * Reconciles persisted state against the running formal release version.
 *
 * - Fresh installs stamp the current baseline without queuing historical upgrade guides.
 * - Pre-existing installations upgrading from a release prior to Feature Guide mark
 *   new-user-only guides completed and enqueue upgrade guides for the current release.
 * - Formal upgrades (single or multi-version jumps) append every unlocked upgrade guide
 *   in chronological version order so missed versions are preserved without losing earlier
 *   pending guides.
 */
export function reconcileReleaseVersion(
  state: FeatureGuidePersistedState,
  catalog: readonly GuideDefinition[],
  options: { currentVersion: string | null; isFreshInstall: boolean },
): FeatureGuidePersistedState {
  const currentVersion = tryParseReleaseVersion(options.currentVersion);
  if (!currentVersion) return state;

  if (state.lastSeenVersion === null) {
    if (options.isFreshInstall) {
      return {
        ...state,
        lastSeenVersion: currentVersion,
      };
    }

    const completedGuides = { ...state.completedGuides };
    for (const guide of catalog) {
      if (guide.audience === 'new-user' && !(guide.id in completedGuides)) {
        completedGuides[guide.id] = currentVersion;
      }
    }

    const initialUpgrades = [...catalog]
      .filter(
        (guide) =>
          isUpgradeAudience(guide) &&
          tryParseReleaseVersion(guide.minVersion) !== null &&
          compareReleaseVersions(guide.minVersion, currentVersion) === 0 &&
          !isSettled(state, guide.id) &&
          !isGuideInvalidatedByActions(guide, state.recordedActions),
      )
      .sort(compareGuidesChronologically)
      .map((guide) => guide.id);

    return {
      ...state,
      lastSeenVersion: currentVersion,
      completedGuides,
      pendingGuideIds: dedupeStrings([...state.pendingGuideIds, ...initialUpgrades]),
    };
  }

  const lastSeenVersion = tryParseReleaseVersion(state.lastSeenVersion);
  if (!lastSeenVersion) {
    return {
      ...state,
      lastSeenVersion: currentVersion,
    };
  }

  if (compareReleaseVersions(currentVersion, lastSeenVersion) <= 0) {
    return state;
  }

  const unlockedGuides = [...catalog]
    .filter(
      (guide) =>
        isUpgradeAudience(guide) &&
        isGuideWithinVersionRange(guide, currentVersion) &&
        compareReleaseVersions(guide.minVersion, lastSeenVersion) > 0 &&
        !isSettled(state, guide.id) &&
        !state.pendingGuideIds.includes(guide.id) &&
        !isGuideInvalidatedByActions(guide, state.recordedActions),
    )
    .sort(compareGuidesChronologically)
    .map((guide) => guide.id);

  return {
    ...state,
    lastSeenVersion: currentVersion,
    pendingGuideIds: dedupeStrings([...state.pendingGuideIds, ...unlockedGuides]),
  };
}

/** Records an organic user action and silently completes any pending/future guide it satisfies. */
export function recordGuideActionInState(
  state: FeatureGuidePersistedState,
  actionId: GuideActionId,
  catalog: readonly GuideDefinition[],
  currentVersion: string | null,
): FeatureGuidePersistedState {
  const version = tryParseReleaseVersion(currentVersion) ?? state.lastSeenVersion ?? '0.0.0';
  const hasAction = state.recordedActions.includes(actionId);
  const invalidatedIds = catalog
    .filter((guide) => guide.invalidateOnActions?.includes(actionId) && !isSettled(state, guide.id))
    .map((guide) => guide.id);

  if (hasAction && invalidatedIds.length === 0) return state;

  const invalidatedSet = new Set(invalidatedIds);
  const completedGuides = { ...state.completedGuides };
  for (const id of invalidatedIds) {
    completedGuides[id] = version;
  }

  return {
    ...state,
    recordedActions: hasAction ? state.recordedActions : [...state.recordedActions, actionId],
    completedGuides,
    pendingGuideIds: state.pendingGuideIds.filter((id) => !invalidatedSet.has(id)),
  };
}

export function markGuidesCompletedInState(
  state: FeatureGuidePersistedState,
  guideIds: readonly string[],
  currentVersion: string | null,
): FeatureGuidePersistedState {
  if (guideIds.length === 0) return state;
  const version = tryParseReleaseVersion(currentVersion) ?? state.lastSeenVersion ?? '0.0.0';
  const idSet = new Set(guideIds);
  const completedGuides = { ...state.completedGuides };
  for (const id of idSet) {
    completedGuides[id] = version;
  }
  return {
    ...state,
    completedGuides,
    pendingGuideIds: state.pendingGuideIds.filter((id) => !idSet.has(id)),
  };
}

export function markGuidesDismissedInState(
  state: FeatureGuidePersistedState,
  guideIds: readonly string[],
  nowMs: number,
): FeatureGuidePersistedState {
  if (guideIds.length === 0) return state;
  const idSet = new Set(guideIds);
  const dismissedGuides = { ...state.dismissedGuides };
  for (const id of idSet) {
    dismissedGuides[id] = nowMs;
  }
  return {
    ...state,
    dismissedGuides,
    pendingGuideIds: state.pendingGuideIds.filter((id) => !idSet.has(id)),
  };
}

function buildSpotlightBatchSession(
  guides: readonly GuideDefinition[],
  scope: GuideScopeId,
): ActiveGuideSession | null {
  const expanded: GuideSessionStep[] = [];
  for (const guide of guides) {
    for (const step of guide.steps) {
      expanded.push({ guideId: guide.id, guideVersion: guide.minVersion, step });
    }
  }
  if (expanded.length === 0) return null;

  // When multiple missed versions highlight the same control, keep only the newest guide's step
  // so users never see the exact same button highlighted back-to-back.
  const keptIndices = new Set<number>();
  const seenTargets = new Set<string>();
  for (let index = expanded.length - 1; index >= 0; index -= 1) {
    const targetId = expanded[index].step.targetId;
    if (seenTargets.has(targetId)) continue;
    seenTargets.add(targetId);
    keptIndices.add(index);
  }

  const steps = expanded.filter((_, index) => keptIndices.has(index));
  if (steps.length === 0) return null;

  const activeGuideIdSet = new Set(steps.map((entry) => entry.guideId));
  const guideIds = dedupeStrings(steps.map((entry) => entry.guideId));
  const supersededGuideIds = dedupeStrings(
    guides.map((guide) => guide.id).filter((id) => !activeGuideIdSet.has(id)),
  );

  return {
    mode: 'spotlight',
    scope,
    isReplay: false,
    guideIds,
    supersededGuideIds,
    steps,
  };
}

/**
 * Selects the next guide session for a focused scope.
 *
 * Eligible spotlight guides for the scope (including multiple formal-release guides queued
 * across a cross-version jump) are combined into one continuous spotlight session with
 * same-target deduplication. Non-blocking popovers run one guide at a time once no spotlight
 * session is queued for the scope.
 */
export function buildActiveGuideSession(
  state: FeatureGuidePersistedState,
  catalog: readonly GuideDefinition[],
  options: {
    scope: GuideScopeId;
    currentVersion: string | null;
    includeNewUser: boolean;
    allowAutoSpotlight?: boolean;
  },
): ActiveGuideSession | null {
  const currentVersion = tryParseReleaseVersion(options.currentVersion);
  if (!currentVersion) return null;
  const allowAutoSpotlight = options.allowAutoSpotlight ?? true;

  const byId = new Map(catalog.map((guide) => [guide.id, guide]));
  const eligible: GuideDefinition[] = [];
  const addedIds = new Set<string>();

  if (options.includeNewUser) {
    const newUserGuides = [...catalog]
      .filter(
        (guide) =>
          guide.audience === 'new-user' &&
          guide.scope === options.scope &&
          guide.steps.length > 0 &&
          isGuideWithinVersionRange(guide, currentVersion) &&
          !isSettled(state, guide.id) &&
          !isGuideInvalidatedByActions(guide, state.recordedActions),
      )
      .sort((left, right) => right.priority - left.priority || left.id.localeCompare(right.id));
    for (const guide of newUserGuides) {
      if (addedIds.has(guide.id)) continue;
      addedIds.add(guide.id);
      eligible.push(guide);
    }
  }

  for (const id of state.pendingGuideIds) {
    if (addedIds.has(id)) continue;
    const guide = byId.get(id);
    if (
      !guide ||
      guide.scope !== options.scope ||
      guide.steps.length === 0 ||
      isSettled(state, guide.id) ||
      isGuideInvalidatedByActions(guide, state.recordedActions)
    ) {
      continue;
    }
    addedIds.add(guide.id);
    eligible.push(guide);
  }

  if (allowAutoSpotlight) {
    const spotlightGuides = eligible.filter((guide) => guide.mode === 'spotlight');
    if (spotlightGuides.length > 0) {
      return buildSpotlightBatchSession(spotlightGuides, options.scope);
    }
  }

  const nextPopover = eligible.find((guide) => guide.mode === 'popover');
  if (!nextPopover) return null;

  return {
    mode: 'popover',
    scope: options.scope,
    isReplay: false,
    guideIds: [nextPopover.id],
    supersededGuideIds: [],
    steps: nextPopover.steps.map((step) => ({
      guideId: nextPopover.id,
      guideVersion: nextPopover.minVersion,
      step,
    })),
  };
}

/**
 * Returns guide IDs whose final step has just completed (plus any superseded guides on step 0),
 * enabling incremental persistence when a multi-guide batch finishes mid-session.
 */
export function getCompletedGuideIdsAfterStep(
  session: ActiveGuideSession,
  completedStepIndex: number,
): string[] {
  const completed: string[] = [];
  if (completedStepIndex === 0 && session.supersededGuideIds.length > 0) {
    completed.push(...session.supersededGuideIds);
  }
  const entry = session.steps[completedStepIndex];
  if (!entry) return dedupeStrings(completed);
  const hasLaterStep = session.steps
    .slice(completedStepIndex + 1)
    .some((candidate) => candidate.guideId === entry.guideId);
  if (!hasLaterStep) {
    completed.push(entry.guideId);
  }
  return dedupeStrings(completed);
}

/** Returns all unsettled guide IDs remaining from `fromStepIndex` onward for Skip dismissal. */
export function getRemainingGuideIdsFromStep(
  session: ActiveGuideSession,
  fromStepIndex: number,
): string[] {
  const remaining = session.steps.slice(Math.max(0, fromStepIndex)).map((entry) => entry.guideId);
  return dedupeStrings([...remaining, ...session.supersededGuideIds]);
}

export function buildReplayGuideSession(
  catalog: readonly GuideDefinition[],
  guideId: string,
): ActiveGuideSession | null {
  const guide = catalog.find((entry) => entry.id === guideId);
  if (!guide || guide.steps.length === 0) return null;
  return {
    mode: guide.mode,
    scope: guide.scope,
    isReplay: true,
    guideIds: [guide.id],
    supersededGuideIds: [],
    steps: guide.steps.map((step) => ({
      guideId: guide.id,
      guideVersion: guide.minVersion,
      step,
    })),
  };
}
