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
  PhoneCompanionContext,
  PhoneControlAppInfo,
  PhoneControlMode,
  PhoneControlModule,
  PhoneControlPipState,
  PhoneControlSelfCheck,
  PhoneControlState,
  PhoneControlTakeoverReason,
  PhoneControlTaskStep,
} from '@/shared/contracts/phoneControl';
import type { VoiceModule } from '@/shared/contracts/voice';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { parseUniqueModelId, UniqueModelIdSchema } from '@/shared/data/types/model';
import { isInteractiveDeviceRun } from '@/shared/utils/actionRiskPolicy';

import { phoneAvatar } from './phoneAvatar';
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
// Keep the KeepAlive lease alive across retryable 'failed' pairing attempts while the notification stays active.
const PAIRING_TERMINAL_PHASES = new Set(['idle', 'connected', 'error', 'cancelled']);
const ENABLED = 'feature.phone_control.enabled';
const FLOATING = 'feature.phone_control.floating_capsule_enabled';
const COMPANION = 'feature.phone_control.companion_enabled';
const BLOCKED_PACKAGES = 'feature.phone_control.blocked_packages';
const MAX_RECENT_STEPS = 8;
const COMPLETION_LINGER_MS = 3_000;
const FOREGROUND = { mode: 'foreground_accessibility', displayId: 0 } as const;

const PAUSE_CAPSULE_DETAIL: Record<PhoneControlTakeoverReason, string> = {
  login: 'Sign in required',
  captcha: 'Verification required',
  payment: 'Payment approval required',
  system_dialog: 'System prompt needs attention',
  user_interrupt: 'Paused by touch',
  app_conflict: 'App switched or in use',
  shell_disconnected: 'Helper reconnecting',
  sensitive_action: 'Confirmation required',
  confirmation_timeout: 'Confirmation timed out',
  manual: 'Paused',
  unknown: 'Needs attention',
};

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
  manualControl: false,
  handedOffToMain: false,
  audioMuted: false,
  previewRedacted: false,
  completedAt: null,
  pauseReason: null,
  pauseDetail: null,
  pendingConfirmation: null,
  pipState: 'closed',
  capsuleState: 'hidden',
  operatorPhase: undefined,
  voiceResult: null,
  errorMessage: null,
  lastSelfCheck: null,
};

function controlsMainScreen(state: PhoneControlState) {
  return (
    state.status === 'running' && state.mode === 'foreground_accessibility' && state.displayId === 0
  );
}

