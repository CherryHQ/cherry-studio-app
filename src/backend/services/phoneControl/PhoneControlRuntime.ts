import { v4 as uuid } from 'uuid';

import type { KeepAliveSource } from '@/backend/services/keepAlive/KeepAliveCoordinator';
import type { ScreenAwakePort } from '@/backend/services/screenAwake';
import type {
  PhoneControlModule,
  PhoneControlPipState,
  PhoneControlState,
  PhoneControlTaskStep,
} from '@/shared/contracts/phoneControl';
import { loggerService } from '@/shared/core/logger/LoggerService';
import type { PreferenceSchema } from '@/shared/data/preference/preferenceSchema';
import { parseUniqueModelId, UniqueModelIdSchema } from '@/shared/data/types/model';

import type { PhoneControlDriver, PhoneControlSurface } from './PhoneControlDriver';
import type {
  PhoneControlTaskRequest,
  PhoneControlTaskResult,
  PhoneOperatorAgent,
} from './PhoneOperatorAgent';
import { TaskGate } from './TaskGate';

const logger = loggerService.withContext('PhoneControl');
const LEASE_TAG = 'phone-control';
const MAX_RECENT_STEPS = 8;
const FOREGROUND = { mode: 'foreground_accessibility', displayId: 0 } as const;

const IDLE_STATE: PhoneControlState = {
  status: 'idle',
  mode: 'foreground_accessibility',
  taskId: null,
  conversationId: null,
  goal: null,
  targetPackageName: null,
  targetAppLabel: null,
  displayId: null,
  stepCount: 0,
  maxSteps: null,
  currentActionLabel: null,
  recentSteps: Object.freeze([]),
  latestScreenshotBase64: null,
  latestScreenshotUpdatedAt: null,
  pauseReason: null,
  pauseDetail: null,
  pendingConfirmation: null,
  pipState: 'closed',
  capsuleState: 'hidden',
  errorMessage: null,
  lastSelfCheck: null,
};

type PhoneControlPreferenceKey = Extract<keyof PreferenceSchema, `feature.phone_control.${string}`>;

type RuntimeDependencies = {
  driver: PhoneControlDriver;
  operator: PhoneOperatorAgent;
  preference: {
    get<Key extends PhoneControlPreferenceKey>(key: Key): Promise<PreferenceSchema[Key]>;
  };
  keepAlive: Pick<KeepAliveSource, 'acquire'>;
  screenAwake: ScreenAwakePort;
};

type ActiveTask = {
  gate: TaskGate;
  surface: PhoneControlSurface;
  lastWindow?: string;
  capsuleEnabled: boolean;
  capsuleWork: Promise<unknown>;
  handoff?: Promise<boolean>;
  done: Promise<PhoneControlTaskResult>;
};

export type PhoneControlToolPort = Pick<PhoneControlRuntime, 'listApps' | 'runTask'>;

export class PhoneControlRuntime implements PhoneControlModule {
  private snapshot: PhoneControlState = Object.freeze(IDLE_STATE);
  private readonly listeners = new Set<() => void>();
  private active?: ActiveTask;
  private disposal?: Promise<void>;

  constructor(private readonly deps: RuntimeDependencies) {}

  getSnapshot = (): PhoneControlState => this.snapshot;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  runSelfCheck = async () => {
    const check = await this.deps.driver.runSelfCheck();
    const issues = [...check.issues];
    Object.freeze(issues);
    this.publish({
      lastSelfCheck: Object.freeze({ ...check, issues }),
    });
    return check;
  };

  listInstalledApps = () => this.deps.driver.listInstalledApps();
  openAccessibilitySettings = () => this.deps.driver.openAccessibilitySettings();
  openOverlaySettings = () => this.deps.driver.openOverlaySettings();
  openWirelessDebuggingSettings = () => this.deps.driver.openWirelessDebuggingSettings();
  openXiaomiAutostartSettings = () => this.deps.driver.openXiaomiAutostartSettings();
  openXiaomiSecuritySettings = () => this.deps.driver.openXiaomiSecuritySettings();
  openAppDetailsSettings = () => this.deps.driver.openAppDetailsSettings();
  openBatteryOptimizationSettings = () => this.deps.driver.openBatteryOptimizationSettings();
  openOemBackgroundSettings = () => this.deps.driver.openOemBackgroundSettings();
  openOemDeveloperSecuritySettings = () => this.deps.driver.openOemDeveloperSecuritySettings();
  pairAndConnectWirelessShell: PhoneControlModule['pairAndConnectWirelessShell'] = (options) =>
    this.deps.driver.pairAndConnectWirelessShell(options);

