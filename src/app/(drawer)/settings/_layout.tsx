import { ReadingFrame, useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

import { NavRouteHeaderScope } from '@/frontend/appShell/navigationShell';
import { DesktopPairingProvider } from '@/frontend/features/settings/DeviceConnectionsScreen';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';

export default function SettingsStackLayout() {
  const appearance = useStackAppearance();

  return (
    <NavRouteHeaderScope destination="settings">
      <DesktopPairingProvider>
        <Stack screenLayout={ReadingFrame} screenOptions={appearance.form}>
          <Stack.Screen name="index" options={{ title: '' }} />
          <Stack.Screen
            name="about/feedback/[reportId]"
            getId={({ params }) => getSingleRouteParam(params?.reportId)}
          />
        </Stack>
      </DesktopPairingProvider>
    </NavRouteHeaderScope>
  );
}
