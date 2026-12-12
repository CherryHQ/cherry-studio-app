import { PermissionsAndroid, Platform } from 'react-native';

import {
  isHelperConnected,
  type PhoneControlModule,
  type PhoneControlPairingPhase,
  type PhoneControlPairingStatus,
  type PhoneControlSelfCheck,
} from '@/shared/contracts/phoneControl';

export function getPairingPhase(
  status: PhoneControlPairingStatus | null | undefined,
  check: Pick<PhoneControlSelfCheck, 'checkedAt' | 'helperStatus' | 'helperConnected'> | null,
): PhoneControlPairingPhase {
  if (isHelperConnected(check)) return 'connected';
  // A successful notification can outlive the connection. Prefer a later device check.
  if (status?.phase === 'connected' && check && check.checkedAt > status.updatedAt) return 'idle';
  return status?.phase ?? 'idle';
}

export async function openGuidedPairingSettings(
  phone: Pick<
    PhoneControlModule,
    'startGuidedPairing' | 'stopGuidedPairing' | 'openWirelessDebuggingSettings'
  >,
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
  let opened = false;
  try {
    opened = await phone.openWirelessDebuggingSettings();
    return { opened, needsManual: !notificationsAllowed || !started };
  } finally {
    if (started && !opened) await phone.stopGuidedPairing?.().catch(() => {});
  }
}