  pauseTask = async () => {
    this.active?.gate.pause('manual');
  };
  resumeTask = async () => {
    const task = this.active;
    if (!task) return;
    const generation = task.gate.generation;
    if (task.handoff) await task.handoff;
    if (task.gate.generation === generation) task.gate.resume();
  };

  stopTask = async () => {
    const task = this.active;
    if (!task) return;
    task.gate.stop();
    await task.done;
  };

  setPipState = (pipState: PhoneControlPipState) => {
    this.publish({ pipState });
  };

  respondToConfirmation = async (id: string, approved: boolean) => {
    this.active?.gate.respondToConfirmation(id, approved);
  };

  bringTargetAppToForeground = async () => {
    const { targetPackageName } = this.snapshot;
    if (!targetPackageName || this.disposal) return false;
    const task = this.active;
    if (!task) return this.deps.driver.bringAppToForeground(targetPackageName);
    if (task.gate.isFinished) return false;
    if (task.handoff) return task.handoff;

    // Keep a resume from racing a change of display. The operator reobserves after the switch.
    const handoff = Promise.resolve().then(async () => {
      if (task.gate.isFinished) return false;
      const launched = await this.deps.driver.bringAppToForeground(targetPackageName);
      if (launched && task.surface.mode === 'virtual_display') {
        await this.deps.driver.destroyVirtualDisplay();
        this.setSurface(task, FOREGROUND);
      }
      return launched;
    });
    task.handoff = handoff;
    task.gate.pause(
      task.gate.pauseReason === 'sensitive_action' ? 'manual' : (task.gate.pauseReason ?? 'manual'),
    );
    try {
      return await handoff;
    } finally {
      task.handoff = undefined;
    }
  };

  listApps = async () => {
    await this.assertEnabled();
    return this.listInstalledApps();
  };

  runTask = (
    request: PhoneControlTaskRequest,
    signal: AbortSignal,
  ): Promise<PhoneControlTaskResult> => {
    if (this.active)
      return Promise.resolve({
        status: 'error',
        summary: 'Another Phone Control task is already active.',
        steps: [],
      });
    if (this.disposal || signal.aborted)
      return Promise.resolve({
        status: 'stopped',
        summary: 'Phone Control task stopped.',
        steps: [],
      });

    const controller = new AbortController();
    let publishedGeneration = 0;
    const gate = new TaskGate((state) => {
      if (gate.isFinished) controller.abort(new Error('Phone Control task ended.'));
      const shouldClearScreenshot = publishedGeneration !== gate.generation;
      publishedGeneration = gate.generation;
      this.publish({
        ...state,
        ...(shouldClearScreenshot
          ? { latestScreenshotBase64: null, latestScreenshotUpdatedAt: null }
          : {}),
      });
    });
    const abort = () => gate.stop();
    const task: ActiveTask = {
      gate,
      surface: FOREGROUND,
      capsuleEnabled: false,
      capsuleWork: Promise.resolve(),
      done: Promise.resolve()
        .then(() => this.executeTask(task, request, controller.signal))
        .finally(() => {
          signal.removeEventListener('abort', abort);
          this.active = undefined;
        }),
    };
    this.active = task;
    signal.addEventListener('abort', abort, { once: true });
    this.publish({
      ...IDLE_STATE,
      taskId: uuid(),
      goal: request.goal,
      conversationId: request.conversationId ?? null,
      targetPackageName: request.targetPackageName ?? null,
      maxSteps: request.maxSteps,
      pipState: 'collapsed',
      lastSelfCheck: this.snapshot.lastSelfCheck,
    });
    gate.start();
    return task.done;
  };

  dispose = () => {
    return (this.disposal ??= Promise.resolve().then(async () => {
      await this.stopTask();
      this.listeners.clear();
    }));
  };

