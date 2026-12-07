import { Stack } from 'expo-router';

import { headerScreenOptions } from '@/frontend/appShell/header';
import { getRootHeaderStyle } from '@/frontend/appShell/navigation';
import {
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  withCrossTabStackOptions,
} from '@/frontend/appShell/navigationShell';
import { DesktopPairingProvider } from '@/frontend/features/settings/DeviceConnectionsScreen';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import { isLiquidGlassAvailable } from '@/frontend/utils/constants';

export default function DevicesStackLayout() {
  const [backgroundColor, foregroundColor] = useThemeColor(['background', 'foreground']);

  return (
    <NavRouteHeaderScope destination="devices">
      <DesktopPairingProvider>
        <Stack
          screenOptions={withCrossTabStackOptions({
            ...headerScreenOptions,
            contentStyle: { backgroundColor },
            headerStyle: getRootHeaderStyle(backgroundColor),
            headerTransparent: isLiquidGlassAvailable,
            headerTintColor: foregroundColor,
            scrollEdgeEffects: isLiquidGlassAvailable
              ? ({ top: 'soft', bottom: 'soft' } as const)
              : undefined,
          })}
          UNSTABLE_router={mainModuleStackRouterOverride}
        />
      </DesktopPairingProvider>
    </NavRouteHeaderScope>
  );
}
