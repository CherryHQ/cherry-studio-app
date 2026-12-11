import { PermissionsAndroid, Platform } from 'react-native';

import type {
  PhoneControlModule,
  PhoneControlPairingPhase,
  PhoneControlPairingStatus,
  PhoneControlSelfCheck,
} from '@/shared/contracts/phoneControl';

export function getPairingPhase(
  status: PhoneControlPairingStatus | null | undefined,
  check: Pick<PhoneControlSelfCheck, 'checkedAt' | 'helperStatus'> | null,
): PhoneControlPairingPhase {
  if (check?.helperStatus === 'connected') return 'connected';
  // A successful notification can outlive the connection. Prefer a later device check.
  if (status?.phase === 'connected' && check && check.checkedAt > status.updatedAt) return 'idle';
  return status?.phase ?? 'idle';
}

export async function openGuidedPairingSettings(
  phone: Pick<PhoneControlModule, 'startGuidedPairing' | 'openWirelessDebuggingSettings'>,
  isCurrent: () => boolean,
) {
  let notificationsAllowed = true;
  if (Platform.OS === 'android' && Number(Platform.Version) >= 33) {
    const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
    try {
      notificationsAllowed = await PermissionsAndroid.check(permission);
      if (!notificationsAllowed && isCurrent()) {
        notificationsAllowed =
          (await PermissionsAndroid.request(permission)) === PermissionsAndroid.RESULTS.GRANTED;
      }
    } catch {
      notificationsAllowed = false;
    }
  }
  if (!isCurrent()) return;
  // Post the reply notification before Android backgrounds Cherry to show Settings.
  const started = await phone.startGuidedPairing?.().catch(() => false);
  if (!isCurrent()) return;
  const opened = await phone.openWirelessDebuggingSettings();
  return { opened, needsManual: !notificationsAllowed || !started };
}