  private async executeTask(
    task: ActiveTask,
    request: PhoneControlTaskRequest,
    signal: AbortSignal,
  ): Promise<PhoneControlTaskResult> {
    const { driver, operator, preference, screenAwake, keepAlive } = this.deps;
    const { gate } = task;
    const subscriptions: { remove(): void }[] = [];
    let awake: ReturnType<ScreenAwakePort['acquire']> | undefined;
    let alive: ReturnType<KeepAliveSource['acquire']> | undefined;
    try {
      signal.throwIfAborted();
      if (!Number.isSafeInteger(request.maxSteps) || request.maxSteps < 1 || request.maxSteps > 30)
        throw new Error('Phone Control requires an action limit from 1 to 30.');

      await this.assertEnabled();
      const [
        preferredMode,
        shouldStayAwake,
        shouldShowCapsule,
        confirmSensitiveActions,
        visionModelId,
        check,
        apps,
      ] = await Promise.all([
        preference.get('feature.phone_control.mode'),
        preference.get('feature.phone_control.keep_screen_awake'),
        preference.get('feature.phone_control.floating_capsule_enabled'),
        preference.get('feature.phone_control.confirm_sensitive_actions'),
        preference.get('feature.phone_control.vision_model_id'),
        this.runSelfCheck(),
        driver.listInstalledApps(),
      ]);
      signal.throwIfAborted();
      if (!check.platformSupported || !check.accessibilityEnabled || !check.canDispatchTouch)
        throw new Error(
          'Phone Control requires a supported Android device with its accessibility service enabled.',
        );
      const targetApp = apps.find(({ packageName }) => packageName === request.targetPackageName);
      if (request.targetPackageName && !targetApp)
        throw new Error(`Android app is not installed or available: ${request.targetPackageName}`);
      const visionModel = UniqueModelIdSchema.safeParse(visionModelId);

      if (shouldStayAwake) awake = screenAwake.acquire(LEASE_TAG);
      alive = keepAlive.acquire(LEASE_TAG, (error) => gate.pause('unknown', error.message));
      task.capsuleEnabled = shouldShowCapsule && check.overlayPermissionGranted;
      subscriptions.push(
        driver.addListener('onPhoneControlCapsuleAction', ({ action }) => {
          if (action === 'open') this.setPipState('expanded');
          if (action === 'user_done')
            void this.resumeTask().catch((error: unknown) =>
              logger.warn('Phone Control resume failed', { error }),
            );
          if (action === 'stop') gate.stop();
        }),
      );
      subscriptions.push(
        driver.addListener('onUserTouchInterrupt', ({ displayId, reason }) => {
          if (
            displayId === task.surface.displayId ||
            (reason === 'app_conflict' && task.surface.mode === 'virtual_display')
          )
            gate.pause(reason);
        }),
      );
      subscriptions.push(
        driver.addListener('onWindowStateEvent', ({ displayId, packageName, activityName }) => {
          if (displayId !== task.surface.displayId) return;
          const window = windowIdentity(packageName, activityName);
          if (task.lastWindow !== window) {
            task.lastWindow = window;
            gate.invalidateObservation();
          }
        }),
      );

      // A new virtual display has no app to observe until a specific target is launched.
      const surface =
        preferredMode === 'virtual_display' && !targetApp
          ? { ...FOREGROUND, degradedReason: 'target_app_required' }
          : await driver.prepareExecutionSurface({
              preferredMode,
              keepScreenAwake: shouldStayAwake,
            });
      this.setSurface(task, surface);
      signal.throwIfAborted();
      this.publish({ targetAppLabel: targetApp?.label ?? null });

      const result = await operator.run({
        request,
        visionModel: visionModel.success ? parseUniqueModelId(visionModel.data) : undefined,
        gate,
        signal,
        confirmSensitiveActions,
        targetApp,
        apps,
        getSurface: () => task.surface,
        onSurface: (active) => this.setSurface(task, active),
        onObservation: (screen) => {
          task.lastWindow = windowIdentity(screen.packageName, screen.activityName);
          this.publish({
            targetPackageName: targetApp?.packageName ?? screen.packageName ?? null,
            targetAppLabel: targetApp?.label ?? screen.appLabel ?? screen.packageName ?? null,
            ...(screen.screenshotBase64
              ? {
                  latestScreenshotBase64: screen.screenshotBase64,
                  latestScreenshotUpdatedAt: screen.capturedAt,
                }
              : {}),
          });
        },
        onAction: (currentActionLabel) => this.publish({ currentActionLabel }),
        onStep: (step) => this.recordStep(step),
      });
      if (result.status === 'error') gate.stop(new Error(result.summary));
      if (result.status === 'stopped') gate.stop();
      return result;
    } catch (error) {
      if (gate.status === 'stopped')
        return { status: 'stopped', summary: 'Phone Control task stopped.', steps: [] };
      const summary = error instanceof Error ? error.message : 'Phone Control task failed.';
      gate.stop(new Error(summary));
      return { status: 'error', summary, steps: [] };
    } finally {
      for (const subscription of subscriptions) subscription.remove();
      const hadCapsule = task.capsuleEnabled;
      task.capsuleEnabled = false;
      await Promise.allSettled([task.handoff, task.capsuleWork]);
      const cleaned = await Promise.allSettled([
        ...(task.surface.mode === 'virtual_display' ? [driver.destroyVirtualDisplay()] : []),
        ...(hadCapsule ? [driver.hideCapsule()] : []),
      ]);
      for (const result of cleaned) {
        if (result.status === 'rejected')
          logger.warn('Phone Control native cleanup failed', { error: result.reason });
      }
      awake?.release();
      alive?.release(gate.status === 'completed' ? 'completed' : undefined);
      this.publish({
        displayId: null,
        capsuleState: 'hidden',
        latestScreenshotBase64: null,
        latestScreenshotUpdatedAt: null,
      });
    }
  }

