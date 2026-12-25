import { useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

import { DesktopPairingProvider } from '@/frontend/appShell/devicePairing';
import {
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  withCrossTabStackOptions,
} from '@/frontend/appShell/navigationShell';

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
