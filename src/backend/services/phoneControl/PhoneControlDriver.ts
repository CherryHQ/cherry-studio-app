import type {
  PhoneControlActionRequest,
  PhoneControlMode,
  PhoneControlPairingOptions,
  PhoneControlScreenSnapshot,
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

  runSelfCheck = () => this.native.getSelfCheck();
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
    if (!check.wirelessShellConnected) {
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
    return check.wirelessShellConnected && surface.displayId === display.displayId;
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
  addListener: PhoneControlNativeModule['addListener'] = (event, listener) =>
    this.native.addListener(event, listener);
}
