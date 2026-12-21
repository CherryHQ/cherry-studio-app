import { startActivityAsync } from 'expo-intent-launcher';

import { raceAbort } from '@/backend/utils/raceAbort';
import { isHelperConnected } from '@/shared/contracts/phoneControl';
import type {
  PhoneControlActionRequest,
  PhoneControlActionResult,
  PhoneControlKeyName,
  PhoneControlMode,
  PhoneControlObservation,
  PhoneControlPairingOptions,
  PhoneControlSelfCheck,
  PhoneControlShellGrantResult,
} from '@/shared/contracts/phoneControl';

import {
  getPhoneControl,
  type PhoneControlCapsuleUpdate,
  type PhoneControlNativeModule,
} from '../../../../modules/phone-control';

export type PhoneControlSurface = {
  mode: PhoneControlMode;
  displayId: number;
};

export class PhoneControlDriver {
  private blockListReady = Promise.resolve();

  constructor(private readonly override?: PhoneControlNativeModule) {}

  private get native() {
    return this.override ?? getPhoneControl();
  }

  runSelfCheck = async (): Promise<PhoneControlSelfCheck> => {
    const check = await this.native.getSelfCheck();
    // Older clients report focus/IME for the active display only.
    const legacy = check as PhoneControlSelfCheck & { wirelessShellConnected?: boolean };
    return {
      ...check,
      helperConnected: check.helperConnected ?? legacy.wirelessShellConnected === true,
      helperStatus:
        check.helperStatus ??
        (legacy.wirelessShellConnected
          ? 'connected'
          : check.canCreateVirtualDisplay
            ? 'disconnected'
            : 'unavailable'),
      supportsIndependentFocus: check.supportsIndependentFocus ?? null,
      supportsImeIsolation: check.supportsImeIsolation ?? null,
    };
  };

  reconnectHelper = () => this.native.reconnectHelper();
  repairAccessibility = () => this.native.repairAccessibility?.() ?? Promise.resolve(false);
  setBootRestoreEnabled = (enabled: boolean) =>
    this.native.setBootRestoreEnabled?.(enabled) ?? Promise.resolve();
  listInstalledApps = () => this.native.listInstalledApps();

  setBlockedPackages(packages: string[]): Promise<void> {
    const apply = () => this.native.setBlockedPackages(packages);
    this.blockListReady = this.blockListReady.then(apply, apply);
    return this.blockListReady;
  }

  async prepareExecutionSurface({
    preferredMode,
    keepScreenAwake,
    selfCheck,
  }: {
    preferredMode: PhoneControlMode;
    keepScreenAwake: boolean;
    selfCheck?: PhoneControlSelfCheck;
  }): Promise<PhoneControlSurface> {
    if (preferredMode === 'foreground_accessibility') return { mode: preferredMode, displayId: 0 };

    const check = selfCheck ?? (await this.runSelfCheck().catch(() => null));
    if (!check) throw new Error('Cannot verify background mode (self_check_failed).');
    if (!isHelperConnected(check))
      throw new Error('Reconnect the Phone Control helper (wireless_shell_disconnected).');
    if (!check.canCreateVirtualDisplay)
      throw new Error(
        'This device does not support background mode (virtual_display_unavailable).',
      );

    const display = await this.native.createVirtualDisplay({ keepScreenAwake }).catch(() => null);
    if (
      display?.displayId != null &&
      Number.isSafeInteger(display.displayId) &&
      display.displayId > 0
    ) {
      return { mode: 'virtual_display', displayId: display.displayId };
    }
    await this.destroyVirtualDisplay().catch(() => undefined);
    throw new Error('Could not create a virtual display (virtual_display_creation_failed).');
  }

  async isSurfaceAvailable(surface: PhoneControlSurface, selfCheck?: PhoneControlSelfCheck) {
    if (surface.mode === 'foreground_accessibility') return true;
    const [check, display] = await Promise.all([
      selfCheck ?? this.runSelfCheck(),
      this.native.getVirtualDisplayStatus(),
    ]);
    return isHelperConnected(check) && surface.displayId === display.displayId;
  }

  launchApp = (packageName: string, displayId: number) =>
    this.native.launchApp(packageName, displayId);

  setAudioMuted = (packageName: string, muted: boolean) =>
    this.native.setAudioMuted?.(packageName, muted) ?? Promise.resolve(false);

  moveTaskToMain = (displayId: number) =>
    this.native.moveTaskToMain?.(displayId) ?? Promise.resolve(-1);

  returnTaskToVirtual = (taskId: number, displayId: number) =>
    this.native.returnTaskToVirtual?.(taskId, displayId) ?? Promise.resolve(false);

  sendKey = (displayId: number, key: PhoneControlKeyName) =>
    this.native.sendKey?.(displayId, key) ?? Promise.resolve(false);

  setPreviewRedacted = (displayId: number, redacted: boolean) =>
    this.native.setPreviewRedacted?.(displayId, redacted) ?? Promise.resolve();

