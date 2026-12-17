import { v4 as uuid } from 'uuid';

import type { PreferenceService } from '@/backend/data/PreferenceService';
import type {
  KeepAliveLease,
  KeepAliveSource,
} from '@/backend/services/keepAlive/KeepAliveCoordinator';
import type { ScreenAwakePort } from '@/backend/services/screenAwake';
import { raceAbort } from '@/backend/utils/raceAbort';
import { isHelperConnected } from '@/shared/contracts/phoneControl';
import type {
  PhoneControlMode,
  PhoneControlModule,
  PhoneControlPipState,
  PhoneControlSelfCheck,
  PhoneControlState,
  PhoneControlTaskStep,
} from '@/shared/contracts/phoneControl';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { parseUniqueModelId, UniqueModelIdSchema } from '@/shared/data/types/model';

import { phoneControlAppBlocked } from './phoneControlAppAccess';
import type { PhoneControlDriver, PhoneControlSurface } from './PhoneControlDriver';
import {
  isInitialCherryWindow,
  type PhoneControlTaskRequest,
  type PhoneControlTaskResult,
  type PhoneOperatorAgent,
} from './PhoneOperatorAgent';
import { detectPhoneTakeover } from './phoneSafetyGuard';
import { TaskGate } from './TaskGate';

const logger = loggerService.withContext('PhoneControl');
const LEASE_TAG = 'phone-control';
const PAIRING_TIMEOUT_MS = 300_000;
const PAIRING_TERMINAL_PHASES = new Set(['idle', 'connected', 'failed', 'error', 'cancelled']);
const ENABLED = 'feature.phone_control.enabled';
const BLOCKED_PACKAGES = 'feature.phone_control.blocked_packages';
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

type RuntimeDependencies = {
  driver: PhoneControlDriver;
  operator: PhoneOperatorAgent;
  preference: Pick<PreferenceService, 'get' | 'readCached' | 'subscribeChange'>;
  ownPackageName?: string;
  confirmationTimeoutMs?: number;
  isAvailable?: () => boolean;
  keepAlive: Pick<KeepAliveSource, 'acquire'>;
  screenAwake: ScreenAwakePort;
};

type ActiveTask = {
  gate: TaskGate;
  surface?: PhoneControlSurface;
  lastWindow?: string;
  lastPackageName?: string;
  capsuleEnabled: boolean;
  capsuleWork: Promise<unknown>;
  handoff?: Promise<boolean>;
  resuming?: Promise<boolean>;
  resumeMode?: 'virtual_display';
  keepScreenAwake: boolean;
  launchSettlesAt: number;
  done: Promise<PhoneControlTaskResult>;
};

export type PhoneControlToolPort = Pick<PhoneControlRuntime, 'listApps' | 'runTask'>;

export class PhoneControlRuntime implements PhoneControlModule {
  private snapshot: PhoneControlState = Object.freeze(IDLE_STATE);
  private readonly listeners = new Set<() => void>();
  private readonly conversationListeners = new Set<(id: string) => void>();
  private active?: ActiveTask;
  private disposal?: Promise<void>;
  private selfCheckRequest = 0;
  private pairingSubscription?: { remove(): void };
  private pairingLease?: KeepAliveLease;
  private pairingTimer?: ReturnType<typeof setTimeout>;
  private pairingWork = Promise.resolve();

  constructor(private readonly deps: RuntimeDependencies) {}

  getSnapshot = (): PhoneControlState => this.snapshot;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  subscribeOpenConversation = (listener: (id: string) => void) => {
    this.conversationListeners.add(listener);
    return () => {
      this.conversationListeners.delete(listener);
    };
  };

  runSelfCheck = async () => {
    const request = ++this.selfCheckRequest;
    const check = await this.deps.driver.runSelfCheck().catch((error: unknown) => {
      // Do not advertise old permissions as ready after a failed refresh.
      if (request === this.selfCheckRequest && !this.disposal) {
        const { pairingStatus } = this.snapshot;
        this.publish({
          lastSelfCheck: null,
          pairingStatus: pairingStatus?.phase === 'connected' ? null : pairingStatus,
        });
      }
      throw error;
    });
    if (request !== this.selfCheckRequest || this.disposal) return check;
    const issues = [...check.issues];
    Object.freeze(issues);
    this.publish({
      lastSelfCheck: Object.freeze({ ...check, issues }),
    });
    return check;
  };

