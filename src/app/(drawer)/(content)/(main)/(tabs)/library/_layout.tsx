import { Stack } from 'expo-router';

import {
  getMainTabHeaderOptions,
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  withCrossTabStackOptions,
} from '@/frontend/appShell/navigationShell';
import { useOptionalNavigationShellLayout } from '@/frontend/appShell/navigationShell/state';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';

export default function LibraryStackLayout() {
  const [backgroundColor, foregroundColor] = useThemeColor(['background', 'foreground']);
  const shell = useOptionalNavigationShellLayout();
  const isWideRail = shell?.shellMode === 'wide-rail';

  return (
    <NavRouteHeaderScope destination="files">
      <Stack
        screenOptions={withCrossTabStackOptions(
          getMainTabHeaderOptions({ backgroundColor, foregroundColor }),
        )}
        UNSTABLE_router={mainModuleStackRouterOverride}
      >
        <Stack.Screen name="index" options={{ headerShown: !isWideRail }} />
      </Stack>
    </NavRouteHeaderScope>
  );
}
