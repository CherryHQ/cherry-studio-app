import { Button } from '@cherrystudio/ui/components';
import { cn } from '@cherrystudio/ui/utils';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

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
  const repair = ['retired', 'needs-repair', 'not-authorized'].includes(availability.reason);
  const connectionMessage = CONNECTION_MESSAGES[availability.reason];
  const openDeviceSettings =
    onOpenDeviceSettings && (connectionMessage || availability.reason === 'offline');
  return (
    <View className={cn('flex-row items-center gap-2 px-4 py-2', className)}>
      <Text className="flex-1 text-sm text-muted-foreground">
        {t(
          connectionMessage ??
            (repair
              ? 'remoteAgent.pairAgain'
              : availability.reason === 'upgrade-required'
                ? 'remoteAgent.upgradeRequired'
                : availability.reason === 'synchronizing'
                  ? 'remoteAgent.connecting'
                  : 'remoteAgent.disconnected'),
        )}
      </Text>
      {repair ? (
        <Button size="sm" variant="ghost" onPress={onRepair}>
          {t('remoteAgent.repair')}
        </Button>
      ) : null}
      {availability.reason === 'disconnected' && onReconnect ? (
        <Button size="sm" variant="ghost" onPress={onReconnect}>
          {t('remoteAgent.reconnect')}
        </Button>
      ) : null}
      {openDeviceSettings ? (
        <Button size="sm" variant="ghost" onPress={onOpenDeviceSettings}>
          {t('settings.deviceConnections.title')}
        </Button>
      ) : null}
    </View>
  );
}
