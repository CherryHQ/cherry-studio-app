import { routeOptions, useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

import {
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  useModuleStackOptions,
} from '@/frontend/appShell/navigationShell';
import { useOptionalNavigationShellLayout } from '@/frontend/appShell/navigationShell/state';

export default function LibraryStackLayout() {
  const appearance = useStackAppearance();
  const screenOptions = useModuleStackOptions(appearance.moduleStack);
  const shell = useOptionalNavigationShellLayout();
  const isWideRail = shell?.shellMode === 'wide-rail';

  return (
    <NavRouteHeaderScope destination="files">
      <Stack screenOptions={screenOptions} UNSTABLE_router={mainModuleStackRouterOverride}>
        <Stack.Screen name="index" options={routeOptions.headerVisibility(!isWideRail)} />
      </Stack>
    </NavRouteHeaderScope>
  );
}
