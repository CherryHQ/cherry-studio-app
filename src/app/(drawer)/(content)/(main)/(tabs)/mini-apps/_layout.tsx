import { ReadingFrame, useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

import {
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  withCrossTabStackOptions,
} from '@/frontend/appShell/navigationShell';

export default function MiniAppsStackLayout() {
  const appearance = useStackAppearance();
  return (
    <NavRouteHeaderScope destination="miniApps">
      <Stack
        screenLayout={ReadingFrame}
        screenOptions={withCrossTabStackOptions(appearance.form)}
        UNSTABLE_router={mainModuleStackRouterOverride}
      >
        <Stack.Screen name="index" options={appearance.moduleStack} />
        <Stack.Screen name="pinned/[appId]" options={appearance.canvas} />
      </Stack>
    </NavRouteHeaderScope>
  );
}
