import { Button, RecoveryNotice } from '@cherrystudio/ui/components';

import type { Availability } from '@/frontend/appShell/conversation';
import { useI18n, type TextKey } from '@/frontend/i18n';

type DisabledReason = Extract<Availability, { state: 'disabled' }>['reason'];

type DisabledReasonSpec = {
  readonly messageKey: TextKey;
  readonly allowDeviceSettings?: true;
  readonly allowReconnect?: true;
  readonly allowRepair?: true;
};

const DISABLED_REASON_PRESENTATION: Readonly<Partial<Record<DisabledReason, DisabledReasonSpec>>> =
  {
    'no-location': {
      messageKey: 'settings.desktopConnection.error.no-location',
      allowDeviceSettings: true,
    },
    'discovery-unavailable': {
      messageKey: 'settings.desktopConnection.error.discovery-unavailable',
      allowDeviceSettings: true,
    },
    unreachable: {
      messageKey: 'settings.desktopConnection.error.unreachable',
      allowDeviceSettings: true,
      allowReconnect: true,
    },
    'relay-sign-in-required': {
      messageKey: 'settings.desktopConnection.error.relay-sign-in-required',
      allowDeviceSettings: true,
    },
    'relay-entitlement-required': {
      messageKey: 'settings.desktopConnection.error.relay-entitlement-required',
      allowDeviceSettings: true,
    },
    'relay-region-mismatch': {
      messageKey: 'settings.desktopConnection.error.relay-region-mismatch',
      allowDeviceSettings: true,
    },
    'relay-unavailable': {
      messageKey: 'settings.desktopConnection.error.relay-unavailable',
      allowDeviceSettings: true,
    },
    retired: { messageKey: 'remoteAgent.pairAgain', allowRepair: true },
    'needs-repair': { messageKey: 'remoteAgent.pairAgain', allowRepair: true },
    'not-authorized': { messageKey: 'remoteAgent.pairAgain', allowRepair: true },
    disconnected: { messageKey: 'remoteAgent.disconnected', allowReconnect: true },
    offline: {
      messageKey: 'remoteAgent.disconnected',
      allowDeviceSettings: true,
      allowReconnect: true,
    },
    'upgrade-required': { messageKey: 'remoteAgent.upgradeRequired' },
    synchronizing: { messageKey: 'remoteAgent.connecting' },
  };

function getDisabledReasonSpec(reason: DisabledReason): DisabledReasonSpec {
  return DISABLED_REASON_PRESENTATION[reason] ?? { messageKey: 'remoteAgent.disconnected' };
}

export function resolveConversationStatusActions(
  availability: Availability,
  callbacks: { hasOpenDeviceSettings: boolean; hasReconnect: boolean },
): {
  showOpenDeviceSettings: boolean;
  showReconnect: boolean;
  showRepair: boolean;
} {
  if (availability.state === 'enabled') {
    return { showOpenDeviceSettings: false, showReconnect: false, showRepair: false };
  }
  const spec = getDisabledReasonSpec(availability.reason);
  return {
    showOpenDeviceSettings: Boolean(callbacks.hasOpenDeviceSettings && spec.allowDeviceSettings),
    showReconnect: Boolean(callbacks.hasReconnect && spec.allowReconnect),
    showRepair: Boolean(spec.allowRepair),
  };
}

/** Source presentation only; action admission is checked by each bound action. */
export function ConversationStatus({
  availability,
  placement,
  onRepair,
  onOpenDeviceSettings,
  onReconnect,
}: {
  availability: Availability;
  placement?: 'drawer' | 'page';
  onRepair(): void;
  onOpenDeviceSettings?: () => void;
  onReconnect?: () => void;
}) {
  const { t } = useI18n();
  if (availability.state === 'enabled') return null;
  const spec = getDisabledReasonSpec(availability.reason);
  const { showOpenDeviceSettings, showReconnect, showRepair } = resolveConversationStatusActions(
    availability,
    {
      hasOpenDeviceSettings: Boolean(onOpenDeviceSettings),
      hasReconnect: Boolean(onReconnect),
    },
  );
  const hasActions = showRepair || showReconnect || showOpenDeviceSettings;
  return (
    <RecoveryNotice
      variant="actions"
      placement={placement}
      message={t(spec.messageKey)}
      actions={
        hasActions ? (
          <>
            {showRepair ? (
              <Button size="sm" variant="ghost" onPress={onRepair}>
                <Button.Label numberOfLines={1}>{t('remoteAgent.repair')}</Button.Label>
              </Button>
            ) : null}
            {showReconnect && onReconnect ? (
              <Button size="sm" variant="ghost" onPress={onReconnect}>
                <Button.Label numberOfLines={1}>{t('remoteAgent.reconnect')}</Button.Label>
              </Button>
            ) : null}
            {showOpenDeviceSettings && onOpenDeviceSettings ? (
              <Button size="sm" variant="ghost" onPress={onOpenDeviceSettings}>
                <Button.Label numberOfLines={1}>
                  {t('settings.deviceConnections.title')}
                </Button.Label>
              </Button>
            ) : null}
          </>
        ) : null
      }
    />
  );
}
