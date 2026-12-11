import { raceAbort } from '@/backend/utils/raceAbort';
import type {
  PhoneControlActionRequest,
  PhoneControlMode,
  PhoneControlPairingOptions,
  PhoneControlScreenSnapshot,
  PhoneControlSelfCheck,
  PhoneControlShellGrantResult,
} from '@/shared/contracts/phoneControl';

import {
  getPhoneControl,
  type PhoneControlCapsuleUpdate,
  type PhoneControlNativeModule,
} from '../../../../modules/phone-control';

export type PhoneControlObservation = PhoneControlScreenSnapshot;

export type PhoneControlSurface = {
  mode: PhoneControlMode;
  displayId: number;
  degradedReason?: string;
};

export class PhoneControlDriver {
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
  listInstalledApps = () => this.native.listInstalledApps();

  async prepareExecutionSurface({
    preferredMode,
    keepScreenAwake,
  }: {
    preferredMode: PhoneControlMode;
    keepScreenAwake: boolean;
  }): Promise<PhoneControlSurface> {
    const foreground = { mode: 'foreground_accessibility', displayId: 0 } as const;
    if (preferredMode !== 'virtual_display') return foreground;

    const check = await this.runSelfCheck().catch(() => null);
    if (!check) return { ...foreground, degradedReason: 'self_check_failed' };
    if (!check.helperConnected) {
      return { ...foreground, degradedReason: 'wireless_shell_disconnected' };
    }
    if (!check.canCreateVirtualDisplay || !check.accessibilityEnabled || !check.canDispatchTouch) {
      return { ...foreground, degradedReason: 'virtual_display_unavailable' };
    }

    const display = await this.native.createVirtualDisplay({ keepScreenAwake }).catch(() => null);
    if (display?.displayId != null && display.displayId > 0) {
      return { mode: 'virtual_display', displayId: display.displayId };
    }
    await this.destroyVirtualDisplay().catch(() => undefined);
    return { ...foreground, degradedReason: 'virtual_display_creation_failed' };
  }

  async isSurfaceAvailable(surface: PhoneControlSurface) {
    if (surface.mode === 'foreground_accessibility') return true;
    const [check, display] = await Promise.all([
      this.runSelfCheck(),
      this.native.getVirtualDisplayStatus(),
    ]);
    return check.helperConnected && surface.displayId === display.displayId;
  }

  launchApp = (packageName: string, displayId: number) =>
    this.native.launchApp(packageName, displayId);

  captureState = (
    displayId: number,
    includeScreenshot: boolean,
  ): Promise<PhoneControlObservation | null> =>
    this.native.captureState(displayId, includeScreenshot);

  performAction = (
    action: PhoneControlActionRequest,
    displayId: number,
    expectedPackageName: string | undefined,
  ) => this.native.performAction({ ...action, displayId, expectedPackageName });

  destroyVirtualDisplay = () => this.native.destroyVirtualDisplay();
  updateCapsule = (update: PhoneControlCapsuleUpdate) => this.native.updateCapsule(update);
  hideCapsule = () => this.native.hideCapsule();
  openAccessibilitySettings = () => this.native.openAccessibilitySettings();
  openOverlaySettings = () => this.native.openOverlaySettings();
  openWirelessDebuggingSettings = () => this.native.openWirelessDebuggingSettings();
  openXiaomiAutostartSettings = () => this.native.openXiaomiAutostartSettings();
  openXiaomiSecuritySettings = () => this.native.openXiaomiSecuritySettings();
  openAppDetailsSettings = () => this.native.openAppDetailsSettings();
  openBatteryOptimizationSettings = () => this.native.openBatteryOptimizationSettings();
  openOemBackgroundSettings = () => this.native.openOemBackgroundSettings();
  openOemDeveloperSecuritySettings = () => this.native.openOemDeveloperSecuritySettings();
  startPairingCodeWatch = () => this.native.startPairingCodeWatch();
  stopPairingCodeWatch = () => this.native.stopPairingCodeWatch();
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