  reconnectHelper = async () => {
    const { preference, driver } = this.deps;
    if (
      this.disposal ||
      this.deps.isAvailable?.() === false ||
      !preference.readCached(ENABLED) ||
      preference.readCached('feature.phone_control.mode') !== 'virtual_display'
    )
      return false;
    return driver.reconnectHelper();
  };

  private async checkExecution(mode: PhoneControlMode, check: PhoneControlSelfCheck) {
    const virtual = mode === 'virtual_display';
    if (
      virtual &&
      check.accessibilityEnabled &&
      check.canCreateVirtualDisplay &&
      !isHelperConnected(check)
    ) {
      if (await this.reconnectHelper().catch(() => false)) check = await this.runSelfCheck();
    }
    if (
      !check.accessibilityEnabled ||
      !(check.canDispatchTouch || (virtual && isHelperConnected(check)))
    ) {
      if (virtual && check.accessibilityEnabled)
        throw new Error('Reconnect the Phone Control helper (wireless_shell_disconnected).');
      throw new Error(
        'Phone Control requires a supported Android device with its accessibility service enabled.',
      );
    }
    return check;
  }

  listInstalledApps = () => this.deps.driver.listInstalledApps();
  openAccessibilitySettings = () => this.deps.driver.openAccessibilitySettings();
  openOverlaySettings = () => this.deps.driver.openOverlaySettings();
  openWirelessDebuggingSettings = () => this.deps.driver.openWirelessDebuggingSettings();
  getHelperLaunchCommand = () => this.deps.driver.getHelperLaunchCommand();
  openAppDetailsSettings = () => this.deps.driver.openAppDetailsSettings();
  openBatteryOptimizationSettings = () => this.deps.driver.openBatteryOptimizationSettings();
  openOemBackgroundSettings = () => this.deps.driver.openOemBackgroundSettings();
  openOemDeveloperSecuritySettings = () => this.deps.driver.openOemDeveloperSecuritySettings();
  pairAndConnectWirelessShell: PhoneControlModule['pairAndConnectWirelessShell'] = (options) =>
    this.deps.driver.pairAndConnectWirelessShell(options);

  startGuidedPairing = () =>
    this.queuePairing(async () => {
      if (this.disposal) return false;
      if (this.pairingLease) return true;
      let started = false;
      try {
        this.pairingLease = this.deps.keepAlive.acquire('phone-control-pairing');
        this.pairingTimer = setTimeout(() => this.releasePairingLease(), PAIRING_TIMEOUT_MS);
        this.pairingSubscription ??= this.deps.driver.addListener(
          'onPairingStatusChanged',
          (status) => {
            if (PAIRING_TERMINAL_PHASES.has(status.phase)) this.releasePairingLease();
            this.publish({ pairingStatus: Object.freeze({ ...status }) });
            if (status.phase === 'connected') {
              void this.runSelfCheck().catch((error: unknown) =>
                logger.warn('Could not refresh Phone Control capabilities after pairing', {
                  error,
                }),
              );
            }
          },
        );
        started = await this.deps.driver.startGuidedPairing();
        return started;
      } finally {
        if (!started) this.clearPairingSubscription();
      }
    });

  stopGuidedPairing = () =>
    this.queuePairing(async () => {
      this.releasePairingLease();
      if (!this.pairingSubscription) return;
      try {
        await this.deps.driver.stopGuidedPairing();
      } finally {
        this.clearPairingSubscription();
      }
    });

