import { routeOptions, useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

import {
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  withCrossTabStackOptions,
} from '@/frontend/appShell/navigationShell';
import { useOptionalNavigationShellLayout } from '@/frontend/appShell/navigationShell/state';

export default function LibraryStackLayout() {
  const appearance = useStackAppearance();
  const shell = useOptionalNavigationShellLayout();
  const isWideRail = shell?.shellMode === 'wide-rail';

  return (
    <NavRouteHeaderScope destination="files">
      <Stack
        screenOptions={withCrossTabStackOptions(appearance.moduleStack)}
        UNSTABLE_router={mainModuleStackRouterOverride}
      >
        <Stack.Screen name="index" options={routeOptions.headerVisibility(!isWideRail)} />
      </Stack>
    </NavRouteHeaderScope>
  );
}
