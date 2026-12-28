import { type GuideAnchorRect, FeatureGuideOverlay } from '@cherrystudio/ui/components';
import { useOverlayNavigation } from '@cherrystudio/ui/shell';
import { useNextFrame } from '@cherrystudio/ui/utils';
import {
  type PropsWithChildren,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';

import { useI18n } from '@/frontend/i18n';
import { loggerService } from '@/shared/core/logger/LoggerService';
import {
  buildActiveGuideSession,
  type FeatureGuidePersistedState,
  getCompletedGuideIdsAfterStep,
  getRemainingGuideIdsFromStep,
  type GuideActionId,
  type GuideDefinition,
  guideMachineReducer,
  type GuideScopeId,
  INITIAL_GUIDE_MACHINE_STATE,
  markGuidesCompletedInState,
  markGuidesDismissedInState,
  reconcileReleaseVersion,
  recordGuideActionInState,
} from '@/shared/featureGuide';
import { createScheduledFlush } from '@/shared/utils/scheduling';

import { FeatureGuideContext } from '../FeatureGuideContext';
import { FEATURE_GUIDE_CATALOG } from '../guideCatalog';
import { createCacheGuideStorage, type GuideStoragePort } from '../guideStorage';
import { createGuideTargetRegistry } from '../guideTargetRegistry';

const logger = loggerService.withContext('FeatureGuide');
const TARGET_RETRY_TIMEOUT_MS = 400;
const TARGET_RETRY_INTERVAL_MS = 80;

export type GuideAdmissionSignals = {
  currentVersion: string | null;
  isAdmitted: boolean;
  isBlockingGateActive: boolean;
  isInFirstUseFlow: boolean;
  isStartupIdle: boolean;
};

export type FeatureGuideProviderProps = PropsWithChildren<{
  admission: GuideAdmissionSignals;
  catalog?: readonly GuideDefinition[];
  storage?: GuideStoragePort;
}>;

/**
 * Coordinates formal-release feature guide reconciliation, scope/overlay arbitration,
 * bounded target measurement retries, and incremental persistence for multi-version batches.
 */
export function FeatureGuideProvider({
  admission,
  catalog = FEATURE_GUIDE_CATALOG,
  children,
  storage: providedStorage,
}: FeatureGuideProviderProps) {
  const { t } = useI18n();
  const overlayNavigation = useOverlayNavigation();
  const { schedule: scheduleNextFrame } = useNextFrame();

  const [storage] = useState<GuideStoragePort>(() => providedStorage ?? createCacheGuideStorage());
  const [registry] = useState(createGuideTargetRegistry);
  const [machine, dispatch] = useReducer(guideMachineReducer, INITIAL_GUIDE_MACHINE_STATE);
  const [anchor, setAnchor] = useState<GuideAnchorRect | null>(null);
  const [hasExternalOverlay, setHasExternalOverlay] = useState(() =>
    overlayNavigation.hasOverlays(),
  );
  const [activeScope, setActiveScope] = useState<GuideScopeId | null>(null);
  const [evaluationTick, setEvaluationTick] = useState(0);

  const stateRef = useRef<FeatureGuidePersistedState | null>(null);
  const sawFirstUseFlowRef = useRef(admission.isInFirstUseFlow);
  const autoSpotlightPlayedRef = useRef(false);
  const activeScopesRef = useRef<GuideScopeId[]>([]);
  const measurementRunRef = useRef(0);
  const machineRef = useRef(machine);
  const presentingOwnOverlayRef = useRef(false);

  const getPersistedState = useCallback(() => {
    if (!stateRef.current) {
      stateRef.current = storage.read();
    }
    return stateRef.current;
  }, [storage]);

  const commitPersistedState = useCallback(
    (next: FeatureGuidePersistedState) => {
      const current = getPersistedState();
      if (next === current) return;
      stateRef.current = next;
      storage.write(next);
    },
    [getPersistedState, storage],
  );

  useLayoutEffect(() => {
    machineRef.current = machine;
    if (machine.status !== 'presenting') {
      presentingOwnOverlayRef.current = false;
    }
  }, [machine]);

  useEffect(() => {
    if (admission.isInFirstUseFlow) {
      sawFirstUseFlowRef.current = true;
    }
  }, [admission.isInFirstUseFlow]);

  const cancelActiveSession = useCallback(() => {
    measurementRunRef.current++;
    presentingOwnOverlayRef.current = false;
    setAnchor(null);
    dispatch({ type: 'DISMISS' });
  }, []);

  useEffect(() => {
    const updateOverlayFlag = () => {
      // Ignore our own overlay registration while the guide itself is presenting.
      if (presentingOwnOverlayRef.current) return;
      const hasOverlays = overlayNavigation.hasOverlays();
      if (machineRef.current.status === 'measuring' && hasOverlays) {
        cancelActiveSession();
      }
      setHasExternalOverlay(hasOverlays);
    };
    return overlayNavigation.subscribe(updateOverlayFlag);
  }, [cancelActiveSession, overlayNavigation]);

  useEffect(() => {
    if (!admission.isBlockingGateActive || machineRef.current.status === 'idle') return;
    cancelActiveSession();
  }, [admission.isBlockingGateActive, cancelActiveSession]);

  useEffect(() => {
    if (machine.status === 'presenting' && machine.session.mode === 'spotlight') {
      autoSpotlightPlayedRef.current = true;
    }
  }, [machine]);

  const bumpEvaluation = useCallback(() => {
    setEvaluationTick((tick) => tick + 1);
  }, []);

  const syncActiveScope = useCallback(
    (nextScope: GuideScopeId | null) => {
      setActiveScope(nextScope);
      if (machineRef.current.status !== 'idle' && machineRef.current.session.scope !== nextScope) {
        // Leaving the owning screen cancels measurement without recording a user dismissal.
        cancelActiveSession();
      }
    },
    [cancelActiveSession],
  );

  const registerScope = useCallback(
    (scope: GuideScopeId) => {
      activeScopesRef.current = [...activeScopesRef.current, scope];
      syncActiveScope(scope);
      return () => {
        const next = activeScopesRef.current;
        const idx = next.lastIndexOf(scope);
        if (idx !== -1) {
          activeScopesRef.current = [...next.slice(0, idx), ...next.slice(idx + 1)];
        }
        const fallback = activeScopesRef.current[activeScopesRef.current.length - 1] ?? null;
        syncActiveScope(fallback);
      };
    },
    [syncActiveScope],
  );

  const recordAction = useCallback(
    (actionId: GuideActionId) => {
      const next = recordGuideActionInState(
        getPersistedState(),
        actionId,
        catalog,
        admission.currentVersion,
      );
      if (next !== getPersistedState()) {
        commitPersistedState(next);
        bumpEvaluation();
      }
    },
    [admission.currentVersion, bumpEvaluation, catalog, commitPersistedState, getPersistedState],
  );

  const dismissActiveGuide = useCallback(() => {
    const current = machineRef.current;
    if (current.status === 'idle') return;
    const remaining = getRemainingGuideIdsFromStep(current.session, current.stepIndex);
    commitPersistedState(markGuidesDismissedInState(getPersistedState(), remaining, Date.now()));
    logger.debug('guide_dismissed', { guideIds: remaining });
    presentingOwnOverlayRef.current = false;
    setAnchor(null);
    dispatch({ type: 'DISMISS' });
  }, [commitPersistedState, getPersistedState]);

  // Reconcile formal release version once the app is admitted and idle.
  useEffect(() => {
    if (!admission.isAdmitted || !admission.isStartupIdle || !admission.currentVersion) return;
    const current = getPersistedState();
    const next = reconcileReleaseVersion(current, catalog, {
      currentVersion: admission.currentVersion,
      isFreshInstall: sawFirstUseFlowRef.current,
    });
    if (next !== current) {
      commitPersistedState(next);
      bumpEvaluation();
    }
  }, [
    admission.currentVersion,
    admission.isAdmitted,
    admission.isStartupIdle,
    bumpEvaluation,
    catalog,
    commitPersistedState,
    getPersistedState,
  ]);

  // Evaluate eligibility whenever the active scope, idle gate, or overlay state settles.
  useEffect(() => {
    if (
      machine.status !== 'idle' ||
      !admission.isAdmitted ||
      !admission.isStartupIdle ||
      admission.isBlockingGateActive ||
      hasExternalOverlay ||
      !activeScope ||
      !admission.currentVersion
    ) {
      return;
    }

    const session = buildActiveGuideSession(getPersistedState(), catalog, {
      scope: activeScope,
      currentVersion: admission.currentVersion,
      includeNewUser: true,
      allowAutoSpotlight: !autoSpotlightPlayedRef.current,
    });
    if (!session) return;

    setAnchor(null);
    dispatch({ type: 'START_SESSION', session });
    logger.debug('guide_started', {
      guideIds: session.guideIds,
      mode: session.mode,
      scope: session.scope,
    });
  }, [
    activeScope,
    admission.currentVersion,
    admission.isAdmitted,
    admission.isBlockingGateActive,
    admission.isStartupIdle,
    catalog,
    evaluationTick,
    getPersistedState,
    hasExternalOverlay,
    machine.status,
  ]);

  // Measure the active target with bounded retries; skip missing/hidden targets cleanly.
  const activeStepEntry =
    machine.status === 'idle' || machine.session.scope !== activeScope
      ? undefined
      : machine.session.steps[machine.stepIndex];

  const measureActiveTarget = useCallback(async () => {
    const current = machineRef.current;
    if (current.status === 'idle') return;
    const entry = current.session.steps[current.stepIndex];
    if (!entry) {
      dispatch({ type: 'DISMISS' });
      return;
    }
    const runId = ++measurementRunRef.current;
    const rect = await registry.measure(entry.step.targetId);
    if (runId !== measurementRunRef.current) return;
    if (rect) {
      setAnchor(rect);
      if (machineRef.current.status === 'measuring') {
        dispatch({ type: 'TARGET_READY' });
      }
    }
  }, [registry]);

  useEffect(() => {
    if (machine.status !== 'measuring' || !activeStepEntry) return;

    const runId = ++measurementRunRef.current;
    let settled = false;
    const startedAt = Date.now();

    const retryFlush = createScheduledFlush(() => {
      if (settled || runId !== measurementRunRef.current) return;
      scheduleNextFrame(() => {
        void attemptMeasure();
      });
    });

    const skipMissingStep = () => {
      if (settled || runId !== measurementRunRef.current) return;
      settled = true;
      retryFlush.cancel();
      const current = machineRef.current;
      if (current.status === 'measuring') {
        const completed = getCompletedGuideIdsAfterStep(current.session, current.stepIndex);
        if (completed.length > 0) {
          commitPersistedState(
            markGuidesCompletedInState(getPersistedState(), completed, admission.currentVersion),
          );
        }
        logger.debug('guide_step_skipped', {
          guideId: activeStepEntry.guideId,
          targetId: activeStepEntry.step.targetId,
        });
        setAnchor(null);
        dispatch({ type: 'SKIP_STEP' });
      }
    };

    const attemptMeasure = async () => {
      if (settled || runId !== measurementRunRef.current) return;
      const rect = await registry.measure(activeStepEntry.step.targetId);
      if (settled || runId !== measurementRunRef.current) return;
      if (overlayNavigation.hasOverlays()) {
        settled = true;
        retryFlush.cancel();
        setAnchor(null);
        setHasExternalOverlay(true);
        dispatch({ type: 'DISMISS' });
        return;
      }
      if (rect) {
        settled = true;
        retryFlush.cancel();
        presentingOwnOverlayRef.current = true;
        setAnchor(rect);
        dispatch({ type: 'TARGET_READY' });
        return;
      }
      if (Date.now() - startedAt >= TARGET_RETRY_TIMEOUT_MS) {
        skipMissingStep();
        return;
      }
      retryFlush.schedule(TARGET_RETRY_INTERVAL_MS);
    };

    const unsubscribe = registry.subscribe(() => {
      if (settled || runId !== measurementRunRef.current) return;
      if (registry.has(activeStepEntry.step.targetId)) {
        retryFlush.schedule(0);
      }
    });

    scheduleNextFrame(() => {
      void attemptMeasure();
    });

    return () => {
      settled = true;
      retryFlush.cancel();
      unsubscribe();
    };
  }, [
    activeStepEntry,
    admission.currentVersion,
    commitPersistedState,
    getPersistedState,
    machine.status,
    overlayNavigation,
    registry,
    scheduleNextFrame,
  ]);

  const handlePrimaryPress = useCallback(() => {
    const current = machineRef.current;
    if (current.status === 'idle') return;
    const completed = getCompletedGuideIdsAfterStep(current.session, current.stepIndex);
    if (completed.length > 0) {
      commitPersistedState(
        markGuidesCompletedInState(getPersistedState(), completed, admission.currentVersion),
      );
      logger.debug('guide_completed', { guideIds: completed });
    }
    presentingOwnOverlayRef.current = false;
    setAnchor(null);
    dispatch({ type: 'NEXT_STEP' });
  }, [admission.currentVersion, commitPersistedState, getPersistedState]);

  const contextValue = useMemo(
    () => ({
      recordAction,
      registerScope,
      registry,
    }),
    [recordAction, registerScope, registry],
  );

  const isOverlayVisible = machine.status === 'presenting' && activeStepEntry !== undefined;
  const totalSteps = machine.status === 'idle' ? 0 : machine.session.steps.length;
  const stepIndex = machine.status === 'idle' ? 0 : machine.stepIndex;
  const isLastStep = stepIndex >= totalSteps - 1;
  const showVersionBadge =
    machine.status !== 'idle' &&
    machine.session.guideIds.length > 1 &&
    activeStepEntry !== undefined;

  return (
    <FeatureGuideContext value={contextValue}>
      {children}
      {activeStepEntry ? (
        <FeatureGuideOverlay
          allowTargetPress={activeStepEntry.step.allowTargetPress}
          anchor={anchor}
          body={t(activeStepEntry.step.bodyKey)}
          isLastStep={isLastStep}
          labels={{
            done: t('featureGuide.actions.done'),
            next: t('featureGuide.actions.next'),
            skip: t('featureGuide.actions.skip'),
            versionBadge: showVersionBadge ? `v${activeStepEntry.guideVersion}` : undefined,
          }}
          mode={machine.status === 'idle' ? 'popover' : machine.session.mode}
          onDismiss={dismissActiveGuide}
          onPrimaryPress={handlePrimaryPress}
          onRemeasure={() => void measureActiveTarget()}
          onSkipPress={dismissActiveGuide}
          padding={activeStepEntry.step.padding}
          placement={activeStepEntry.step.placement}
          shape={activeStepEntry.step.shape}
          title={t(activeStepEntry.step.titleKey)}
          visible={isOverlayVisible}
        />
      ) : null}
    </FeatureGuideContext>
  );
}
