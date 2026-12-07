import { Stack } from 'expo-router';

import { headerScreenOptions } from '@/frontend/appShell/header';
import { FormContentFrame } from '@/frontend/appShell/layout';
import {
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  withCrossTabStackOptions,
} from '@/frontend/appShell/navigationShell';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import { isLiquidGlassAvailable } from '@/frontend/utils/constants';

export default function PluginsStackLayout() {
  const foreground = useThemeColor('foreground');
  const background = useThemeColor('background');
  return (
    <NavRouteHeaderScope destination="plugins">
      <Stack
        screenLayout={FormContentFrame}
        screenOptions={withCrossTabStackOptions({
          ...headerScreenOptions,
          headerTransparent: false,
          headerTintColor: foreground,
          contentStyle: { backgroundColor: background },
          scrollEdgeEffects: isLiquidGlassAvailable ? ({ bottom: 'soft' } as const) : undefined,
        })}
        UNSTABLE_router={mainModuleStackRouterOverride}
      >
        <Stack.Screen
          name="mcp/oauth-callback"
          options={{ animation: 'none', headerShown: false }}
        />
        <Stack.Screen
          name="[pluginId]/callback"
          options={{ animation: 'none', headerShown: false }}
        />
      </Stack>
    </NavRouteHeaderScope>
  );
}
