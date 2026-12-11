import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { usePendingDesktopInvitation } from '@/frontend/appShell/devicePairing';
import { OnboardingPairingScreen } from '@/frontend/features/onboarding/deviceConnections';
import {
  desktopConnectionErrorMessage,
  useDesktopPairing,
} from '@/frontend/features/settings/DeviceConnectionsScreen';

export default function OnboardingDevicePairingRoute() {
  const input = usePendingDesktopInvitation();
  const state = useDesktopPairing(input);
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <OnboardingPairingScreen
      complete={Boolean(state.connection)}
      error={
        state.error
          ? desktopConnectionErrorMessage(state.error, t, { detail: 'summary' })
          : undefined
      }
      name={input?.name}
      onBack={() => router.replace('/onboarding')}
      onFinish={() =>
        router.replace(
          state.connection?.capabilities.includes('configuration')
            ? {
                pathname: '/onboarding/provider-sync',
                params: { connectionId: state.connection.id },
              }
            : '/onboarding',
        )
      }
      onScanAgain={() =>
        router.replace({
          pathname: '/onboarding/device-connections/scan',
          params: state.repairConnectionId ? { connectionId: state.repairConnectionId } : {},
        })
      }
      progress={state.progress}
    />
  );
}
