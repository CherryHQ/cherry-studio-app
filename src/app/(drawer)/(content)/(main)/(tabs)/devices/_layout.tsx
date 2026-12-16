import { Stack } from 'expo-router';

import {
  getMainTabHeaderOptions,
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  withCrossTabStackOptions,
} from '@/frontend/appShell/navigationShell';
import { DesktopPairingProvider } from '@/frontend/features/settings/DeviceConnectionsScreen';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';

export default function DevicesStackLayout() {
  const [backgroundColor, foregroundColor] = useThemeColor(['background', 'foreground']);

  return (
    <NavRouteHeaderScope destination="devices">
      <DesktopPairingProvider>
        <Stack
          screenOptions={withCrossTabStackOptions(
            getMainTabHeaderOptions({ backgroundColor, foregroundColor }),
          )}
          UNSTABLE_router={mainModuleStackRouterOverride}
        />
      </DesktopPairingProvider>
    </NavRouteHeaderScope>
  );
}