  private queuePairing<T>(work: () => Promise<T>) {
    const result = this.pairingWork.then(work);
    this.pairingWork = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private releasePairingLease() {
    clearTimeout(this.pairingTimer);
    this.pairingTimer = undefined;
    this.pairingLease?.release();
    this.pairingLease = undefined;
  }

  private clearPairingSubscription() {
    this.releasePairingLease();
    this.pairingSubscription?.remove();
    this.pairingSubscription = undefined;
    if (this.snapshot.pairingStatus?.phase !== 'idle') this.publish({ pairingStatus: null });
  }

  grantRecommendedPermissions = () => this.deps.driver.grantRecommendedPermissions();

  pauseTask = async () => {
    this.active?.gate.pause('manual');
  };
  resumeTask = () => this.startResume(false);
  resumeOnMainScreen = () => this.startResume(true);

  private async startResume(onMainScreen: boolean) {
    const task = this.active;
    if (!task || (task.gate.status !== 'paused' && task.gate.status !== 'waiting_user'))
      return false;
    if (
      onMainScreen &&
      (!this.snapshot.targetPackageName ||
        (task.gate.pauseReason !== 'app_conflict' &&
          task.gate.pauseReason !== 'shell_disconnected'))
    )
      return false;
    if (task.resuming) return onMainScreen ? false : task.resuming;
    task.resuming = this.resume(task, onMainScreen).finally(() => {
      task.resuming = undefined;
    });
    return task.resuming;
  }

  private async clearMainDisplay(task: ActiveTask, target: string) {
    const { driver, ownPackageName } = this.deps;
    const signal = AbortSignal.any([task.gate.observationSignal, AbortSignal.timeout(1_500)]);
    try {
      const opened =
        ownPackageName &&
        (await raceAbort(
          driver.bringAppToForeground(ownPackageName).catch(() => false),
          signal,
        ));
      if (!opened) {
        signal.throwIfAborted();
        await raceAbort(driver.performAction({ type: 'home' }, 0, target), signal);
      }
      // Launch success is not foreground evidence. Never publish these display-zero probes.
      for (let attempt = 0; attempt < 5; attempt++) {
        if (attempt)
          await raceAbort(new Promise<void>((resolve) => setTimeout(resolve, 300)), signal);
        signal.throwIfAborted();
        const screen = await raceAbort(
          driver.captureState(0, false).catch(() => null),
          signal,
        );
        if (screen?.displayId !== 0) continue;
        if (screen.blockedReason === 'keyguard') {
          task.gate.stop();
          return false;
        }
        if (screen.packageName && screen.packageName !== target) return true;
      }
    } catch {
      return false;
    }
    return false;
  }

  private async resume(task: ActiveTask, onMainScreen: boolean) {
    const { gate } = task;
    const generation = gate.generation;
    const pendingHandoff = task.handoff;
    if (pendingHandoff && !(await pendingHandoff)) return false;
    if (gate.generation !== generation) return false;

    const { targetPackageName } = this.snapshot;
    if (targetPackageName && this.isAppBlocked(targetPackageName)) {
      gate.blockApp(targetPackageName);
      return false;
    }
    if (targetPackageName && targetPackageName === this.deps.ownPackageName) return false;
    if (
      !onMainScreen &&
      (task.resumeMode === 'virtual_display' || task.surface?.mode === 'virtual_display')
    ) {
      if (!targetPackageName) return false;
      const { driver } = this.deps;
      const current = await this.runSelfCheck().catch(() => null);
      if (gate.generation !== generation) return false;
      if (!current?.accessibilityEnabled) {
        gate.pause('unknown', 'accessibility_required');
        return false;
      }
      // A helper can disconnect while the operator is paused and no captures are running.
      if (task.surface?.mode === 'virtual_display') {
        const available = await driver.isSurfaceAvailable(task.surface, current).catch(() => false);
        if (gate.generation !== generation) return false;
        if (available && gate.pauseReason !== 'app_conflict') {
          gate.resume();
          return true;
        }
        task.resumeMode = 'virtual_display';
        task.surface = undefined;
        this.publish({ displayId: null });
        await driver.destroyVirtualDisplay().catch(() => undefined);
        if (gate.generation !== generation) return false;
      }
      const check = await this.checkExecution('virtual_display', current).catch(() => null);
      if (gate.generation !== generation) return false;
      if (!check || !isHelperConnected(check)) {
        gate.pause('shell_disconnected');
        return false;
      }
      const cleared = await this.clearMainDisplay(task, targetPackageName);
      if (gate.generation !== generation) return false;
      if (!cleared) {
        gate.pause('app_conflict', 'virtual_display_conflict');
        return false;
      }
      const surface = await driver
        .prepareExecutionSurface({
          selfCheck: check,
          preferredMode: 'virtual_display',
          keepScreenAwake: task.keepScreenAwake,
        })
        .catch(() => null);
      if (!surface) {
        if (gate.generation === generation) gate.pause('shell_disconnected');
        return false;
      }
      let restored = false;
      try {
        if (gate.generation !== generation || this.isAppBlocked(targetPackageName)) return false;
        const launched = await driver
          .launchApp(targetPackageName, surface.displayId)
          .catch(() => false);
        if (gate.generation !== generation) return false;
        if (!launched) {
          gate.pause('app_conflict', 'virtual_display_conflict');
          return false;
        }
        task.resumeMode = undefined;
        this.setSurface(task, surface);
        restored = true;
      } finally {
        if (!restored) await driver.destroyVirtualDisplay().catch(() => undefined);
      }
    } else if (
      (onMainScreen || task.surface?.mode === 'foreground_accessibility') &&
      targetPackageName
    ) {
      if (onMainScreen) {
        const check = await this.runSelfCheck().catch(() => null);
        if (gate.generation !== generation) return false;
        if (!check?.accessibilityEnabled || !check.canDispatchTouch) {
          gate.pause('app_conflict', 'accessibility_required');
          return false;
        }
      }
      const restored = await this.deps.driver.restoreForeground(
        targetPackageName,
        gate.observationSignal,
        this.isAppBlocked,
      );
      if (gate.generation !== generation) return false;
      if (restored?.packageName && this.isAppBlocked(restored.packageName)) {
        gate.blockApp(restored.packageName);
        return false;
      }
      if (restored?.blockedReason === 'keyguard') {
        gate.stop();
        return false;
      }
      if (restored?.blockedReason) {
        gate.pause(detectPhoneTakeover(restored) ?? 'app_conflict');
        return false;
      }
      if (!restored) {
        gate.pause('app_conflict', 'return_to_app');
        return false;
      }
      if (onMainScreen) {
        if (task.surface?.mode === 'virtual_display') {
          await this.deps.driver.destroyVirtualDisplay();
          if (gate.generation !== generation) return false;
        }
        task.resumeMode = undefined;
        this.setSurface(task, FOREGROUND);
      }
    }
    if (gate.generation !== generation) return false;
    gate.resume();
    return true;
  }

  stopTask = async () => {
    const task = this.active;
    if (!task) return;
    task.gate.stop();
    await task.done;
  };

  setPipState = (pipState: PhoneControlPipState) => {
    this.publish({ pipState });
  };

  respondToConfirmation: PhoneControlModule['respondToConfirmation'] = async (id, choice) => {
    this.active?.gate.respondToConfirmation(id, choice);
  };

  bringTargetAppToForeground = async () => {
    const { targetPackageName } = this.snapshot;
    if (
      !targetPackageName ||
      targetPackageName === this.deps.ownPackageName ||
      this.isAppBlocked(targetPackageName) ||
      this.disposal
    )
      return false;
    const task = this.active;
    if (!task) return this.deps.driver.bringAppToForeground(targetPackageName);
    if (!task.surface || task.gate.isFinished || task.gate.status === 'confirming') return false;
    if (task.handoff) return task.handoff;
    if (task.resuming) return false;

    // Keep a resume from racing a change of display. The operator reobserves after the switch.
    const handoff = Promise.resolve().then(async () => {
      if (task.gate.isFinished || this.isAppBlocked(targetPackageName)) return false;
      const launched = await this.deps.driver.bringAppToForeground(targetPackageName);
      if (launched && task.surface?.mode === 'virtual_display') {
        await this.deps.driver.destroyVirtualDisplay();
        task.resumeMode = 'virtual_display';
        this.setSurface(task, FOREGROUND);
      }
      return launched;
    });
    task.handoff = handoff;
    task.gate.pause(task.gate.pauseReason ?? 'manual');
    try {
      return await handoff;
    } finally {
      task.handoff = undefined;
    }
  };

  listApps = async () => {
    await this.assertEnabled();
    const apps = await this.listInstalledApps();
    return apps.filter((app) => !this.isAppBlocked(app.packageName));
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

    if (request.targetPackageName && this.isAppBlocked(request.targetPackageName))
      return Promise.resolve({ ...phoneControlAppBlocked(request.targetPackageName), steps: [] });

    const controller = new AbortController();
    let publishedGeneration = 0;
    const gate = new TaskGate(
      (state) => {
        if (gate.isFinished) controller.abort(new Error('Phone Control task ended.'));
        const shouldClearScreenshot = publishedGeneration !== gate.generation;
        publishedGeneration = gate.generation;
        const lostDisplay =
          state.status === 'waiting_user' &&
          state.pauseReason === 'shell_disconnected' &&
          task.surface?.mode === 'virtual_display';
        if (lostDisplay) {
          task.resumeMode = 'virtual_display';
          task.surface = undefined;
        }
        this.publish({
          ...state,
          ...(lostDisplay && { displayId: null }),
          ...(state.pauseReason === 'confirmation_timeout' &&
            this.snapshot.pipState === 'closed' && {
              pipState: 'collapsed' as const,
            }),
          ...(shouldClearScreenshot
            ? { latestScreenshotBase64: null, latestScreenshotUpdatedAt: null }
            : {}),
        });
      },
      request.provenance,
      {
        confirmationTimeoutMs: this.deps.confirmationTimeoutMs,
        autonomous:
          this.deps.preference.readCached('feature.phone_control.confirm_sensitive_actions') ===
          false,
      },
    );
    const abort = () => gate.stop();
    const task: ActiveTask = {
      gate,
      keepScreenAwake: false,
      launchSettlesAt: 0,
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
      this.releasePairingLease();
      try {
        await Promise.all([this.stopTask(), this.stopGuidedPairing()]);
      } finally {
        this.listeners.clear();
        this.conversationListeners.clear();
      }
    }));
  };

  private async executeTask(
    task: ActiveTask,
    request: PhoneControlTaskRequest,
    signal: AbortSignal,
  ): Promise<PhoneControlTaskResult> {
    const { driver, operator, preference, screenAwake, keepAlive, ownPackageName } = this.deps;
    const isEnabled = () => preference.readCached(ENABLED);
    const { gate } = task;
    const subscriptions: { remove(): void }[] = [];
    let awake: ReturnType<ScreenAwakePort['acquire']> | undefined;
    let alive: ReturnType<KeepAliveSource['acquire']> | undefined;
    try {
      signal.throwIfAborted();
      if (!Number.isSafeInteger(request.maxSteps) || request.maxSteps < 1 || request.maxSteps > 30)
        throw new Error('Phone Control requires an action limit from 1 to 30.');

      subscriptions.push({
        remove: preference.subscribeChange(ENABLED)(() => {
          if (!isEnabled()) gate.stop();
        }),
      });
      await this.assertEnabled();
      signal.throwIfAborted();
      const syncBlockedPackages = () =>
        driver.setBlockedPackages(preference.readCached(BLOCKED_PACKAGES));
      subscriptions.push({
        remove: preference.subscribeChange(BLOCKED_PACKAGES)(() => {
          void syncBlockedPackages().catch(() =>
            gate.stop(new Error('Could not update the Android app block list.')),
          );
          for (const packageName of [request.targetPackageName, task.lastPackageName]) {
            if (packageName && this.isAppBlocked(packageName)) {
              gate.blockApp(packageName);
              return;
            }
          }
          // A different app may already be visible alongside the task in a full-display frame.
          gate.invalidateObservation();
        }),
      });
      if (request.targetPackageName && this.isAppBlocked(request.targetPackageName))
        gate.blockApp(request.targetPackageName);

      await syncBlockedPackages();
      signal.throwIfAborted();
      const [preferredMode, shouldStayAwake, shouldShowCapsule, visionModelId, initialCheck, apps] =
        await Promise.all([
          preference.get('feature.phone_control.mode'),
          preference.get('feature.phone_control.keep_screen_awake'),
          preference.get('feature.phone_control.floating_capsule_enabled'),
          preference.get('feature.phone_control.vision_model_id'),
          this.runSelfCheck(),
          driver.listInstalledApps(),
        ]);
      signal.throwIfAborted();
      if (!initialCheck.platformSupported)
        throw new Error('Phone Control requires a supported Android device.');
      const targetApp = apps.find(({ packageName }) => packageName === request.targetPackageName);
      if (request.targetPackageName && (!targetApp || request.targetPackageName === ownPackageName))
        throw new Error(`Android app is not installed or available: ${request.targetPackageName}`);
      const visionModel = UniqueModelIdSchema.safeParse(visionModelId);
      if (visionModelId && !visionModel.success) throw new Error('vision_model_unavailable');

      // A new virtual display has no app to observe until a specific target is launched.
      if (preferredMode === 'virtual_display' && !targetApp)
        throw new Error('Background mode requires package_name from phone_list_apps.');
      const check = await this.checkExecution(preferredMode, initialCheck);
      signal.throwIfAborted();
      task.keepScreenAwake = shouldStayAwake;
      const surface = await driver.prepareExecutionSurface({
        preferredMode,
        keepScreenAwake: shouldStayAwake,
        selfCheck: check,
      });
      this.setSurface(task, surface);
      signal.throwIfAborted();

      if (shouldStayAwake) awake = screenAwake.acquire(LEASE_TAG);
      alive = keepAlive.acquire(LEASE_TAG, (error) => {
        logger.warn('Phone Control keep-alive failed', { error });
        gate.pause('unknown', 'keep_alive_failed');
      });
      task.capsuleEnabled = shouldShowCapsule && check.overlayPermissionGranted;
      const openTask = (expand = true) => {
        if (expand) this.setPipState('expanded');
        void driver.bringCherryToForeground(ownPackageName).catch((error: unknown) => {
          logger.warn('Could not open Cherry for Phone Control', { error });
        });
        if (request.conversationId) {
          for (const listener of this.conversationListeners) {
            try {
              listener(request.conversationId);
            } catch (error) {
              logger.warn('Could not open the Phone Control conversation', { error });
            }
          }
        }
      };
      const resumeFromCapsule = async () => {
        if (task.resuming || (gate.status !== 'paused' && gate.status !== 'waiting_user')) return;
        const background =
          task.resumeMode === 'virtual_display' || task.surface?.mode === 'virtual_display';
        const resumed = await this.resumeTask().catch((error: unknown) => {
          logger.warn('Phone Control resume failed', { error });
          return false;
        });
        if (resumed || gate.isFinished || this.active !== task || task.resuming) return;
        if (gate.status !== 'paused' && gate.status !== 'waiting_user') return;
        gate.pause('app_conflict', background ? 'virtual_display_conflict' : 'return_to_app');
        openTask();
      };
      subscriptions.push(
        driver.addListener('onPhoneControlCapsuleAction', ({ action }) => {
          if (action === 'open') openTask(true);
          if (action === 'review_confirm' || action === 'open_confirmation') openTask(false);
          if (action === 'user_done') void resumeFromCapsule();
          if (action === 'stop') gate.stop();
        }),
      );
      subscriptions.push(
        driver.addListener('onUserTouchInterrupt', ({ displayId, reason }) => {
          if (!task.surface || gate.status === 'confirming') return;
          if (
            displayId === task.surface.displayId ||
            (reason === 'app_conflict' && task.surface.mode === 'virtual_display')
          )
            gate.pause(reason);
        }),
      );
      subscriptions.push(
        driver.addListener(
          'onWindowStateEvent',
          ({ displayId, packageName, activityName, blockedReason }) => {
            if (blockedReason === 'keyguard') {
              gate.stop();
              return;
            }
            if (!task.surface || displayId !== task.surface.displayId) return;
            if (packageName && this.isAppBlocked(packageName)) {
              gate.blockApp(packageName);
              return;
            }
            if (gate.status === 'confirming') {
              // Cherry is brought to display 0 to ask for confirmation. Revalidate the target
              // after returning. Only an unexpected package change on the task display ends review.
              if (
                task.surface.mode === 'virtual_display' &&
                task.lastPackageName &&
                packageName !== task.lastPackageName
              ) {
                gate.invalidateObservation();
              }
              if (task.surface.mode === 'virtual_display' && blockedReason) {
                gate.pause(blockedReason === 'system_dialog' ? 'system_dialog' : 'app_conflict');
              }
              return;
            }
            const expectedCherryWindow =
              blockedReason === 'protected_app' &&
              (isInitialCherryWindow(
                task.surface,
                this.snapshot.stepCount,
                request.targetPackageName,
                ownPackageName,
                packageName,
              ) ||
                (packageName &&
                  packageName === ownPackageName &&
                  task.surface.mode === 'foreground_accessibility' &&
                  (Date.now() < task.launchSettlesAt ||
                    task.resuming ||
                    task.resumeMode === 'virtual_display')));
            if (blockedReason && !expectedCherryWindow) {
              gate.pause(blockedReason === 'system_dialog' ? 'system_dialog' : 'app_conflict');
              return;
            }
            const window = windowIdentity(packageName, activityName);
            if (task.lastWindow !== window) {
              task.lastWindow = window;
              task.lastPackageName = packageName;
              gate.invalidateObservation();
            }
          },
        ),
      );

      this.publish({ targetAppLabel: targetApp?.label ?? null });

      const result = await operator.run({
        request,
        visionModel: visionModel.success ? parseUniqueModelId(visionModel.data) : undefined,
        gate,
        signal,
        ownPackageName,
        isEnabled,
        isAppBlocked: this.isAppBlocked,
        targetApp,
        apps,
        getSurface: () => {
          if (!task.surface) throw new Error('Phone Control has no active display.');
          return task.surface;
        },
        isPreviewActive: () => this.snapshot.pipState !== 'closed',
        onLaunchSettling: (until) => {
          task.launchSettlesAt = until;
        },
        onObservation: (screen) => {
          task.lastWindow = windowIdentity(screen.packageName, screen.activityName);
          task.lastPackageName = screen.packageName;
          if (screen.packageName === ownPackageName) {
            this.publish({
              targetPackageName: null,
              targetAppLabel: null,
              latestScreenshotBase64: null,
              latestScreenshotUpdatedAt: null,
            });
            return;
          }
          this.publish({
            targetPackageName: targetApp?.packageName ?? screen.packageName ?? null,
            targetAppLabel: targetApp?.label ?? screen.appLabel ?? screen.packageName ?? null,
            ...(screen.screenshotBase64
              ? {
                  latestScreenshotBase64: screen.screenshotBase64,
                  latestScreenshotUpdatedAt: screen.capturedAt,
                }
              : task.surface?.mode === 'virtual_display'
                ? { latestScreenshotBase64: null, latestScreenshotUpdatedAt: null }
                : {}),
          });
        },
        onAction: (currentActionLabel) => this.publish({ currentActionLabel }),
        onStep: (step) => this.recordStep(step),
      });
      if (gate.appBlocked)
        return { ...phoneControlAppBlocked(gate.appBlocked), steps: result.steps };
      if (result.status === 'error' || result.status === 'action_denied')
        gate.stop(new Error(result.summary));
      if (result.status === 'stopped') gate.stop();
      return result;
    } catch (error) {
      if (gate.appBlocked) return { ...phoneControlAppBlocked(gate.appBlocked), steps: [] };
      if (gate.status === 'stopped')
        return { status: 'stopped', summary: 'Phone Control task stopped.', steps: [] };
      const summary = error instanceof Error ? error.message : 'Phone Control task failed.';
      gate.stop(new Error(summary));
      return { status: 'error', summary, steps: [] };
    } finally {
      for (const subscription of subscriptions) subscription.remove();
      const hadCapsule = task.capsuleEnabled;
      task.capsuleEnabled = false;
      await Promise.allSettled([task.handoff, task.resuming, task.capsuleWork]);
      const cleaned = await Promise.allSettled([
        ...(task.surface?.mode === 'virtual_display' ? [driver.destroyVirtualDisplay()] : []),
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

  private isAppBlocked = (packageName: string) =>
    this.deps.preference.readCached(BLOCKED_PACKAGES).includes(packageName);

  private async assertEnabled() {
    if (
      this.disposal ||
      this.deps.isAvailable?.() === false ||
      !(await this.deps.preference.get(ENABLED))
    ) {
      throw new Error('Android Phone Control is disabled.');
    }
  }

  private setSurface(task: ActiveTask, surface: PhoneControlSurface) {
    task.surface = surface;
    task.lastWindow = undefined;
    task.lastPackageName = undefined;
    this.publish({
      mode: surface.mode,
      displayId: surface.displayId,
      currentActionLabel: null,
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
      // Native cards provide their own localized fallback when no model label is available.
      const detail =
        next.pendingConfirmation?.summary ??
        (needUser ? undefined : (next.currentActionLabel ?? undefined));
      const previousDetail =
        this.snapshot.pendingConfirmation?.summary ??
        (this.snapshot.capsuleState === 'card'
          ? undefined
          : (this.snapshot.currentActionLabel ?? undefined));
      if (
        state !== this.snapshot.capsuleState ||
        detail !== previousDetail ||
        (next.status === 'confirming') !== (this.snapshot.status === 'confirming')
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
                confirming: next.status === 'confirming',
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