  async openHomeFromCherry(
    ownPackageName: string,
    signal: AbortSignal,
  ): Promise<PhoneControlActionResult> {
    signal.throwIfAborted();
    const leftCherry = Promise.withResolvers<void>();
    const subscription = this.addListener('onWindowStateEvent', ({ displayId, packageName }) => {
      if (displayId === 0 && packageName && packageName !== ownPackageName) leftCherry.resolve();
    });
    try {
      const launch = startActivityAsync('android.intent.action.MAIN', {
        category: 'android.intent.category.HOME',
        flags: 0x10000000,
      });
      await raceAbort(
        Promise.race([leftCherry.promise, launch]),
        AbortSignal.any([signal, AbortSignal.timeout(2_500)]),
      );
      return { ok: true };
    } finally {
      subscription.remove();
    }
  }

  // Older development clients need the original first frame until their native module is updated.
  captureForDecision = (displayId: number) => {
    const native = this.native;
    const capture = native.captureForDecision;
    return capture
      ? this.readState(() => capture.call(native, displayId))
      : this.captureState(displayId, true);
  };

  captureState = (displayId: number, includeScreenshot: boolean) =>
    this.readState(() => this.native.captureState(displayId, includeScreenshot));

  private async readState(capture: () => Promise<PhoneControlObservation | null>) {
    const ready = this.blockListReady;
    await ready;
    if (ready !== this.blockListReady) return null;
    const screen = await capture();
    return ready === this.blockListReady ? screen : null;
  }

  performAction = (
    action: PhoneControlActionRequest,
    displayId: number,
    expectedPackageName: string | undefined,
  ) => this.native.performAction({ ...action, displayId, expectedPackageName });

  destroyVirtualDisplay = () => this.native.destroyVirtualDisplay();
  setForegroundControl = (active: boolean, completed: boolean) =>
    this.native.setForegroundControl?.(active, completed) ?? Promise.resolve();
  updateCapsule = (update: PhoneControlCapsuleUpdate) => this.native.updateCapsule(update);
  hideCapsule = () => this.native.hideCapsule();
  openAccessibilitySettings = () => this.native.openAccessibilitySettings();
  openOverlaySettings = () => this.native.openOverlaySettings();
  openWirelessDebuggingSettings = () => this.native.openWirelessDebuggingSettings();
  openAppDetailsSettings = () => this.native.openAppDetailsSettings();
  openBatteryOptimizationSettings = () => this.native.openBatteryOptimizationSettings();
  openOemBackgroundSettings = () => this.native.openOemBackgroundSettings();
  openOemDeveloperSecuritySettings = () => this.native.openOemDeveloperSecuritySettings();
  startGuidedPairing = () => this.native.startGuidedPairing?.() ?? Promise.resolve(false);
  stopGuidedPairing = () => this.native.stopGuidedPairing?.() ?? Promise.resolve();
  pairAndConnectWirelessShell = (options: PhoneControlPairingOptions = {}) =>
    this.native.pairAndConnectWirelessShell(options);
  bringAppToForeground = (packageName: string) => this.native.bringAppToForeground(packageName);
  bringCherryToForeground = (ownPackageName?: string) =>
    this.native.bringCherryToForeground?.() ??
    (ownPackageName ? this.bringAppToForeground(ownPackageName) : Promise.resolve(false));

  grantRecommendedPermissions = async (): Promise<PhoneControlShellGrantResult> =>
    (await this.native.grantRecommendedPermissions?.()) ?? {
      ok: false,
      accessibilityGranted: false,
      batteryWhitelisted: false,
      message: 'shell_grant_unavailable',
    };

  getHelperLaunchCommand = () => this.native.getHelperLaunchCommand?.() ?? Promise.resolve(null);

  async restoreForeground(
    packageName: string,
    signal: AbortSignal,
    isAppBlocked?: (packageName: string) => boolean,
  ) {
    const budget = AbortSignal.any([signal, AbortSignal.timeout(2_500)]);
    try {
      budget.throwIfAborted();
      if (isAppBlocked?.(packageName)) return null;
      if (!(await raceAbort(this.bringAppToForeground(packageName), budget))) return null;
      while (!budget.aborted) {
        const screen = await raceAbort(this.captureState(0, false), budget);
        if (
          screen?.displayId === 0 &&
          ((screen.packageName && isAppBlocked?.(screen.packageName)) ||
            screen.blockedReason === 'system_dialog' ||
            screen.blockedReason === 'keyguard' ||
            (!screen.blockedReason && screen.packageName === packageName))
        ) {
          return screen;
        }
        await raceAbort(new Promise<void>((resolve) => setTimeout(resolve, 100)), budget);
      }
    } catch {
      return null;
    }
    return null;
  }

  addListener: PhoneControlNativeModule['addListener'] = (event, listener) =>
    this.native.addListener(event, listener);
}
