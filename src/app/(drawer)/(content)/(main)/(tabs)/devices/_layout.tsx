import { useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

import { DesktopPairingProvider } from '@/frontend/appShell/devicePairing';
import {
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  useModuleStackOptions,
} from '@/frontend/appShell/navigationShell';

export default function DevicesStackLayout() {
  const appearance = useStackAppearance();
  const screenOptions = useModuleStackOptions(appearance.form);

  return (
    <NavRouteHeaderScope destination="devices">
      <DesktopPairingProvider>
        <Stack screenOptions={screenOptions} UNSTABLE_router={mainModuleStackRouterOverride}>
          <Stack.Screen name="index" options={appearance.moduleStack} />
        </Stack>
      </DesktopPairingProvider>
    </NavRouteHeaderScope>
  );
}
