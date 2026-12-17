import { useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

import {
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  withCrossTabStackOptions,
} from '@/frontend/appShell/navigationShell';

export default function BrowserStackLayout() {
  const appearance = useStackAppearance();
  return (
    <NavRouteHeaderScope destination="browser">
      <Stack
        screenOptions={withCrossTabStackOptions(appearance.form)}
        UNSTABLE_router={mainModuleStackRouterOverride}
      >
        <Stack.Screen name="index" options={{ ...appearance.moduleStack, headerShown: false }} />
      </Stack>
    </NavRouteHeaderScope>
  );
}
