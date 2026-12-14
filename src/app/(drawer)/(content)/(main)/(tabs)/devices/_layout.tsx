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
          screenOptions={withCrossTabStackOptions(appearance.moduleStack)}
          UNSTABLE_router={mainModuleStackRouterOverride}
        />
      </DesktopPairingProvider>
    </NavRouteHeaderScope>
  );
}
