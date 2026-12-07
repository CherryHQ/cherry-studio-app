import { Stack } from 'expo-router';

import { headerScreenOptions } from '@/frontend/appShell/header';
import {
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
} from '@/frontend/appShell/navigationShell';
import { useOptionalNavigationShellLayout } from '@/frontend/appShell/navigationShell/state';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import { isLiquidGlassAvailable } from '@/frontend/utils/constants';

export default function LibraryStackLayout() {
  const [backgroundColor, foregroundColor] = useThemeColor(['background', 'foreground']);
  const shell = useOptionalNavigationShellLayout();
  const isWideRail = shell?.shellMode === 'wide-rail';

  return (
    <NavRouteHeaderScope destination="files">
      <Stack
        screenOptions={{
          ...headerScreenOptions,
          contentStyle: { backgroundColor },
          headerTransparent: isLiquidGlassAvailable,
          headerTintColor: foregroundColor,
          scrollEdgeEffects: isLiquidGlassAvailable
            ? ({ top: 'soft', bottom: 'soft' } as const)
            : undefined,
        }}
        UNSTABLE_router={mainModuleStackRouterOverride}
      >
        <Stack.Screen name="index" options={{ headerShown: !isWideRail }} />
      </Stack>
    </NavRouteHeaderScope>
  );
}
