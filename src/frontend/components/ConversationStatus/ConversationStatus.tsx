import { Button, Typography } from '@cherrystudio/ui/components';
import { cn } from '@cherrystudio/ui/utils';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import type { Availability } from '@/frontend/appShell/conversation';

const CONNECTION_MESSAGES: Partial<
  Record<Extract<Availability, { state: 'disabled' }>['reason'], string>
> = {
  'no-location': 'settings.desktopConnection.error.no-location',
  'discovery-unavailable': 'settings.desktopConnection.error.discovery-unavailable',
  unreachable: 'settings.desktopConnection.error.unreachable',
  'relay-sign-in-required': 'settings.desktopConnection.error.relay-sign-in-required',
  'relay-entitlement-required': 'settings.desktopConnection.error.relay-entitlement-required',
  'relay-region-mismatch': 'settings.desktopConnection.error.relay-region-mismatch',
  'relay-unavailable': 'settings.desktopConnection.error.relay-unavailable',
};

const REPAIR_REASONS = new Set<Extract<Availability, { state: 'disabled' }>['reason']>([
  'retired',
  'needs-repair',
  'not-authorized',
]);

const RECONNECT_REASONS = new Set<Extract<Availability, { state: 'disabled' }>['reason']>([
  'disconnected',
  'offline',
  'unreachable',
]);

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
  const connectionMessage = CONNECTION_MESSAGES[availability.reason];
  return {
    showOpenDeviceSettings: Boolean(
      callbacks.hasOpenDeviceSettings && (connectionMessage || availability.reason === 'offline'),
    ),
    showReconnect: callbacks.hasReconnect && RECONNECT_REASONS.has(availability.reason),
    showRepair: REPAIR_REASONS.has(availability.reason),
  };
}

/** Source presentation only; action admission is checked by each bound action. */
export function ConversationStatus({
  availability,
  className,
  onRepair,
  onOpenDeviceSettings,
  onReconnect,
}: {
  availability: Availability;
  className?: string;
  onRepair(): void;
  onOpenDeviceSettings?: () => void;
  onReconnect?: () => void;
}) {
  const { t } = useTranslation();
  if (availability.state === 'enabled') return null;
  const connectionMessage = CONNECTION_MESSAGES[availability.reason];
  const { showOpenDeviceSettings, showReconnect, showRepair } = resolveConversationStatusActions(
    availability,
    {
      hasOpenDeviceSettings: Boolean(onOpenDeviceSettings),
      hasReconnect: Boolean(onReconnect),
    },
  );
  const hasActions = showRepair || showReconnect || showOpenDeviceSettings;
  return (
    <View
      className={cn(
        'flex-row flex-wrap items-center justify-between gap-x-2 gap-y-1 px-4 py-2',
        className,
      )}
    >
      <Typography.Description fit="remaining" numberOfLines={2}>
        {t(
          connectionMessage ??
            (showRepair
              ? 'remoteAgent.pairAgain'
              : availability.reason === 'upgrade-required'
                ? 'remoteAgent.upgradeRequired'
                : availability.reason === 'synchronizing'
                  ? 'remoteAgent.connecting'
                  : 'remoteAgent.disconnected'),
        )}
      </Typography.Description>
      {hasActions ? (
        <View className="max-w-full shrink-0 flex-row flex-wrap items-center gap-1">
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
              <Button.Label numberOfLines={1}>{t('settings.deviceConnections.title')}</Button.Label>
            </Button>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
