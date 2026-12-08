import { Stack } from 'expo-router';

import { headerScreenOptions } from '@/frontend/appShell/header';
import {
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  withCrossTabStackOptions,
} from '@/frontend/appShell/navigationShell';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import { isLiquidGlassAvailable } from '@/frontend/utils/constants';

// Drawing history is a root-stack flow rather than a drawer scene. It keeps a
// nested native stack because its Edit control uses `Stack.Toolbar`.
export default function DrawingsStackLayout() {
  const [backgroundColor, foregroundColor] = useThemeColor(['background', 'foreground']);

  return (
    <NavRouteHeaderScope destination="drawings">
      <Stack
        screenOptions={withCrossTabStackOptions({
          ...headerScreenOptions,
          contentStyle: { backgroundColor },
          headerTransparent: isLiquidGlassAvailable,
          headerTintColor: foregroundColor,
          scrollEdgeEffects: isLiquidGlassAvailable
            ? ({ top: 'soft', bottom: 'soft' } as const)
            : undefined,
        })}
        UNSTABLE_router={mainModuleStackRouterOverride}
      >
        <Stack.Screen name="index" />
        {/* The stage draws its own backdrop and grows out of the tapped card. */}
        <Stack.Screen
          name="templates"
          options={{
            animation: 'none',
            contentStyle: { backgroundColor: 'transparent' },
            headerShown: false,
            presentation: 'transparentModal',
          }}
        />
      </Stack>
    </NavRouteHeaderScope>
  );
}
