import { useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

import {
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  withCrossTabStackOptions,
} from '@/frontend/appShell/navigationShell';
import { DesktopPairingProvider } from '@/frontend/features/settings/DeviceConnectionsScreen';

export default function DevicesStackLayout() {
  const appearance = useStackAppearance();

  return (
    <NavRouteHeaderScope destination="devices">
      <DesktopPairingProvider>
        <Stack
          screenOptions={withCrossTabStackOptions(appearance.form)}
          UNSTABLE_router={mainModuleStackRouterOverride}
        >
          <Stack.Screen name="index" options={appearance.moduleStack} />
        </Stack>
      </DesktopPairingProvider>
    </NavRouteHeaderScope>
  );
}