  private async assertEnabled() {
    if (this.disposal || !(await this.deps.preference.get('feature.phone_control.enabled'))) {
      throw new Error('Android Phone Control is disabled.');
    }
  }

  private setSurface(task: ActiveTask, surface: PhoneControlSurface) {
    task.surface = surface;
    task.lastWindow = undefined;
    this.publish({
      mode: surface.mode,
      displayId: surface.displayId,
      currentActionLabel: surface.degradedReason ?? null,
    });
  }

  private recordStep(step: PhoneControlTaskStep) {
    const recentSteps = [...this.snapshot.recentSteps, Object.freeze({ ...step })];
    this.publish({
      stepCount: step.stepIndex,
      recentSteps: Object.freeze(recentSteps.slice(-MAX_RECENT_STEPS)),
    });
  }

  private publish(patch: Partial<PhoneControlState>) {
    const task = this.active;
    const next = { ...this.snapshot, ...patch };
    const needUser =
      next.status === 'paused' || next.status === 'waiting_user' || next.status === 'confirming';
    if (task?.capsuleEnabled) {
      const state = needUser ? 'card' : next.status === 'running' ? 'pill' : 'hidden';
      const detail =
        next.pauseDetail ??
        next.pendingConfirmation?.summary ??
        next.currentActionLabel ??
        undefined;
      if (
        state !== this.snapshot.capsuleState ||
        detail !==
          (this.snapshot.pauseDetail ??
            this.snapshot.pendingConfirmation?.summary ??
            this.snapshot.currentActionLabel ??
            undefined)
      ) {
        next.capsuleState = state;
        task.capsuleWork = task.capsuleWork
          .then(async () => {
            if (task.capsuleEnabled)
              await this.deps.driver.updateCapsule({
                state,
                detail,
                busy: state === 'pill',
                needUser,
              });
          })
          .catch((error: unknown) => logger.warn('Phone Control capsule update failed', { error }));
      }
    }
    if (
      Object.keys(next).every(
        (key) =>
          next[key as keyof PhoneControlState] === this.snapshot[key as keyof PhoneControlState],
      )
    )
      return;
    if (next.pendingConfirmation) Object.freeze(next.pendingConfirmation);
    this.snapshot = Object.freeze(next);
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (error) {
        logger.warn('Phone Control state listener failed', { error });
      }
    }
  }
}

function windowIdentity(packageName: string | undefined, activityName: string | undefined) {
  return JSON.stringify([packageName, activityName]);
}
