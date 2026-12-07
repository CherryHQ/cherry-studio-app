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
import { getSingleRouteParam } from '@/frontend/utils/routeParams';

export default function SkillsStackLayout() {
  const foreground = useThemeColor('foreground');
  const background = useThemeColor('background');

  return (
    <NavRouteHeaderScope destination="marketplace">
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
        <Stack.Screen name="index" />
        <Stack.Screen
          name="templates/[templateId]"
          getId={({ params }) =>
            `${getSingleRouteParam(params?.templateId)}:${getSingleRouteParam(params?.templateLanguage)}`
          }
        />
      </Stack>
    </NavRouteHeaderScope>
  );
}
