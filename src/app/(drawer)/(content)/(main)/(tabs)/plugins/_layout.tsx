import { Stack } from 'expo-router';

import { FormContentFrame } from '@/frontend/appShell/layout';
import {
  getMainTabHeaderOptions,
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  withCrossTabStackOptions,
} from '@/frontend/appShell/navigationShell';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';

export default function PluginsStackLayout() {
  const foreground = useThemeColor('foreground');
  const background = useThemeColor('background');
  return (
    <NavRouteHeaderScope destination="plugins">
      <Stack
        screenLayout={FormContentFrame}
        screenOptions={withCrossTabStackOptions(
          getMainTabHeaderOptions({
            backgroundColor: background,
            foregroundColor: foreground,
            opaque: true,
          }),
        )}
        UNSTABLE_router={mainModuleStackRouterOverride}
      >
        <Stack.Screen
          name="index"
          options={getMainTabHeaderOptions({
            backgroundColor: background,
            foregroundColor: foreground,
          })}
        />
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