type RuntimeDependencies = {
  driver: PhoneControlDriver;
  speak?: VoiceModule['speak'];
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
  displayOwner?: string;
  context?: PhoneCompanionContext;
  surface?: PhoneControlSurface;
  lastWindow?: string;
  lastPackageName?: string;
  mutedPackageName?: string;
  movedMainTaskId?: number;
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
  private readonly conversationListeners = new Set<(id: string, draftAgentId?: string) => void>();
  private companion?: PhoneCompanionContext;
  private companionSubscriptions: (() => void)[] = [];
  private voiceListener?: { remove(): void };
  private speech?: AbortController;
  private active?: ActiveTask;
  private retainedDisplay?: {
    surface: PhoneControlSurface;
    conversationId: string;
    packageName: string;
    unsubscribe(): void;
  };
  private displayClosed = Promise.resolve(true);
  private disposal?: Promise<void>;
  private selfCheckRequest = 0;
  private pairingSubscription?: { remove(): void };
  private pairingLease?: KeepAliveLease;
  private pairingTimer?: ReturnType<typeof setTimeout>;
  private completionSubscription?: { remove(): void };
  private completionTimer?: ReturnType<typeof setTimeout>;
  private pairingWork = Promise.resolve();

  constructor(private readonly deps: RuntimeDependencies) {}

  setBootRestoreEnabled = (enabled: boolean) => {
    if (this.disposal || this.deps.isAvailable?.() === false) return Promise.resolve();
    return this.deps.driver.setBootRestoreEnabled(enabled).catch(() => undefined);
  };

  private syncBootRestoreEnabled() {
    return this.setBootRestoreEnabled(Boolean(this.deps.preference.readCached(ENABLED)));
  }

  getSnapshot = (): PhoneControlState => this.snapshot;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  subscribeOpenConversation = (listener: (id: string, draftAgentId?: string) => void) => {
    this.conversationListeners.add(listener);
    return () => {
      this.conversationListeners.delete(listener);
    };
  };

  setCompanionContext = (context: PhoneCompanionContext | null) => {
    if (this.disposal || this.deps.isAvailable?.() === false) return;
    this.companion = context ?? undefined;
    if (!this.companionSubscriptions.length && context) {
      this.companionSubscriptions = ([ENABLED, FLOATING, COMPANION] as const).map((key) =>
        this.deps.preference.subscribeChange(key)(this.refreshCompanion),
      );
    }
    this.refreshCompanion();
  };

  private companionEnabled() {
    const { preference } = this.deps;
    return (
      !this.disposal &&
      !!this.companion &&
      preference.readCached(ENABLED) &&
      preference.readCached(FLOATING) &&
      preference.readCached(COMPANION)
    );
  }

  private refreshCompanion = () => {
    const { driver } = this.deps;
    const context = this.companion;
    if (!context || !this.companionEnabled()) {
      this.speech?.abort();
      if (this.voiceListener) {
        this.voiceListener.remove();
        this.voiceListener = undefined;
        if (!this.active) void driver.hideCapsule().catch(() => undefined);
      }
      return;
    }
    this.voiceListener ??= driver.addListener('onPhoneVoiceCommand', ({ text }) => {
      void this.handleVoiceCommand(text.trim()).catch(() => {
        if (this.companion) this.voiceError(this.companion.labels.failed);
      });
    });
    if (this.active || this.completionTimer) return;
    void driver
      .updateCapsule({
        state: 'ball',
        detail: context.labels.prompt,
        avatar: phoneAvatar(context.avatar, 'idle', context.dark),
        sleepingAvatar: phoneAvatar(context.avatar, 'sleeping', context.dark),
      })
      .catch(() => undefined);
  };

  private voiceError(detail: string) {
    if (!this.companion || !this.companionEnabled() || this.active) return;
    this.clearCompletionTimer();
    void this.deps.driver
      .updateCapsule({
        state: 'pill',
        detail,
        avatar: phoneAvatar(this.companion.avatar, 'error', this.companion.dark),
      })
      .catch(() => undefined);
    this.completionTimer = setTimeout(() => {
      this.completionTimer = undefined;
      this.refreshCompanion();
    }, COMPLETION_LINGER_MS);
    this.completionTimer.unref?.();
  }

  private async handleVoiceCommand(goal: string) {
    const context = this.companion;
    if (!context || !this.companionEnabled() || this.active || this.completionTimer) return;
    this.speech?.abort();
    if (!goal || goal.length > 4000) return this.voiceError(context.labels.unavailable);
    const { preference, driver } = this.deps;
    const model = UniqueModelIdSchema.safeParse(
      context.model ??
        preference.readCached('agent.default_model_id') ??
        preference.readCached('feature.phone_control.vision_model_id'),
    );
    if (!model.success) return this.voiceError(context.labels.missingModel);
    const apps = await driver.listInstalledApps();
    if (this.companion !== context || !this.companionEnabled() || this.active) return;
    const spoken = goal.toLowerCase();
    const matches = apps.filter(({ label }) => {
      const name = label.trim().toLowerCase();
      const index = spoken.indexOf(name);
      if (index < 0 || !name) return false;
      // Do not launch an app named "Line" for a phrase like "read the headlines".
      const before = spoken[index - 1] ?? '';
      const after = spoken[index + name.length] ?? '';
      return (
        !(/[a-z0-9]/.test(before) && /^[a-z0-9]/.test(name)) &&
        !(/[a-z0-9]/.test(after) && /[a-z0-9]$/.test(name))
      );
    });
    const target = matches[0]?.packageName;
    if (
      matches.length > 1 ||
      (target && (target === this.deps.ownPackageName || this.isAppBlocked(target))) ||
      (!target && preference.readCached('feature.phone_control.mode') === 'virtual_display')
    ) {
      return this.voiceError(context.labels.missingApp);
    }
    // Only an explicit tap and final system transcript take this path.
    const result = await this.startTask(
      {
        goal,
        conversationId: context.conversationId,
        targetPackageName: target,
        model: parseUniqueModelId(model.data),
        maxSteps: 12,
        provenance: { origin: 'ui', attendance: 'interactive' },
      },
      new AbortController().signal,
      apps,
      context,
    );
    if (!this.companionEnabled() || this.active || this.companion?.agentId !== context.agentId)
      return;
    if (
      result.status === 'completed' &&
      preference.readCached('feature.voice.background_reading')
    ) {
      this.speech = new AbortController();
      await this.deps
        .speak?.(result.summary, {
          inputFormat: 'plainText',
          key: 'phone-control',
          signal: this.speech.signal,
          systemLabels: context.labels.speech,
        })
        .catch(() => undefined);
    } else if (result.status !== 'completed' && result.status !== 'stopped') {
      this.voiceError(context.labels.failed);
    }
  }

  runSelfCheck = async () => {
    void this.syncBootRestoreEnabled();
    const request = ++this.selfCheckRequest;
    const check = await this.deps.driver.runSelfCheck().catch((error: unknown) => {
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
    if (this.retainedDisplay && (!check.accessibilityEnabled || !isHelperConnected(check)))
      void this.closeRetainedDisplay();
    const issues = [...check.issues];
    Object.freeze(issues);
    this.publish({
      lastSelfCheck: Object.freeze({ ...check, issues }),
    });
    this.refreshCompanion();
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

  repairAccessibility = async () => {
    const ok = await this.deps.driver.repairAccessibility();
    if (ok) void this.runSelfCheck().catch(() => undefined);
    return ok;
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

  private clearCompletionTimer() {
    this.completionSubscription?.remove();
    this.completionSubscription = undefined;
    if (this.completionTimer) {
      clearTimeout(this.completionTimer);
      this.completionTimer = undefined;
    }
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

  beginManualControl = async () => {
    const task = this.active;
    if (!task || task.surface?.mode !== 'virtual_display' || task.movedMainTaskId != null)
      return false;
    return task.gate.beginManualControl();
  };

  endManualControl = async (options?: { resume?: boolean }) => {
    const task = this.active;
    if (!task || !task.gate.manualControl) return;
    task.gate.endManualControl(options?.resume ?? true);
  };

  toggleAudioMute = async () => {
    const task = this.active;
    const pkg = task?.mutedPackageName ?? this.snapshot.targetPackageName;
    if (!task || task.surface?.mode !== 'virtual_display' || !pkg) return false;
    const nextMuted = !this.snapshot.audioMuted;
    const ok = await this.deps.driver.setAudioMuted(pkg, nextMuted).catch(() => false);
    if (ok) {
      task.mutedPackageName = nextMuted ? pkg : undefined;
      this.publish({ audioMuted: nextMuted });
    }
    return ok;
  };

  sendVirtualBackKey = async () => {
    const task = this.active;
    if (!task?.surface || task.surface.mode !== 'virtual_display') return false;
    return this.deps.driver.sendKey(task.surface.displayId, 'back').catch(() => false);
  };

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
      if (task.surface?.mode === 'virtual_display') {
        const available = await driver.isSurfaceAvailable(task.surface, current).catch(() => false);
        if (gate.generation !== generation) return false;
        if (available && task.movedMainTaskId) {
          const movedBack = await driver
            .returnTaskToVirtual(task.movedMainTaskId, task.surface.displayId)
            .catch(() => false);
          if (gate.generation !== generation) return false;
          if (movedBack) {
            task.movedMainTaskId = undefined;
            this.publish({ handedOffToMain: false });
            if (task.mutedPackageName && this.snapshot.audioMuted) {
              void driver.setAudioMuted(task.mutedPackageName, true).catch(() => false);
            }
            gate.resume();
            return true;
          }
        }
        if (available && !task.movedMainTaskId && gate.pauseReason !== 'app_conflict') {
          gate.resume();
          return true;
        }
        task.resumeMode = 'virtual_display';
        task.movedMainTaskId = undefined;
        task.surface = undefined;
        this.publish({ displayId: null, handedOffToMain: false });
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
        task.movedMainTaskId = undefined;
        this.publish({ handedOffToMain: false });
        this.setSurface(task, surface);
        if (task.mutedPackageName && this.snapshot.audioMuted) {
          void driver.setAudioMuted(task.mutedPackageName, true).catch(() => false);
        }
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
        if (task.mutedPackageName) {
          await this.deps.driver.setAudioMuted(task.mutedPackageName, false).catch(() => false);
          task.mutedPackageName = undefined;
          this.publish({ audioMuted: false });
        }
        if (task.surface?.mode === 'virtual_display') {
          await this.deps.driver.destroyVirtualDisplay();
          if (gate.generation !== generation) return false;
        }
        task.resumeMode = undefined;
        task.movedMainTaskId = undefined;
        this.publish({ handedOffToMain: false });
        this.setSurface(task, FOREGROUND);
      }
    }
    if (gate.generation !== generation) return false;
    gate.resume();
    return true;
  }

  stopTask = async () => {
    const task = this.active;
    if (task) {
      task.gate.stop();
      await task.done;
      if (this.active) return;
    }
    await this.closeRetainedDisplay();
  };

  // The chat may keep its screen between requests. A finished task owns no input,
  // approval, wake lock, or model session while the display is parked.
  private retainDisplay(surface: PhoneControlSurface, target: string, conversationId: string) {
    const { driver, preference } = this.deps;
    const close = () => {
      if (this.retainedDisplay?.surface === surface) void this.closeRetainedDisplay();
    };
    const enabled = preference.subscribeChange(ENABLED)(() => {
      if (!preference.readCached(ENABLED)) close();
    });
    const mode = preference.subscribeChange('feature.phone_control.mode')(close);
    const blocked = preference.subscribeChange(BLOCKED_PACKAGES)(() => {
      if (this.isAppBlocked(target)) close();
    });
    const window = driver.addListener('onWindowStateEvent', (event) => {
      if (
        event.blockedReason === 'keyguard' ||
        (event.displayId === surface.displayId &&
          (event.blockedReason || (event.packageName && event.packageName !== target)))
      )
        close();
    });
    const interrupt = driver.addListener('onUserTouchInterrupt', ({ reason }) => {
      if (reason === 'app_conflict') close();
    });
    this.retainedDisplay = {
      surface,
      conversationId,
      packageName: target,
      unsubscribe() {
        enabled();
        mode();
        blocked();
        window.remove();
        interrupt.remove();
      },
    };
  }

  private closeRetainedDisplay() {
    if (!this.retainedDisplay) return this.displayClosed;
    this.retainedDisplay.unsubscribe();
    this.retainedDisplay = undefined;
    this.displayClosed = this.deps.driver.destroyVirtualDisplay().then(
      () => true,
      (error: unknown) => {
        logger.warn('Could not close the retained phone display', { error });
        return false;
      },
    );
    this.publish({
      displayId: null,
      pipState: 'closed',
      latestScreenshotBase64: null,
      latestScreenshotUpdatedAt: null,
    });
    return this.displayClosed;
  }

  setPipState = (pipState: PhoneControlPipState) => {
    this.publish({ pipState, ...(pipState === 'closed' && { voiceResult: null }) });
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

    const handoff = Promise.resolve().then(async () => {
      if (task.gate.isFinished || this.isAppBlocked(targetPackageName)) return false;
      // Non-destructive moveTask first so virtual display stays alive and resume returns the exact task state.
      if (task.surface?.mode === 'virtual_display') {
        const movedTaskId = await this.deps.driver
          .moveTaskToMain(task.surface.displayId)
          .catch(() => -1);
        if (movedTaskId > 0) {
          task.movedMainTaskId = movedTaskId;
          this.publish({ handedOffToMain: true });
          // Restore target-app audio while the user interacts with it on the main screen.
          if (task.mutedPackageName) {
            void this.deps.driver.setAudioMuted(task.mutedPackageName, false).catch(() => false);
          }
          return true;
        }
      }
      const launched = await this.deps.driver.bringAppToForeground(targetPackageName);
      if (launched && task.surface?.mode === 'virtual_display') {
        if (task.mutedPackageName) {
          void this.deps.driver.setAudioMuted(task.mutedPackageName, false).catch(() => false);
        }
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

  runTask = async (
    request: PhoneControlTaskRequest,
    signal: AbortSignal,
  ): Promise<PhoneControlTaskResult> => {
    const name = request.appName?.trim().toLowerCase();
    if (
      !name &&
      (!this.retainedDisplay || request.targetPackageName === this.retainedDisplay.packageName)
    )
      return this.startTask(request, signal);
    if (!name && !request.targetPackageName)
      return {
        status: 'error',
        summary: 'Background mode requires an app_name or package_name.',
        steps: [],
      };

    if (request.targetPackageName && this.isAppBlocked(request.targetPackageName))
      return { ...phoneControlAppBlocked(request.targetPackageName), steps: [] };
    const apps = await raceAbort(this.listApps(), signal);
    const matches = apps.filter(
      (app) =>
        (!name || app.label.trim().toLowerCase() === name) &&
        (!request.targetPackageName || app.packageName === request.targetPackageName),
    );
    if (matches.length !== 1)
      return {
        status: 'error',
        summary: 'No unique installed app matches the supplied name. Check phone_list_apps.',
        steps: [],
      };
    return this.startTask({ ...request, targetPackageName: matches[0]!.packageName }, signal, apps);
  };

  private startTask = (
    request: PhoneControlTaskRequest,
    signal: AbortSignal,
    apps?: PhoneControlAppInfo[],
    voice?: PhoneCompanionContext,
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

    this.speech?.abort();
    if (this.voiceListener) void this.deps.driver.hideCapsule().catch(() => undefined);
    const hadPendingLinger = this.completionTimer !== undefined;
    this.clearCompletionTimer();
    if (
      hadPendingLinger &&
      !this.deps.preference.readCached('feature.phone_control.floating_capsule_enabled')
    ) {
      void this.deps.driver.hideCapsule().catch(() => undefined);
    }
    const displayOwner =
      !voice && isInteractiveDeviceRun(request.provenance) ? request.conversationId : undefined;
    const retained =
      displayOwner &&
      displayOwner === this.retainedDisplay?.conversationId &&
      request.targetPackageName === this.retainedDisplay.packageName
        ? this.retainedDisplay
        : undefined;
    if (retained) {
      retained.unsubscribe();
      this.retainedDisplay = undefined;
    } else void this.closeRetainedDisplay();
    const controller = new AbortController();
    const gate = new TaskGate(
      (state) => {
        if (gate.isFinished) controller.abort(new Error('Phone Control task ended.'));
        const lostDisplay =
          state.status === 'waiting_user' &&
          state.pauseReason === 'shell_disconnected' &&
          task.surface?.mode === 'virtual_display';
        if (lostDisplay) {
          task.resumeMode = 'virtual_display';
          task.movedMainTaskId = undefined;
          task.surface = undefined;
        }
        const redactForSecurity =
          state.pauseReason === 'login' ||
          state.pauseReason === 'payment' ||
          state.pauseReason === 'captcha';
        if (redactForSecurity && task.surface?.mode === 'virtual_display') {
          void this.deps.driver.setPreviewRedacted(task.surface.displayId, true).catch(() => {});
        }
        this.publish({
          ...state,
          ...(lostDisplay && { displayId: null, handedOffToMain: false }),
          ...(state.pauseReason === 'confirmation_timeout' &&
            this.snapshot.pipState === 'closed' && {
              pipState: 'collapsed' as const,
            }),
          ...(redactForSecurity
            ? {
                previewRedacted: true,
                latestScreenshotBase64: null,
                latestScreenshotUpdatedAt: null,
              }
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
      displayOwner,
      surface: retained?.surface,
      context: voice ?? this.companion,
      keepScreenAwake: false,
      launchSettlesAt: 0,
      capsuleEnabled: false,
      capsuleWork: Promise.resolve(),
      done: Promise.resolve()
        .then(() => this.executeTask(task, request, controller.signal, apps, !!voice))
        .finally(() => {
          signal.removeEventListener('abort', abort);
          this.active = undefined;
          if (!this.completionTimer) this.refreshCompanion();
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
      pipState: retained ? this.snapshot.pipState : 'collapsed',
      ...(retained && {
        mode: retained.surface.mode,
        displayId: retained.surface.displayId,
        targetAppLabel: this.snapshot.targetAppLabel,
      }),
      lastSelfCheck: this.snapshot.lastSelfCheck,
    });
    gate.start();
    return task.done;
  };

  dispose = () => {
    return (this.disposal ??= Promise.resolve().then(async () => {
      for (const unsubscribe of this.companionSubscriptions) unsubscribe();
      this.companionSubscriptions = [];
      this.refreshCompanion();
      this.releasePairingLease();
      const hadPendingLinger = this.completionTimer !== undefined;
      this.clearCompletionTimer();
      try {
        await Promise.all([
          this.stopTask(),
          this.stopGuidedPairing(),
          ...(hadPendingLinger ? [this.deps.driver.hideCapsule().catch(() => undefined)] : []),
        ]);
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
    installedApps: PhoneControlAppInfo[] | undefined,
    voice: boolean,
  ): Promise<PhoneControlTaskResult> {
    const { driver, operator, preference, screenAwake, keepAlive, ownPackageName } = this.deps;
    let voiceResult: string | undefined;
    let keepDisplay = false;
    const revealConversation = () => {
      if (!request.conversationId && !voice) return;
      for (const listener of this.conversationListeners) {
        try {
          if (request.conversationId) listener(request.conversationId);
          else listener('', task.context?.agentId);
        } catch (error) {
          logger.warn('Could not open the Phone Control conversation', { error });
        }
      }
    };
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
          const nextEnabled = isEnabled();
          void this.setBootRestoreEnabled(nextEnabled);
          if (!nextEnabled) gate.stop();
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
          if (task.surface?.mode === 'virtual_display') {
            void driver.setPreviewRedacted(task.surface.displayId, true).catch(() => {});
          }
          this.publish({
            previewRedacted: true,
            latestScreenshotBase64: null,
            latestScreenshotUpdatedAt: null,
          });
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
          installedApps ?? driver.listInstalledApps(),
        ]);
      signal.throwIfAborted();
      if (!initialCheck.platformSupported)
        throw new Error('Phone Control requires a supported Android device.');
      const targetApp = apps.find(({ packageName }) => packageName === request.targetPackageName);
      if (request.targetPackageName && (!targetApp || request.targetPackageName === ownPackageName))
        throw new Error(`Android app is not installed or available: ${request.targetPackageName}`);
      const visionModel = UniqueModelIdSchema.safeParse(visionModelId);
      if (visionModelId && !visionModel.success) throw new Error('vision_model_unavailable');

      if (preferredMode === 'virtual_display' && !targetApp)
        throw new Error('Background mode requires an app_name or package_name.');
      const check = await this.checkExecution(preferredMode, initialCheck);
      signal.throwIfAborted();
      task.keepScreenAwake = shouldStayAwake;
      // Android can return an existing display from createVirtualDisplay. Never let
      // a different chat inherit one whose teardown failed.
      if (!(await this.displayClosed)) {
        await driver.destroyVirtualDisplay();
        this.displayClosed = Promise.resolve(true);
      }
      if (
        task.surface &&
        (preferredMode !== 'virtual_display' ||
          !(await driver.isSurfaceAvailable(task.surface, check).catch(() => false)))
      ) {
        await driver.destroyVirtualDisplay();
        task.surface = undefined;
        this.publish({ displayId: null });
      }
      signal.throwIfAborted();
      const continuingOnDisplay = !!task.surface;
      const surface =
        task.surface ??
        (await driver.prepareExecutionSurface({
          preferredMode,
          keepScreenAwake: shouldStayAwake,
          selfCheck: check,
        }));
      this.setSurface(task, surface);
      signal.throwIfAborted();

      if (surface.mode === 'virtual_display' && targetApp) {
        const muted = await driver.setAudioMuted(targetApp.packageName, true).catch(() => false);
        if (muted) {
          task.mutedPackageName = targetApp.packageName;
          this.publish({ audioMuted: true });
        }
      }

      if (shouldStayAwake) awake = screenAwake.acquire(LEASE_TAG);
      alive = keepAlive.acquire(LEASE_TAG, (error) => {
        logger.warn('Phone Control keep-alive failed', { error });
        gate.pause('unknown', 'keep_alive_failed');
      });
      task.capsuleEnabled = shouldShowCapsule && check.overlayPermissionGranted;
      // Never auto-pop expanded PiP / modal sheets when switching back to Cherry.
      const openTask = () => {
        void driver.bringCherryToForeground(ownPackageName).catch((error: unknown) => {
          logger.warn('Could not open Cherry for Phone Control', { error });
        });
        revealConversation();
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
          if (action === 'open' || action === 'review_confirm' || action === 'open_confirmation') {
            openTask();
          }
          if (action === 'pause') gate.pause('manual');
          if (action === 'user_done') void resumeFromCapsule();
          if (action === 'stop') gate.stop();
        }),
      );
      subscriptions.push(
        driver.addListener('onUserTouchInterrupt', ({ displayId, reason }) => {
          if (!task.surface || gate.status === 'confirming' || gate.manualControl) return;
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
            if (gate.manualControl) return;
            if (gate.status === 'confirming') {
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
        continuingOnDisplay,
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
        isPreviewActive: () => this.snapshot.pipState === 'expanded',
        onLaunchSettling: (until) => {
          task.launchSettlesAt = until;
        },
        onObservation: (screen) => {
          task.lastWindow = windowIdentity(screen.packageName, screen.activityName);
          task.lastPackageName = screen.packageName;
          if (screen.packageName === ownPackageName) {
            if (task.surface?.mode === 'virtual_display') {
              void driver.setPreviewRedacted(task.surface.displayId, true).catch(() => {});
            }
            this.publish({
              targetPackageName: null,
              targetAppLabel: null,
              previewRedacted: true,
              latestScreenshotBase64: null,
              latestScreenshotUpdatedAt: null,
            });
            return;
          }
          const redacted = Boolean(screen.blockedReason || screen.hasPasswordField);
          if (task.surface?.mode === 'virtual_display') {
            void driver.setPreviewRedacted(task.surface.displayId, redacted).catch(() => {});
          }
          this.publish({
            targetPackageName: targetApp?.packageName ?? screen.packageName ?? null,
            targetAppLabel: targetApp?.label ?? screen.appLabel ?? screen.packageName ?? null,
            previewRedacted: redacted,
            ...(redacted
              ? { latestScreenshotBase64: null, latestScreenshotUpdatedAt: null }
              : screen.screenshotBase64
                ? {
                    latestScreenshotBase64: screen.screenshotBase64,
                    latestScreenshotUpdatedAt: screen.capturedAt,
                  }
                : {}),
          });
        },
        onPhase: (operatorPhase) => this.publish({ operatorPhase }),
        onAction: (currentActionLabel) => this.publish({ currentActionLabel }),
        onStep: (step) => this.recordStep(step),
      });
      if (gate.appBlocked)
        return { ...phoneControlAppBlocked(gate.appBlocked), steps: result.steps };
      if (voice && result.status === 'completed') voiceResult = result.summary;
      keepDisplay =
        (result.status === 'completed' ||
          result.status === 'error' ||
          result.status === 'action_denied') &&
        !!targetApp &&
        task.lastPackageName === targetApp.packageName &&
        task.movedMainTaskId == null &&
        !this.snapshot.previewRedacted;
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
      const completedNormally = gate.status === 'completed';
      task.capsuleEnabled = false;
      if (
        keepDisplay &&
        task.displayOwner &&
        !this.disposal &&
        task.surface?.mode === 'virtual_display' &&
        request.targetPackageName &&
        isEnabled() &&
        !this.isAppBlocked(request.targetPackageName) &&
        preference.readCached('feature.phone_control.mode') === 'virtual_display'
      ) {
        this.retainDisplay(task.surface, request.targetPackageName, task.displayOwner);
        task.surface = undefined;
      }
      await Promise.allSettled([task.handoff, task.resuming, task.capsuleWork]);
      const cleaned = await Promise.allSettled([
        ...(task.mutedPackageName ? [driver.setAudioMuted(task.mutedPackageName, false)] : []),
        ...(task.surface?.mode === 'virtual_display' ? [driver.destroyVirtualDisplay()] : []),
        ...(hadCapsule && !completedNormally ? [driver.hideCapsule()] : []),
      ]);
      for (const result of cleaned) {
        if (result.status === 'rejected')
          logger.warn('Phone Control native cleanup failed', { error: result.reason });
      }
      awake?.release();
      alive?.release(completedNormally ? 'completed' : undefined);
      if (completedNormally) {
        const completedAt = Date.now();
        this.publish({
          displayId: this.retainedDisplay?.surface.displayId ?? null,
          manualControl: false,
          handedOffToMain: false,
          audioMuted: false,
          completedAt,
          ...(hadCapsule ? { capsuleState: 'pill' as const } : { capsuleState: 'hidden' as const }),
        });
        if (hadCapsule) {
          const summary = voiceResult;
          const agentId = task.context?.agentId;
          if (summary && agentId && this.companionEnabled()) {
            this.completionSubscription = driver.addListener(
              'onPhoneControlCapsuleAction',
              ({ action }) => {
                if (action !== 'open' || !this.companionEnabled() || this.active) return;
                this.publish({ voiceResult: { summary, agentId } });
                revealConversation();
              },
            );
          }
          void driver
            .updateCapsule({
              state: 'pill',
              detail: voiceResult ?? this.snapshot.currentActionLabel ?? undefined,
              avatar: phoneAvatar(task.context?.avatar, 'success', task.context?.dark),
              busy: false,
              needUser: false,
              confirming: false,
              completed: true,
            })
            .catch(() => undefined);
        }
        this.completionTimer = setTimeout(() => {
          this.clearCompletionTimer();
          if (this.active) return;
          if (this.companionEnabled()) this.refreshCompanion();
          else if (hadCapsule) void driver.hideCapsule().catch(() => undefined);
          this.publish({
            capsuleState: 'hidden',
            ...(!this.retainedDisplay && { pipState: 'closed' as const }),
            latestScreenshotBase64: null,
            latestScreenshotUpdatedAt: null,
          });
        }, COMPLETION_LINGER_MS);
        this.completionTimer.unref?.();
      } else {
        this.publish({
          displayId: this.retainedDisplay?.surface.displayId ?? null,
          manualControl: false,
          handedOffToMain: false,
          audioMuted: false,
          capsuleState: 'hidden',
          latestScreenshotBase64: null,
          latestScreenshotUpdatedAt: null,
        });
      }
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
      previewRedacted: false,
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
    // Touch protection follows execution, independently of the optional floating avatar.
    const controlling = controlsMainScreen(next);
    if (controlling !== controlsMainScreen(this.snapshot)) {
      void this.deps.driver
        .setForegroundControl(controlling, next.status === 'completed')
        .catch((error: unknown) => {
          logger.warn('Phone Control foreground overlay failed', { error });
          if (controlling && task && task === this.active && controlsMainScreen(this.snapshot))
            task.gate.pause('app_conflict');
        });
    }
    const needUser =
      next.status === 'paused' || next.status === 'waiting_user' || next.status === 'confirming';
    if (task?.capsuleEnabled && next.status !== 'completed') {
      const state = needUser ? 'card' : next.status === 'running' ? 'pill' : 'hidden';
      const pauseReasonText = next.pauseReason ? PAUSE_CAPSULE_DETAIL[next.pauseReason] : undefined;
      const detail =
        next.pendingConfirmation?.summary ??
        (needUser ? pauseReasonText : (next.currentActionLabel ?? undefined));
      const previousPauseText = this.snapshot.pauseReason
        ? PAUSE_CAPSULE_DETAIL[this.snapshot.pauseReason]
        : undefined;
      const previousDetail =
        this.snapshot.pendingConfirmation?.summary ??
        (this.snapshot.capsuleState === 'card'
          ? previousPauseText
          : (this.snapshot.currentActionLabel ?? undefined));
      if (
        state !== this.snapshot.capsuleState ||
        next.mode !== this.snapshot.mode ||
        detail !== previousDetail ||
        next.operatorPhase !== this.snapshot.operatorPhase ||
        (next.status === 'confirming') !== (this.snapshot.status === 'confirming')
      ) {
        next.capsuleState = state;
        const expression = needUser ? 'paused' : (next.operatorPhase ?? 'running');
        const foreground = next.mode === 'foreground_accessibility';
        const resumeOnTap = foreground && next.status === 'paused' && !task.resumeMode;
        task.capsuleWork = task.capsuleWork
          .then(async () => {
            if (task.capsuleEnabled)
              await this.deps.driver.updateCapsule({
                state,
                detail,
                avatar: phoneAvatar(task.context?.avatar, expression, task.context?.dark),
                pauseOnTap: foreground,
                resumeOnTap,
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
