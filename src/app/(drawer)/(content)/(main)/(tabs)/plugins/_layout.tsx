import { ReadingFrame, useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

import {
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  withCrossTabStackOptions,
} from '@/frontend/appShell/navigationShell';

export default function PluginsStackLayout() {
  const appearance = useStackAppearance();
  return (
    <NavRouteHeaderScope destination="plugins">
      <Stack
        screenLayout={ReadingFrame}
        screenOptions={withCrossTabStackOptions(appearance.form)}
        UNSTABLE_router={mainModuleStackRouterOverride}
      >
        <Stack.Screen name="index" options={appearance.moduleStack} />
        <Stack.Screen name="mcp/oauth-callback" options={appearance.instant} />
        <Stack.Screen name="[pluginId]/callback" options={appearance.instant} />
      </Stack>
    </NavRouteHeaderScope>
  );
}
